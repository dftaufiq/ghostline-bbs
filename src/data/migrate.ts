// Versioned schema migrations, tracked via PRAGMA user_version.
// Each step runs once, in order, on boot, with prepared statements.
import type { DatabaseSync } from 'node:sqlite';

const STEP_1 = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  handle TEXT NOT NULL UNIQUE COLLATE NOCASE,
  pass_hash TEXT NOT NULL,
  created_utc INTEGER NOT NULL,
  title TEXT,
  is_sysop INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS sysop_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts_utc INTEGER NOT NULL,
  kind TEXT NOT NULL,
  detail TEXT NOT NULL
);
`;

const STEP_2 = `
CREATE TABLE IF NOT EXISTS boards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  board_id INTEGER NOT NULL REFERENCES boards(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  created_utc INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS replies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id INTEGER NOT NULL REFERENCES posts(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  body TEXT NOT NULL,
  created_utc INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_posts_board ON posts(board_id, id);
CREATE INDEX IF NOT EXISTS idx_replies_post ON replies(post_id, id);
`;

const STEP_3 = `
CREATE TABLE IF NOT EXISTS door_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  seed INTEGER NOT NULL,
  score INTEGER NOT NULL,
  turns INTEGER NOT NULL,
  artifacts INTEGER NOT NULL,
  outcome TEXT NOT NULL,
  created_utc INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_door_runs_board ON door_runs(score DESC, id);
CREATE TABLE IF NOT EXISTS user_best (
  user_id INTEGER PRIMARY KEY REFERENCES users(id),
  best_score INTEGER NOT NULL,
  run_id INTEGER NOT NULL REFERENCES door_runs(id)
);
`;

// SysOp agent (module 5): moderation word list, next-login notice queue,
// agent bookkeeping, soft-delete columns, and the tournament run tag.
// The seeded list is deliberately mild: period-hostile slang the SysOp has
// no patience for. Operators extend it with plain INSERTs, no code change.
const STEP_4 = `
CREATE TABLE IF NOT EXISTS word_list (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  word TEXT NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS sysop_pending_notices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  text TEXT NOT NULL,
  created_utc INTEGER NOT NULL,
  delivered_utc INTEGER
);
CREATE INDEX IF NOT EXISTS idx_pending_user ON sysop_pending_notices(user_id, delivered_utc);
CREATE TABLE IF NOT EXISTS sysop_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
ALTER TABLE posts ADD COLUMN deleted_utc INTEGER;
ALTER TABLE replies ADD COLUMN deleted_utc INTEGER;
ALTER TABLE door_runs ADD COLUMN tournament INTEGER NOT NULL DEFAULT 0;
INSERT OR IGNORE INTO word_list (word) VALUES
  ('yeet'), ('skibidi'), ('rizz'), ('poggers'), ('bruh'), ('cringe'),
  ('noob'), ('lmao'), ('dingus'), ('jerkface'), ('buttface'), ('moron');
`;

const STEPS: string[] = [STEP_1, STEP_2, STEP_3, STEP_4];

export function runMigrations(db: DatabaseSync, target: number): void {
  const current = (
    db.prepare('PRAGMA user_version').get() as { user_version: number }
  ).user_version;
  for (let v = current; v < target; v++) {
    const step = STEPS[v];
    if (step === undefined) {
      throw new Error(`No migration script for version ${v + 1}`);
    }
    db.exec('BEGIN');
    try {
      db.exec(step);
      db.exec(`PRAGMA user_version = ${v + 1}`);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
}
