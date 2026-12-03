// Next-login delivery queue for SysOp notices (sysop-agent REQ-2.1,
// REQ-3.1). Delivery and the exactly-once mark arrive with task 8.
import type { Db } from './db.js';

/** Queue an in-world, pre-composed notice for a caller who is not on the line. */
export function enqueueNotice(db: Db, userId: number, text: string, nowMs: number): number {
  const info = db
    .prepare('INSERT INTO sysop_pending_notices (user_id, text, created_utc) VALUES (?, ?, ?)')
    .run(userId, text, nowMs);
  return Number(info.lastInsertRowid);
}

export interface PendingNotice {
  id: number;
  text: string;
  created_utc: number;
}

/** Undelivered notices for one caller, oldest first. */
export function undeliveredFor(db: Db, userId: number): PendingNotice[] {
  return db
    .prepare(
      `SELECT id, text, created_utc FROM sysop_pending_notices
       WHERE user_id = ? AND delivered_utc IS NULL ORDER BY id`,
    )
    .all(userId) as unknown as PendingNotice[];
}

/**
 * Claim one notice for delivery. True only for the caller that flips it
 * from undelivered to delivered, so a notice can be handed over once.
 */
export function claimNotice(db: Db, id: number, nowMs: number): boolean {
  const res = db
    .prepare('UPDATE sysop_pending_notices SET delivered_utc = ? WHERE id = ? AND delivered_utc IS NULL')
    .run(nowMs, id);
  return Number(res.changes) === 1;
}

/** Give a claimed notice back to the queue (delivery failed). */
export function releaseNotice(db: Db, id: number): void {
  db.prepare('UPDATE sysop_pending_notices SET delivered_utc = NULL WHERE id = ?').run(id);
}
