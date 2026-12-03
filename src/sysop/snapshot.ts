// Read-side of the agent: builds the WorldSnapshot the rule engine judges,
// from SQLite, for exactly the events drained this tick (sysop-agent
// task 7). Impure by nature; everything it returns is plain data.
import type { Db } from '../data/db.js';
import { loadWordList } from '../data/wordList.js';
import { getMeta } from '../data/sysopMeta.js';
import { TITLE_SEPARATOR, titledKey } from './rules.js';
import { dateKeyMs } from './compose.js';
import { championOf, DAY_MS } from './tournament.js';
import type { ChampionSnap, ContentSnap, RunSnap, SysOpEvent, WorldSnapshot } from './types.js';

interface PostQ {
  id: number;
  user_id: number;
  subject: string;
  body: string;
  board: string;
  handle: string;
}

function postContent(db: Db, postId: number): ContentSnap | null {
  const r = db
    .prepare(
      `SELECT p.id, p.user_id, p.subject, p.body, b.name AS board, u.handle AS handle
       FROM posts p JOIN boards b ON b.id = p.board_id JOIN users u ON u.id = p.user_id
       WHERE p.id = ? AND p.deleted_utc IS NULL AND u.is_sysop = 0`,
    )
    .get(postId) as PostQ | undefined;
  if (r === undefined) return null;
  return {
    kind: 'post',
    id: r.id,
    authorId: r.user_id,
    authorHandle: r.handle,
    boardName: r.board,
    subject: r.subject,
    body: r.body,
  };
}

function replyContent(db: Db, replyId: number): ContentSnap | null {
  const r = db
    .prepare(
      `SELECT r.id, r.user_id, r.body, b.name AS board, u.handle AS handle
       FROM replies r JOIN posts p ON p.id = r.post_id
       JOIN boards b ON b.id = p.board_id JOIN users u ON u.id = r.user_id
       WHERE r.id = ? AND r.deleted_utc IS NULL AND u.is_sysop = 0`,
    )
    .get(replyId) as Omit<PostQ, 'subject'> | undefined;
  if (r === undefined) return null;
  return {
    kind: 'reply',
    id: r.id,
    authorId: r.user_id,
    authorHandle: r.handle,
    boardName: r.board,
    subject: '',
    body: r.body,
  };
}

function runSnap(db: Db, runId: number): RunSnap | null {
  const r = db
    .prepare(
      `SELECT r.id, r.user_id, r.score, r.outcome, r.created_utc, u.handle AS handle, u.title AS title
       FROM door_runs r JOIN users u ON u.id = r.user_id WHERE r.id = ?`,
    )
    .get(runId) as
    | {
        id: number;
        user_id: number;
        score: number;
        outcome: 'ESCAPED' | 'DIED';
        created_utc: number;
        handle: string;
        title: string | null;
      }
    | undefined;
  if (r === undefined) return null;
  const escapes = db
    .prepare("SELECT COUNT(*) AS n FROM door_runs WHERE user_id = ? AND outcome = 'ESCAPED' AND id <= ?")
    .get(r.user_id, r.id) as { n: number };
  return {
    runId: r.id,
    userId: r.user_id,
    handle: r.handle,
    score: r.score,
    outcome: r.outcome,
    createdUtc: r.created_utc,
    escapesThrough: escapes.n,
    titlesHeld: (r.title ?? '').split(TITLE_SEPARATOR).filter((t) => t.length > 0),
    titled: getMeta(db, titledKey(r.id)) !== null,
  };
}

export function buildSnapshot(db: Db, events: readonly SysOpEvent[]): WorldSnapshot {
  const content: ContentSnap[] = [];
  const runs: RunSnap[] = [];
  for (const ev of events) {
    if (ev.kind === 'POST_CREATED') {
      const c = postContent(db, ev.postId);
      if (c !== null) content.push(c);
    } else if (ev.kind === 'REPLY_CREATED') {
      const c = replyContent(db, ev.replyId);
      if (c !== null) content.push(c);
    } else if (ev.kind === 'RUN_FINISHED') {
      const r = runSnap(db, ev.runId);
      if (r !== null) runs.push(r);
    }
  }
  return { words: loadWordList(db), content, runs };
}

/**
 * Champion of one tournament window: the best run tagged `tournament`
 * on that UTC day, ties to the earliest run id. Null if nobody entered.
 */
export function championForWindow(db: Db, windowKey: string): ChampionSnap | null {
  const start = dateKeyMs(windowKey);
  if (start === null) return null;
  const rows = db
    .prepare(
      `SELECT r.id AS runId, r.user_id AS userId, u.handle AS handle, r.score AS score
       FROM door_runs r JOIN users u ON u.id = r.user_id
       WHERE r.tournament = 1 AND r.created_utc >= ? AND r.created_utc < ?`,
    )
    .all(start, start + DAY_MS) as unknown as ChampionSnap[];
  return championOf(rows);
}
