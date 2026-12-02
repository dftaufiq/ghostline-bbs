// SysOp log: every connection, login, registration, logoff, and SysOp
// action lands here. A failed log write must never face the caller.
import type { DatabaseSync } from 'node:sqlite';
import { getDb } from './db.js';

export interface LogLine {
  ts_utc: number;
  kind: string;
  detail: string;
}

export function appendLog(kind: string, detail: string, db: DatabaseSync = getDb()): void {
  try {
    db.prepare('INSERT INTO sysop_log (ts_utc, kind, detail) VALUES (?, ?, ?)').run(
      Date.now(),
      kind,
      detail,
    );
  } catch (err) {
    // The logbook's spine is broken. We note it quietly and carry on.
    console.error(`[sysop-log] write failed (${kind}):`, err);
  }
}

export function recentLog(limit: number, db: DatabaseSync = getDb()): LogLine[] {
  try {
    return db
      .prepare('SELECT ts_utc, kind, detail FROM sysop_log ORDER BY id DESC LIMIT ?')
      .all(limit) as unknown as LogLine[];
  } catch {
    return [];
  }
}
