// Party-line membership: the single place a session joins or leaves
// the line (party-line tasks 9 and 10; REQ-1.1, REQ-5.1). Every way
// out (Q, BYE, lost carrier, grace expiry, socket error) funnels into
// `leave(session, reason)`, so presence cleanup and the SysOp's
// announcement happen exactly once, whatever the cause.
import type { Session } from '../types.js';
import { getPartyLine, type PartyLine } from './partyLine.js';
import type { ChatPusher } from './types.js';

export type LeaveReason =
  | 'quit'
  | 'bye'
  | 'lost carrier'
  | 'grace expired'
  | 'socket error';

export interface MembershipOptions {
  /** Channel override for tests; defaults to the singleton. */
  line?: PartyLine;
}

/** Put a session on the line (or re-seat it on a new wire). */
export function join(
  session: Session,
  pusher: ChatPusher,
  opts: MembershipOptions = {},
): 'joined' | 'reseated' {
  const line = opts.line ?? getPartyLine();
  const result = line.join(session.handle, pusher);
  session.moduleContext.partyLine = true;
  return result;
}

/**
 * Take a session off the line. With `pusher`, only the wire that is
 * still seated may remove the caller: a stale socket's late cleanup
 * cannot unseat a resumed or taken-over session. Without it (Q, BYE,
 * grace expiry) the handle is removed outright. Idempotent; never
 * throws; returns whether anyone was actually removed.
 */
export function leave(
  session: Session,
  reason: LeaveReason,
  opts: MembershipOptions & { pusher?: ChatPusher } = {},
): boolean {
  let left = false;
  try {
    const line = opts.line ?? getPartyLine();
    left =
      opts.pusher !== undefined
        ? line.drop(opts.pusher, reason)
        : line.leaveHandle(session.handle, reason);
  } catch {
    // Cleanup must never take the caller's teardown down with it.
  }
  if (left) session.moduleContext.partyLine = false;
  return left;
}
