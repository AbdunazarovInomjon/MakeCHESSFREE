// Storage for user accounts, saved chess-site usernames and game-review summaries.
// Uses Postgres when DATABASE_URL is set (e.g. on Render), otherwise a local JSON
// file so the app still works in development without a database.
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import pg from "pg";

export interface User {
  id: string;
  email: string;
  name: string;
  password_hash: string;
  created_at: string;
}
export interface SavedAccount {
  id: string;
  user_id: string;
  source: "chesscom" | "lichess" | "pgn";
  username: string;
  created_at: string;
}
export interface Analysis {
  id: string;
  user_id: string;
  account_id: string;
  game_key: string;
  summary: unknown; // per-game review summary computed in the browser
  created_at: string;
}
export interface Report {
  account_id: string;
  text: string;
  games: number;
  created_at: string;
}

export interface Puzzle {
  id: string;
  fen: string; // puzzle start, the solver to move
  last_move: string | null; // the move that led here (uci), for highlighting
  moves: string; // solution in uci, space separated; starts with the solver's move
  rating: number;
  themes: string; // space separated
  source: "lichess" | "games";
  owner: string | null; // user whose own game it came from (source "games")
  game_url: string | null;
}
export interface PuzzleStats {
  user_id: string;
  rating: number;
  games: number;
  wins: number;
  streak: number;
  best_streak: number;
}
export interface PuzzleAttempt {
  puzzle_id: string;
  solved: boolean;
  rating_after: number;
  puzzle_rating: number;
  created_at: string;
}
export type PuzzlePool = "lichess" | "games" | "mine" | "any";
export interface PickOpts {
  min: number;
  max: number;
  pool: PuzzlePool;
  userId: string | null;
  exclude: string[];
}

export interface Store {
  init(): Promise<void>;
  createUser(email: string, name: string, hash: string): Promise<User>;
  userByEmail(email: string): Promise<User | null>;
  userById(id: string): Promise<User | null>;
  createSession(userId: string): Promise<string>;
  sessionUser(token: string): Promise<User | null>;
  deleteSession(token: string): Promise<void>;
  listAccounts(userId: string): Promise<(SavedAccount & { games: number })[]>;
  addAccount(userId: string, source: SavedAccount["source"], username: string): Promise<SavedAccount>;
  deleteAccount(userId: string, id: string): Promise<void>;
  account(userId: string, id: string): Promise<SavedAccount | null>;
  saveAnalysis(userId: string, accountId: string, gameKey: string, summary: unknown): Promise<void>;
  listAnalyses(userId: string, accountId: string): Promise<Analysis[]>;
  saveReport(accountId: string, text: string, games: number): Promise<void>;
  report(accountId: string): Promise<Report | null>;
  /** Average Elo the user had in their reviewed games (any saved account). */
  userElo(userId: string): Promise<number | null>;
  addPuzzles(list: Puzzle[]): Promise<void>;
  pickPuzzle(o: PickOpts): Promise<Puzzle | null>;
  countPuzzles(o: Omit<PickOpts, "exclude">): Promise<number>;
  puzzle(id: string): Promise<Puzzle | null>;
  puzzleStats(userId: string): Promise<PuzzleStats | null>;
  setPuzzleStats(s: PuzzleStats): Promise<void>;
  /** Records the first attempt only; returns false if the user had already tried this puzzle. */
  addAttempt(userId: string, a: Omit<PuzzleAttempt, "created_at">): Promise<boolean>;
  attempts(userId: string, limit: number): Promise<PuzzleAttempt[]>;
}

const id = () => randomBytes(12).toString("hex");
const now = () => new Date().toISOString();
const SESSION_DAYS = 30;

function noTls(url: string) {
  try {
    const host = new URL(url).hostname;
    return host === "localhost" || host === "127.0.0.1" || !host.includes(".") || /sslmode=disable/.test(url);
  } catch {
    return false;
  }
}

