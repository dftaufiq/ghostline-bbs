// The previous day's stored facts, for the nightly bulletin (REQ-4.1).
// Everything is read from SQLite for one UTC day; nothing is cached.
import type { Db } from './db.js';
import { dateKeyMs, type DayData } from '../sysop/compose.js';
import { championForWindow } from '../sysop/snapshot.js';
import { inTournamentWindow } from '../sysop/tournament.js';

const DAY_MS = 86_400_000;

export function loadDayData(db: Db, dateKey: string): DayData {
  const start = dateKeyMs(dateKey);
  const empty: DayData = { dateKey, postsByBoard: [], newCallers: 0, topScores: [] };
  if (start === null) return empty;
  const end = start + DAY_MS;

  const postsByBoard = db
    .prepare(
      `SELECT b.name AS board, COUNT(*) AS count
       FROM posts p
       JOIN boards b ON b.id = p.board_id
       JOIN users u ON u.id = p.user_id
       WHERE p.created_utc >= ? AND p.created_utc < ?
         AND p.deleted_utc IS NULL AND u.is_sysop = 0
       GROUP BY b.id ORDER BY b.id`,
    )
    .all(start, end) as { board: string; count: number }[];

  const callers = db
    .prepare(
      'SELECT COUNT(*) AS n FROM users WHERE created_utc >= ? AND created_utc < ? AND is_sysop = 0',
    )
    .get(start, end) as { n: number };

  const topScores = db
    .prepare(
      `SELECT u.handle AS handle, r.score AS score
       FROM door_runs r JOIN users u ON u.id = r.user_id
       WHERE r.created_utc >= ? AND r.created_utc < ?
       ORDER BY r.score DESC, r.id ASC LIMIT 3`,
    )
    .all(start, end) as { handle: string; score: number }[];

  const day: DayData = { dateKey, postsByBoard, newCallers: callers.n, topScores };
  // The bulletin posts the day after the day it summarizes.
  if (inTournamentWindow(end)) day.tournamentToday = true;
  if (inTournamentWindow(start)) {
    const c = championForWindow(db, dateKey);
    day.tournamentResult = c === null ? null : { handle: c.handle, score: c.score };
  }
  return day;
}
