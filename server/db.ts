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
}

interface FileData {
  users: User[];
  sessions: { token: string; user_id: string; expires_at: string }[];
  accounts: SavedAccount[];
  analyses: Analysis[];
  reports: Report[];
}

/** Single-process JSON file store for local development. */
class FileStore implements Store {
  private d: FileData = { users: [], sessions: [], accounts: [], analyses: [], reports: [] };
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
}

export function createStore(rootDir: string): { store: Store; kind: string } {
  const url = process.env.DATABASE_URL;
  if (url) return { store: new PgStore(url), kind: "postgres" };
  return { store: new FileStore(`${rootDir}/data/dev-db.json`), kind: "file" };
}
