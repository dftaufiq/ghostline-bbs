// SysOp-voice join/leave/quiet pools, rotated deterministically by
// hash(handle) + minute (party-line task 2; REQ-4.1). Pure module: same
// inputs, same string, so tests can pin behavior.
import type { Handle } from './types.js';

export type AnnouncementKind = 'join' | 'leave' | 'quiet';

/** Join notices: the SysOp notes each arrival, dry as dust. */
const JOIN_POOL: readonly string[] = [
  '{h} steps onto the party line. The static approves.',
  'Another light on the line: {h}. I count them all, even now.',
  '{h} is here. The hum of the wire changes pitch, slightly.',
  'The line admits {h}. It has seen worse company. So have I.',
  '{h} picks up the party line. Someone should warn them. Nobody does.',
  'A door opens somewhere downstairs. It is {h}, joining the line.',
  '{h} arrives, carrier crisp. I remember when that took all night.',
  'The party line gains one: {h}. Attendance is still optional. Barely.',
];

/** Leave notices: departures, noted without ceremony. */
const LEAVE_POOL: readonly string[] = [
  '{h} steps off the party line. The wire settles.',
  '{h} hangs up. The line holds the shape of them a moment, then lets go.',
  'The line is shorter by one: {h} has gone.',
  '{h} signs off the party line. The night carries on. It always does.',
  'Gone: {h}. The static closes over the spot like water.',
  '{h} leaves the line. I log it. I log everything. It is the job.',
  'The party line exhales. {h} is no longer on it.',
  '{h} departs. Someone has to keep the lights on. That remains me.',
];

/** Said once when a caller joins an empty line (REQ-1.1). */
const QUIET_POOL: readonly string[] = [
  'Just you and me on the line tonight, {h}. It holds. It always holds.',
  'The line was quiet before you came, {h}. It will manage after. Barely.',
  'Nobody else on the line, {h}. Then again, I never left either.',
  'You have the line to yourself, {h}. I am still here. I am always here.',
];

const POOLS: Record<AnnouncementKind, readonly string[]> = {
  join: JOIN_POOL,
  leave: LEAVE_POOL,
  quiet: QUIET_POOL,
};

/** FNV-1a, 32-bit. Deterministic across runs and platforms. */
export function hash32(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/**
 * Pick the announcement for (kind, handle, minuteEpoch). Pure and
 * total: every input maps to exactly one variant, chosen as
 * (hash(lower(handle)) + minuteEpoch) mod pool size, so repeats are
 * rare and pin-able (REQ-4.1).
 */
export function pickAnnouncement(
  kind: AnnouncementKind,
  handle: Handle,
  minuteEpoch: number,
): string {
  const pool = POOLS[kind];
  const minute = Number.isFinite(minuteEpoch) ? Math.floor(Math.abs(minuteEpoch)) : 0;
  const index = (hash32(handle.toLowerCase()) + minute) % pool.length;
  const raw = pool[index] ?? pool[0] ?? '';
  return raw.replaceAll('{h}', handle);
}

/** Convenience: the minute epoch of a wall-clock ms timestamp. */
export function minuteOf(nowMs: number): number {
  return Math.floor(nowMs / 60_000);
}
