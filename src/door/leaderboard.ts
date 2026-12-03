// Door-game leaderboard: thin wrappers over the data layer plus the
// 80-column renderer. Everything shown is derived from stored runs
// (REQ-5.1); no in-memory ranking.
import { getDb, type Db } from '../data/db.js';
import { personalBest, topRuns as queryTopRuns, type RunRow } from '../data/doorRuns.js';
import { fmtBbsDate, padRight, stripAnsi, trunc } from '../util/render.js';

export const BOARD_SIZE = 10;

/** Top runs: score desc, then lower run id first. */
export function topRuns(db: Db, limit = BOARD_SIZE): RunRow[] {
  return queryTopRuns(db, limit);
}

/** True when `score` would beat the caller's stored best (or none exists). */
export function isPersonalBest(db: Db, userId: number, score: number): boolean {
  const best = personalBest(db, userId);
  return best === null || score > best.best_score;
}

/** One row per line, at most 79 columns. */
export function renderRows(rows: readonly RunRow[]): string[] {
  const lines = [` ${padRight('#', 3)} ${padRight('HANDLE', 20)} ${padRight('SCORE', 6)} ${padRight('OUTCOME', 8)} DATE`];
  rows.forEach((r, i) => {
    const handle = trunc(stripAnsi(r.handle).replace(/\s+/g, ' '), 20);
    lines.push(
      ` ${padRight(String(i + 1), 3)} ${padRight(handle, 20)} ${padRight(String(r.score), 6)} ${padRight(r.outcome, 8)} ${fmtBbsDate(r.created_utc)}`,
    );
  });
  return lines;
}

/** The leaderboard as terminal text. Never throws. */
export function leaderboardText(db?: Db): string {
  try {
    const rows = topRuns(db ?? getDb());
    if (rows.length === 0) {
      return 'The crypt ledger is empty. Nobody has come back up yet.';
    }
    return ['Crypt of the Dead Modem: top runs', ...renderRows(rows)].join('\n');
  } catch {
    return 'The crypt flickers. Something broke on my end.';
  }
}
