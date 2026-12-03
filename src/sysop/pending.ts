// Next-login delivery of queued SysOp notices (sysop-agent task 8;
// REQ-2.1, REQ-3.1). Runs from the post-auth hook, right after the main
// menu renders, so notices are the first lines the caller sees.
import type { Db } from '../data/db.js';
import { claimNotice, releaseNotice, undeliveredFor } from '../data/pendingNotices.js';

/**
 * Hand each undelivered notice to `write`, oldest first, marking it
 * delivered exactly once. If a write throws or reports false, that notice goes back in the
 * queue and delivery stops; later notices wait for the next login. Never
 * throws into the login flow. Returns how many were delivered.
 */
export function deliverPendingNotices(
  db: Db,
  userId: number,
  write: (text: string) => boolean | void,
  now: () => number = () => Date.now(),
): number {
  let delivered = 0;
  try {
    for (const notice of undeliveredFor(db, userId)) {
      if (!claimNotice(db, notice.id, now())) continue; // someone else has it
      let ok = false;
      try {
        ok = write(`\n${notice.text}\n\n`) !== false;
      } catch {
        ok = false;
      }
      if (!ok) {
        releaseNotice(db, notice.id);
        break;
      }
      delivered += 1;
    }
  } catch (err) {
    // The queue could not be read. The caller logs in regardless.
    console.error('[sysop-agent] pending notices unavailable:', err);
  }
  return delivered;
}
