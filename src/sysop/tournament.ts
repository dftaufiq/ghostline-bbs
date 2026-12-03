// Tournament windows and champion resolution (sysop-agent task 9; REQ-5.1).
// Pure. The window is fixed by rule: Saturday, 00:00 to 23:59:59.999 UTC.
import type { ChampionSnap } from './types.js';

export const TOURNAMENT_WEEKDAY_UTC = 6;
export const DAY_MS = 86_400_000;

export function inTournamentWindow(ms: number): boolean {
  if (!Number.isFinite(ms)) return false;
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return false;
  return d.getUTCDay() === TOURNAMENT_WEEKDAY_UTC;
}

function dayKey(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** YYYY-MM-DD of the window containing `ms`, or null outside any window. */
export function openWindowKey(ms: number): string | null {
  return inTournamentWindow(ms) ? dayKey(ms) : null;
}

/**
 * The most recent window that has fully closed by `ms`: the latest
 * Saturday strictly before the current UTC day. Null for unusable input.
 */
export function lastClosedWindowKey(ms: number): string | null {
  if (!Number.isFinite(ms) || Number.isNaN(new Date(ms).getTime())) return null;
  let day = Math.floor(ms / DAY_MS) - 1;
  for (let i = 0; i < 7; i++, day--) {
    if (inTournamentWindow(day * DAY_MS)) return dayKey(day * DAY_MS);
  }
  return null;
}

/** Highest score wins; equal scores go to the earliest run id. */
export function championOf(runs: readonly ChampionSnap[]): ChampionSnap | null {
  let best: ChampionSnap | null = null;
  for (const r of runs) {
    if (best === null || r.score > best.score || (r.score === best.score && r.runId < best.runId)) {
      best = r;
    }
  }
  return best;
}
