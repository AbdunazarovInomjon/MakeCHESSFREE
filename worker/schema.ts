// D1 (SQLite) tables. Created on first use, like the Postgres ones in server/db.ts.
export const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
    password_hash TEXT NOT NULL, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS accounts (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    source TEXT NOT NULL, username TEXT NOT NULL, created_at TEXT NOT NULL,
    UNIQUE (user_id, source, username))`,
  `CREATE TABLE IF NOT EXISTS analyses (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    game_key TEXT NOT NULL, summary TEXT NOT NULL, created_at TEXT NOT NULL,
    UNIQUE (account_id, game_key))`,
  `CREATE INDEX IF NOT EXISTS analyses_user ON analyses (user_id)`,
  `CREATE TABLE IF NOT EXISTS reports (
    account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
    text TEXT NOT NULL, games INTEGER NOT NULL, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS puzzles (
    id TEXT PRIMARY KEY, fen TEXT NOT NULL, last_move TEXT, moves TEXT NOT NULL, rating INTEGER NOT NULL,
    themes TEXT NOT NULL DEFAULT '', source TEXT NOT NULL,
    owner TEXT REFERENCES users(id) ON DELETE CASCADE, game_url TEXT, created_at TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS puzzles_source_rating ON puzzles (source, rating)`,
  `CREATE TABLE IF NOT EXISTS puzzle_stats (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, rating REAL NOT NULL,
    games INTEGER NOT NULL DEFAULT 0, wins INTEGER NOT NULL DEFAULT 0, streak INTEGER NOT NULL DEFAULT 0,
    best_streak INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS puzzle_attempts (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, puzzle_id TEXT NOT NULL,
    solved INTEGER NOT NULL, rating_after REAL NOT NULL, puzzle_rating INTEGER NOT NULL,
    created_at TEXT NOT NULL, PRIMARY KEY (user_id, puzzle_id))`,
  `CREATE INDEX IF NOT EXISTS puzzle_attempts_recent ON puzzle_attempts (user_id, created_at DESC)`,
];
