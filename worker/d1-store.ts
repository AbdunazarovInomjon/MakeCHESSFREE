// The account and puzzle store on Cloudflare D1. Same behaviour as PgStore in server/db.ts.
import { randomBytes } from "node:crypto";
import type { Analysis, PickOpts, Puzzle, PuzzleAttempt, PuzzleStats, Report, SavedAccount, Store, User } from "../server/db";
import { SCHEMA } from "./schema";

const id = () => randomBytes(12).toString("hex");
const now = () => new Date().toISOString();
const SESSION_DAYS = 30;

export class D1Store implements Store {
  constructor(private db: D1Database) {}

  private stmt(sql: string, args: unknown[]) {
    return this.db.prepare(sql).bind(...args);
  }
  private first<T>(sql: string, ...args: unknown[]) {
    return this.stmt(sql, args).first<T>();
  }
  private async all<T>(sql: string, ...args: unknown[]) {
    return (await this.stmt(sql, args).all<T>()).results;
  }
  private run(sql: string, ...args: unknown[]) {
    return this.stmt(sql, args).run();
  }

  async init() {
    await this.db.batch(SCHEMA.map((sql) => this.db.prepare(sql)));
  }
  async createUser(email: string, name: string, hash: string) {
    const u: User = { id: id(), email, name, password_hash: hash, created_at: now() };
    await this.run("INSERT INTO users (id, email, name, password_hash, created_at) VALUES (?,?,?,?,?)", u.id, u.email, u.name, u.password_hash, u.created_at);
    return u;
  }
  userByEmail(email: string) {
    return this.first<User>("SELECT * FROM users WHERE email=?", email);
  }
  userById(uid: string) {
    return this.first<User>("SELECT * FROM users WHERE id=?", uid);
  }
  async createSession(userId: string) {
    const token = randomBytes(32).toString("hex");
    const expires = new Date(Date.now() + SESSION_DAYS * 864e5).toISOString();
    await this.run("INSERT INTO sessions (token, user_id, expires_at) VALUES (?,?,?)", token, userId, expires);
    return token;
  }
  sessionUser(token: string) {
    return this.first<User>("SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires_at > ?", token, now());
  }
  async deleteSession(token: string) {
    await this.run("DELETE FROM sessions WHERE token=? OR expires_at < ?", token, now());
  }
  listAccounts(userId: string) {
    return this.all<SavedAccount & { games: number }>(
      `SELECT a.*, (SELECT count(*) FROM analyses x WHERE x.account_id=a.id) AS games
       FROM accounts a WHERE a.user_id=? ORDER BY a.created_at`,
      userId,
    );
  }
  async addAccount(userId: string, source: SavedAccount["source"], username: string) {
    await this.run(
      "INSERT INTO accounts (id, user_id, source, username, created_at) VALUES (?,?,?,?,?) ON CONFLICT (user_id, source, username) DO NOTHING",
      id(), userId, source, username, now(),
    );
    return (await this.first<SavedAccount>("SELECT * FROM accounts WHERE user_id=? AND source=? AND username=?", userId, source, username))!;
  }
  async deleteAccount(userId: string, aid: string) {
    await this.run("DELETE FROM accounts WHERE id=? AND user_id=?", aid, userId);
  }
  account(userId: string, aid: string) {
    return this.first<SavedAccount>("SELECT * FROM accounts WHERE id=? AND user_id=?", aid, userId);
  }
  async saveAnalysis(userId: string, accountId: string, gameKey: string, summary: unknown) {
    await this.run(
      `INSERT INTO analyses (id, user_id, account_id, game_key, summary, created_at) VALUES (?,?,?,?,?,?)
       ON CONFLICT (account_id, game_key) DO UPDATE SET summary=excluded.summary, created_at=excluded.created_at`,
      id(), userId, accountId, gameKey, JSON.stringify(summary), now(),
    );
  }
  async listAnalyses(userId: string, accountId: string) {
    const rows = await this.all<Analysis & { summary: string }>(
      "SELECT * FROM analyses WHERE user_id=? AND account_id=? ORDER BY created_at DESC LIMIT 200",
      userId, accountId,
    );
    return rows.map((r) => ({ ...r, summary: JSON.parse(r.summary) as unknown }));
  }
  async saveReport(accountId: string, text: string, games: number) {
    await this.run(
      `INSERT INTO reports (account_id, text, games, created_at) VALUES (?,?,?,?)
       ON CONFLICT (account_id) DO UPDATE SET text=excluded.text, games=excluded.games, created_at=excluded.created_at`,
      accountId, text, games, now(),
    );
  }
  report(accountId: string) {
    return this.first<Report>("SELECT * FROM reports WHERE account_id=?", accountId);
  }
  async userElo(userId: string) {
    const r = await this.first<{ elo: number | null }>(
      `SELECT avg(json_extract(summary, '$.myElo')) AS elo FROM analyses
       WHERE user_id=? AND json_type(summary, '$.myElo') IN ('integer', 'real') AND json_extract(summary, '$.myElo') > 0`,
      userId,
    );
    return r?.elo ? Math.round(r.elo) : null;
  }
  async addPuzzles(list: Puzzle[]) {
    if (!list.length) return;
    const t = now();
    await this.db.batch(
      list.map((p) =>
        this.stmt(
          `INSERT INTO puzzles (id, fen, last_move, moves, rating, themes, source, owner, game_url, created_at)
           VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT (id) DO NOTHING`,
          [p.id, p.fen, p.last_move, p.moves, Math.round(p.rating), p.themes, p.source, p.owner, p.game_url, t],
        ),
      ),
    );
  }
  private where(o: Omit<PickOpts, "exclude">, args: unknown[]) {
    args.push(o.min, o.max);
    let w = "p.rating BETWEEN ? AND ?";
    if (o.pool === "mine") {
      args.push(o.userId ?? "");
      w += " AND p.source='games' AND p.owner=?";
    } else if (o.pool !== "any") {
      args.push(o.pool);
      w += " AND p.source=?";
    }
    if (o.userId) {
      args.push(o.userId);
      w += " AND NOT EXISTS (SELECT 1 FROM puzzle_attempts a WHERE a.user_id=? AND a.puzzle_id=p.id)";
    }
    return w;
  }
  pickPuzzle(o: PickOpts) {
    const args: unknown[] = [];
    let w = this.where(o, args);
    if (o.exclude.length) {
      args.push(...o.exclude);
      w += ` AND p.id NOT IN (${o.exclude.map(() => "?").join(",")})`;
    }
    return this.first<Puzzle>(`SELECT p.* FROM puzzles p WHERE ${w} ORDER BY random() LIMIT 1`, ...args);
  }
  async countPuzzles(o: Omit<PickOpts, "exclude">) {
    const args: unknown[] = [];
    const w = this.where(o, args);
    return (await this.first<{ n: number }>(`SELECT count(*) AS n FROM puzzles p WHERE ${w}`, ...args))?.n ?? 0;
  }
  puzzle(pid: string) {
    return this.first<Puzzle>("SELECT * FROM puzzles WHERE id=?", pid);
  }
  puzzleStats(userId: string) {
    return this.first<PuzzleStats>("SELECT user_id, rating, games, wins, streak, best_streak FROM puzzle_stats WHERE user_id=?", userId);
  }
  async setPuzzleStats(s: PuzzleStats) {
    await this.run(
      `INSERT INTO puzzle_stats (user_id, rating, games, wins, streak, best_streak, updated_at) VALUES (?,?,?,?,?,?,?)
       ON CONFLICT (user_id) DO UPDATE SET rating=excluded.rating, games=excluded.games, wins=excluded.wins,
         streak=excluded.streak, best_streak=excluded.best_streak, updated_at=excluded.updated_at`,
      s.user_id, s.rating, s.games, s.wins, s.streak, s.best_streak, now(),
    );
  }
  async addAttempt(userId: string, a: Omit<PuzzleAttempt, "created_at">) {
    const r = await this.run(
      `INSERT INTO puzzle_attempts (user_id, puzzle_id, solved, rating_after, puzzle_rating, created_at) VALUES (?,?,?,?,?,?)
       ON CONFLICT (user_id, puzzle_id) DO NOTHING`,
      userId, a.puzzle_id, a.solved ? 1 : 0, a.rating_after, a.puzzle_rating, now(),
    );
    return r.meta.changes > 0;
  }
  async attempts(userId: string, limit: number) {
    const rows = await this.all<PuzzleAttempt & { solved: unknown }>(
      "SELECT puzzle_id, solved, rating_after, puzzle_rating, created_at FROM puzzle_attempts WHERE user_id=? ORDER BY created_at DESC LIMIT ?",
      userId, limit,
    );
    return rows.map((r) => ({ ...r, solved: Boolean(r.solved) }));
  }
}
