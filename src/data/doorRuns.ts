// Door-game data layer: runs, per-user best, leaderboard. All SQL lives
// here, behind prepared statements (tech.md).
import type { Db } from './db.js';

export type DoorOutcome = 'ESCAPED' | 'DIED';

export interface NewRun {
  userId: number;
  seed: number;
  score: number;
  turns: number;
  artifacts: number;
  outcome: DoorOutcome;
  /** UTC milliseconds; defaults to now at the data-layer edge. */
  createdUtc?: number;
}

export interface RunRow {
  id: number;
  user_id: number;
  handle: string;
  seed: number;
  score: number;
  turns: number;
  artifacts: number;
  outcome: DoorOutcome;
  created_utc: number;
}

export interface BestRow {
  user_id: number;
  best_score: number;
  run_id: number;
}

export interface InsertRunResult {
  runId: number;
  /** Best before this run; null if the caller had none. */
  previousBest: number | null;
  /** Best after this run. */
  newBest: number | null;
  /** True when this run replaced (or created) the caller's best. */
  improved: boolean;
}

/** Personal best for one user, or null if none is recorded. */
export function personalBest(db: Db, userId: number): BestRow | null {
  const row = db
    .prepare('SELECT user_id, best_score, run_id FROM user_best WHERE user_id = ?')
    .get(userId) as BestRow | undefined;
  return row ?? null;
}

/**
 * Insert a run and update the caller's best in one transaction.
 * A death is logged as a run but never touches user_best. An escape
 * replaces the best only when strictly higher (or when none exists).
 */
export function insertRun(db: Db, run: NewRun): InsertRunResult {
  db.exec('BEGIN');
  try {
    const info = db
      .prepare(
        `INSERT INTO door_runs (user_id, seed, score, turns, artifacts, outcome, created_utc)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        run.userId,
        run.seed,
        run.score,
        run.turns,
        run.artifacts,
        run.outcome,
        run.createdUtc ?? Date.now(),
      );
    const runId = Number(info.lastInsertRowid);
    const prev = personalBest(db, run.userId);
    const previousBest = prev === null ? null : prev.best_score;
    let improved = false;
    if (run.outcome === 'ESCAPED' && (prev === null || run.score > prev.best_score)) {
      db.prepare(
        `INSERT INTO user_best (user_id, best_score, run_id) VALUES (?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET best_score = excluded.best_score,
                                            run_id = excluded.run_id`,
      ).run(run.userId, run.score, runId);
      improved = true;
    }
    db.exec('COMMIT');
    return {
      runId,
      previousBest,
      newBest: improved ? run.score : previousBest,
      improved,
    };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/** Top runs: score descending, then lower run id first (strict total order). */
export function topRuns(db: Db, limit: number): RunRow[] {
  return db
    .prepare(
      `SELECT r.id, r.user_id, u.handle, r.seed, r.score, r.turns, r.artifacts,
              r.outcome, r.created_utc
       FROM door_runs r JOIN users u ON u.id = r.user_id
       ORDER BY r.score DESC, r.id ASC
       LIMIT ?`,
    )
    .all(limit) as unknown as RunRow[];
}
