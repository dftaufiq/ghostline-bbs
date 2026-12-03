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
