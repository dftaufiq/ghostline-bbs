// Small key/value bookkeeping for the SysOp agent (sysop_meta).
import type { Db } from './db.js';

export const LAST_BULLETIN_KEY = 'last_bulletin_date';

export function getMeta(db: Db, key: string): string | null {
  const row = db.prepare('SELECT value FROM sysop_meta WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  return row?.value ?? null;
}

export function setMeta(db: Db, key: string, value: string): void {
  db.prepare(
    `INSERT INTO sysop_meta (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  ).run(key, value);
}