class PgStore implements Store {
  private pool: pg.Pool;
  constructor(url: string) {
    this.pool = new pg.Pool({
      connectionString: url,
      // Local and private-network hosts (e.g. Render's internal "dpg-..." hostnames) don't need TLS.
      ssl: noTls(url) ? false : { rejectUnauthorized: false },
      max: 5,
    });
  }
  private q<T extends pg.QueryResultRow>(sql: string, args: unknown[] = []) {
    return this.pool.query<T>(sql, args);
  }
  async init() {
    await this.q(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
        password_hash TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
      CREATE TABLE IF NOT EXISTS sessions (
        token TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        expires_at TIMESTAMPTZ NOT NULL);
      CREATE TABLE IF NOT EXISTS accounts (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        source TEXT NOT NULL, username TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        UNIQUE (user_id, source, username));
      CREATE TABLE IF NOT EXISTS analyses (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        game_key TEXT NOT NULL, summary JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        UNIQUE (account_id, game_key));
      CREATE TABLE IF NOT EXISTS reports (
        account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
        text TEXT NOT NULL, games INT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
      CREATE TABLE IF NOT EXISTS puzzles (
        id TEXT PRIMARY KEY, fen TEXT NOT NULL, last_move TEXT, moves TEXT NOT NULL, rating INT NOT NULL,
        themes TEXT NOT NULL DEFAULT '', source TEXT NOT NULL,
        owner TEXT REFERENCES users(id) ON DELETE CASCADE, game_url TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now());
      CREATE INDEX IF NOT EXISTS puzzles_source_rating ON puzzles (source, rating);
      CREATE TABLE IF NOT EXISTS puzzle_stats (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, rating REAL NOT NULL,
        games INT NOT NULL DEFAULT 0, wins INT NOT NULL DEFAULT 0, streak INT NOT NULL DEFAULT 0,
        best_streak INT NOT NULL DEFAULT 0, updated_at TIMESTAMPTZ NOT NULL DEFAULT now());
      CREATE TABLE IF NOT EXISTS puzzle_attempts (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, puzzle_id TEXT NOT NULL,
        solved BOOLEAN NOT NULL, rating_after REAL NOT NULL, puzzle_rating INT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(), PRIMARY KEY (user_id, puzzle_id));
      CREATE INDEX IF NOT EXISTS puzzle_attempts_recent ON puzzle_attempts (user_id, created_at DESC);
    `);
  }
  async createUser(email: string, name: string, hash: string) {
    const r = await this.q<User>(
      "INSERT INTO users (id, email, name, password_hash) VALUES ($1,$2,$3,$4) RETURNING *",
      [id(), email, name, hash],
    );
    return r.rows[0];
  }
  async userByEmail(email: string) {
    return (await this.q<User>("SELECT * FROM users WHERE email=$1", [email])).rows[0] ?? null;
  }
  async userById(uid: string) {
    return (await this.q<User>("SELECT * FROM users WHERE id=$1", [uid])).rows[0] ?? null;
  }
  async createSession(userId: string) {
    const token = randomBytes(32).toString("hex");
    await this.q(`INSERT INTO sessions (token, user_id, expires_at) VALUES ($1,$2, now() + interval '${SESSION_DAYS} days')`, [token, userId]);
    return token;
  }
  async sessionUser(token: string) {
    const r = await this.q<User>(
      "SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=$1 AND s.expires_at > now()",
      [token],
    );
    return r.rows[0] ?? null;
  }
  async deleteSession(token: string) {
    await this.q("DELETE FROM sessions WHERE token=$1", [token]);
  }
  async listAccounts(userId: string) {
    const r = await this.q<SavedAccount & { games: number }>(
      `SELECT a.*, (SELECT count(*)::int FROM analyses x WHERE x.account_id=a.id) AS games
       FROM accounts a WHERE a.user_id=$1 ORDER BY a.created_at`,
      [userId],
    );
    return r.rows;
  }
  async addAccount(userId: string, source: SavedAccount["source"], username: string) {
    const r = await this.q<SavedAccount>(
      `INSERT INTO accounts (id, user_id, source, username) VALUES ($1,$2,$3,$4)
       ON CONFLICT (user_id, source, username) DO UPDATE SET username=EXCLUDED.username RETURNING *`,
      [id(), userId, source, username],
    );
    return r.rows[0];
  }
  async deleteAccount(userId: string, aid: string) {
    await this.q("DELETE FROM accounts WHERE id=$1 AND user_id=$2", [aid, userId]);
  }
  async account(userId: string, aid: string) {
    return (await this.q<SavedAccount>("SELECT * FROM accounts WHERE id=$1 AND user_id=$2", [aid, userId])).rows[0] ?? null;
  }
  async saveAnalysis(userId: string, accountId: string, gameKey: string, summary: unknown) {
    await this.q(
      `INSERT INTO analyses (id, user_id, account_id, game_key, summary) VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (account_id, game_key) DO UPDATE SET summary=EXCLUDED.summary, created_at=now()`,
      [id(), userId, accountId, gameKey, JSON.stringify(summary)],
    );
  }
  async listAnalyses(userId: string, accountId: string) {
    return (await this.q<Analysis>("SELECT * FROM analyses WHERE user_id=$1 AND account_id=$2 ORDER BY created_at DESC LIMIT 200", [userId, accountId])).rows;
  }
  async saveReport(accountId: string, text: string, games: number) {
    await this.q(
      `INSERT INTO reports (account_id, text, games) VALUES ($1,$2,$3)
       ON CONFLICT (account_id) DO UPDATE SET text=EXCLUDED.text, games=EXCLUDED.games, created_at=now()`,
      [accountId, text, games],
    );
  }
  async report(accountId: string) {
    return (await this.q<Report>("SELECT * FROM reports WHERE account_id=$1", [accountId])).rows[0] ?? null;
  }
  async userElo(userId: string) {
    const r = await this.q<{ elo: number | null }>(
      `SELECT avg((summary->>'myElo')::int)::float AS elo FROM analyses
       WHERE user_id=$1 AND summary->>'myElo' ~ '^[0-9]+$'`,
      [userId],
    );
    const e = r.rows[0]?.elo;
    return e ? Math.round(e) : null;
  }
  async addPuzzles(list: Puzzle[]) {
    for (const p of list) {
      await this.q(
        `INSERT INTO puzzles (id, fen, last_move, moves, rating, themes, source, owner, game_url)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (id) DO NOTHING`,
        [p.id, p.fen, p.last_move, p.moves, p.rating, p.themes, p.source, p.owner, p.game_url],
      );
    }
  }
  private where(o: Omit<PickOpts, "exclude">, args: unknown[]) {
    args.push(o.min, o.max);
    let w = "p.rating BETWEEN $1 AND $2";
    if (o.pool === "mine") {
      args.push(o.userId ?? "");
      w += ` AND p.source='games' AND p.owner=$${args.length}`;
    } else if (o.pool !== "any") {
      args.push(o.pool);
      w += ` AND p.source=$${args.length}`;
    }
    if (o.userId) {
      args.push(o.userId);
      w += ` AND NOT EXISTS (SELECT 1 FROM puzzle_attempts a WHERE a.user_id=$${args.length} AND a.puzzle_id=p.id)`;
    }
    return w;
  }
  async pickPuzzle(o: PickOpts) {
    const args: unknown[] = [];
    let w = this.where(o, args);
    if (o.exclude.length) {
      args.push(o.exclude);
      w += ` AND NOT (p.id = ANY($${args.length}))`;
    }
    return (await this.q<Puzzle>(`SELECT p.* FROM puzzles p WHERE ${w} ORDER BY random() LIMIT 1`, args)).rows[0] ?? null;
  }
  async countPuzzles(o: Omit<PickOpts, "exclude">) {
    const args: unknown[] = [];
    const w = this.where(o, args);
    return (await this.q<{ n: number }>(`SELECT count(*)::int AS n FROM puzzles p WHERE ${w}`, args)).rows[0]?.n ?? 0;
  }
  async puzzle(pid: string) {
    return (await this.q<Puzzle>("SELECT * FROM puzzles WHERE id=$1", [pid])).rows[0] ?? null;
  }
  async puzzleStats(userId: string) {
    return (await this.q<PuzzleStats>("SELECT user_id, rating, games, wins, streak, best_streak FROM puzzle_stats WHERE user_id=$1", [userId])).rows[0] ?? null;
  }
  async setPuzzleStats(s: PuzzleStats) {
    await this.q(
      `INSERT INTO puzzle_stats (user_id, rating, games, wins, streak, best_streak) VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (user_id) DO UPDATE SET rating=EXCLUDED.rating, games=EXCLUDED.games, wins=EXCLUDED.wins,
         streak=EXCLUDED.streak, best_streak=EXCLUDED.best_streak, updated_at=now()`,
      [s.user_id, s.rating, s.games, s.wins, s.streak, s.best_streak],
    );
  }
  async addAttempt(userId: string, a: Omit<PuzzleAttempt, "created_at">) {
    const r = await this.q(
      `INSERT INTO puzzle_attempts (user_id, puzzle_id, solved, rating_after, puzzle_rating) VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (user_id, puzzle_id) DO NOTHING`,
      [userId, a.puzzle_id, a.solved, a.rating_after, a.puzzle_rating],
    );
    return (r.rowCount ?? 0) > 0;
  }
  async attempts(userId: string, limit: number) {
    return (
      await this.q<PuzzleAttempt>(
        "SELECT puzzle_id, solved, rating_after, puzzle_rating, created_at FROM puzzle_attempts WHERE user_id=$1 ORDER BY created_at DESC LIMIT $2",
        [userId, limit],
      )
    ).rows;
  }
}

interface FileData {
  users: User[];
  sessions: { token: string; user_id: string; expires_at: string }[];
  accounts: SavedAccount[];
  analyses: Analysis[];
  reports: Report[];
  puzzles: Puzzle[];
  puzzle_stats: PuzzleStats[];
  puzzle_attempts: (PuzzleAttempt & { user_id: string })[];
}

/** Single-process JSON file store for local development. */
class FileStore implements Store {
  private d: FileData = { users: [], sessions: [], accounts: [], analyses: [], reports: [], puzzles: [], puzzle_stats: [], puzzle_attempts: [] };
  constructor(private path: string) {}
  private save() {
    mkdirSync(dirname(this.path), { recursive: true });
    writeFileSync(this.path, JSON.stringify(this.d));
  }
  async init() {
    if (existsSync(this.path)) this.d = { ...this.d, ...JSON.parse(readFileSync(this.path, "utf8")) };
  }
  async createUser(email: string, name: string, hash: string) {
    if (this.d.users.some((u) => u.email === email)) throw Object.assign(new Error("exists"), { code: "23505" });
    const u = { id: id(), email, name, password_hash: hash, created_at: now() };
    this.d.users.push(u);
    this.save();
    return u;
  }
  async userByEmail(email: string) {
    return this.d.users.find((u) => u.email === email) ?? null;
  }
  async userById(uid: string) {
    return this.d.users.find((u) => u.id === uid) ?? null;
  }
  async createSession(userId: string) {
    const token = randomBytes(32).toString("hex");
    this.d.sessions.push({ token, user_id: userId, expires_at: new Date(Date.now() + SESSION_DAYS * 864e5).toISOString() });
    this.save();
    return token;
  }
  async sessionUser(token: string) {
    const s = this.d.sessions.find((x) => x.token === token && x.expires_at > now());
    return s ? this.userById(s.user_id) : null;
  }
  async deleteSession(token: string) {
    this.d.sessions = this.d.sessions.filter((s) => s.token !== token);
    this.save();
  }
  async listAccounts(userId: string) {
    return this.d.accounts
      .filter((a) => a.user_id === userId)
      .map((a) => ({ ...a, games: this.d.analyses.filter((x) => x.account_id === a.id).length }));
  }
  async addAccount(userId: string, source: SavedAccount["source"], username: string) {
    const ex = this.d.accounts.find((a) => a.user_id === userId && a.source === source && a.username === username);
    if (ex) return ex;
    const a = { id: id(), user_id: userId, source, username, created_at: now() };
    this.d.accounts.push(a);
    this.save();
    return a;
  }
  async deleteAccount(userId: string, aid: string) {
    this.d.accounts = this.d.accounts.filter((a) => !(a.id === aid && a.user_id === userId));
    this.d.analyses = this.d.analyses.filter((x) => x.account_id !== aid);
    this.d.reports = this.d.reports.filter((x) => x.account_id !== aid);
    this.save();
  }
  async account(userId: string, aid: string) {
    return this.d.accounts.find((a) => a.id === aid && a.user_id === userId) ?? null;
  }
  async saveAnalysis(userId: string, accountId: string, gameKey: string, summary: unknown) {
    this.d.analyses = this.d.analyses.filter((x) => !(x.account_id === accountId && x.game_key === gameKey));
    this.d.analyses.push({ id: id(), user_id: userId, account_id: accountId, game_key: gameKey, summary, created_at: now() });
    this.save();
  }
  async listAnalyses(userId: string, accountId: string) {
    return this.d.analyses
      .filter((x) => x.user_id === userId && x.account_id === accountId)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, 200);
  }
  async saveReport(accountId: string, text: string, games: number) {
    this.d.reports = this.d.reports.filter((r) => r.account_id !== accountId);
    this.d.reports.push({ account_id: accountId, text, games, created_at: now() });
    this.save();
  }
  async report(accountId: string) {
    return this.d.reports.find((r) => r.account_id === accountId) ?? null;
  }
  async userElo(userId: string) {
    const elos = this.d.analyses
      .filter((x) => x.user_id === userId)
      .map((x) => (x.summary as { myElo?: number }).myElo)
      .filter((e): e is number => typeof e === "number" && e > 0);
    return elos.length ? Math.round(elos.reduce((a, b) => a + b, 0) / elos.length) : null;
  }
  async addPuzzles(list: Puzzle[]) {
    const have = new Set(this.d.puzzles.map((p) => p.id));
    for (const p of list) if (!have.has(p.id)) this.d.puzzles.push(p);
    this.save();
  }
  private matching(o: Omit<PickOpts, "exclude">) {
    const tried = new Set(o.userId ? this.d.puzzle_attempts.filter((a) => a.user_id === o.userId).map((a) => a.puzzle_id) : []);
    return this.d.puzzles.filter(
      (p) =>
        p.rating >= o.min &&
        p.rating <= o.max &&
        !tried.has(p.id) &&
        (o.pool === "any" || (o.pool === "mine" ? p.source === "games" && p.owner === o.userId : p.source === o.pool)),
    );
  }
  async pickPuzzle(o: PickOpts) {
    const ex = new Set(o.exclude);
    const list = this.matching(o).filter((p) => !ex.has(p.id));
    return list.length ? list[Math.floor(Math.random() * list.length)] : null;
  }
  async countPuzzles(o: Omit<PickOpts, "exclude">) {
    return this.matching(o).length;
  }
  async puzzle(pid: string) {
    return this.d.puzzles.find((p) => p.id === pid) ?? null;
  }
  async puzzleStats(userId: string) {
    return this.d.puzzle_stats.find((s) => s.user_id === userId) ?? null;
  }
  async setPuzzleStats(s: PuzzleStats) {
    this.d.puzzle_stats = this.d.puzzle_stats.filter((x) => x.user_id !== s.user_id);
    this.d.puzzle_stats.push(s);
    this.save();
  }
  async addAttempt(userId: string, a: Omit<PuzzleAttempt, "created_at">) {
    if (this.d.puzzle_attempts.some((x) => x.user_id === userId && x.puzzle_id === a.puzzle_id)) return false;
    this.d.puzzle_attempts.push({ ...a, user_id: userId, created_at: now() });
    this.save();
    return true;
  }
  async attempts(userId: string, limit: number) {
    return this.d.puzzle_attempts
      .filter((a) => a.user_id === userId)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, limit)
      .map(({ user_id: _u, ...a }) => a);
  }
}

export function createStore(rootDir: string): { store: Store; kind: string } {
  const url = process.env.DATABASE_URL;
  if (url) return { store: new PgStore(url), kind: "postgres" };
  return { store: new FileStore(`${rootDir}/data/dev-db.json`), kind: "file" };
}
