// Boards data layer: all SQL lives here, behind prepared statements.
import type { BoardRow, PostRow, ReplyRow, UserRow } from '../types.js';
import type { Db } from './db.js';

export interface BoardStats {
  postCount: number;
  lastPostUtc: number | null;
}

export function listBoards(db: Db): BoardRow[] {
  return db
    .prepare('SELECT id, name, description FROM boards ORDER BY id')
    .all() as unknown as BoardRow[];
}

export function findBoard(db: Db, id: number): BoardRow | null {
  const row = db
    .prepare('SELECT id, name, description FROM boards WHERE id = ?')
    .get(id) as BoardRow | undefined;
  return row ?? null;
}

export function boardStats(db: Db, boardId: number): BoardStats {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS n, MAX(created_utc) AS last FROM posts
       WHERE board_id = ? AND deleted_utc IS NULL`,
    )
    .get(boardId) as { n: number; last: number | null };
  return { postCount: row.n, lastPostUtc: row.last };
}

export function insertPost(
  db: Db,
  boardId: number,
  userId: number,
  subject: string,
  body: string,
): number {
  const info = db
    .prepare(
      'INSERT INTO posts (board_id, user_id, subject, body, created_utc) VALUES (?, ?, ?, ?, ?)',
    )
    .run(boardId, userId, subject, body, Date.now());
  return Number(info.lastInsertRowid);
}

export function insertReply(
  db: Db,
  postId: number,
  userId: number,
  body: string,
): number {
  const info = db
    .prepare(
      'INSERT INTO replies (post_id, user_id, body, created_utc) VALUES (?, ?, ?, ?)',
    )
    .run(postId, userId, body, Date.now());
  return Number(info.lastInsertRowid);
}

/** Post headers for one board, newest first, with reply counts. */
export function postHeaders(
  db: Db,
  boardId: number,
  offset: number,
  limit: number,
): { id: number; subject: string; author: string; replies: number; created_utc: number }[] {
  return db
    .prepare(
      `SELECT p.id, p.subject, p.created_utc,
              COALESCE(u.handle, '(former caller)') AS author,
              (SELECT COUNT(*) FROM replies r
               WHERE r.post_id = p.id AND r.deleted_utc IS NULL) AS replies
       FROM posts p LEFT JOIN users u ON u.id = p.user_id
       WHERE p.board_id = ? AND p.deleted_utc IS NULL
       ORDER BY p.id DESC
       LIMIT ? OFFSET ?`,
    )
    .all(boardId, limit, offset) as {
    id: number;
    subject: string;
    author: string;
    replies: number;
    created_utc: number;
  }[];
}

export function countPosts(db: Db, boardId: number): number {
  const row = db
    .prepare('SELECT COUNT(*) AS n FROM posts WHERE board_id = ? AND deleted_utc IS NULL')
    .get(boardId) as { n: number };
  return row.n;
}

export function getPost(db: Db, postId: number): PostRow | null {
  const row = db
    .prepare(
      `SELECT p.id, p.board_id, p.user_id, p.subject, p.body, p.created_utc,
              COALESCE(u.handle, '(former caller)') AS author
       FROM posts p LEFT JOIN users u ON u.id = p.user_id
       WHERE p.id = ? AND p.deleted_utc IS NULL`,
    )
    .get(postId) as PostRow | undefined;
  return row ?? null;
}

export function getReplyAuthor(db: Db, userId: number): string {
  const row = db
    .prepare('SELECT handle FROM users WHERE id = ?')
    .get(userId) as { handle: string } | undefined;
  return row?.handle ?? '(former caller)';
}

export function fetchReplies(
  db: Db,
  postId: number,
  offset: number,
  limit: number,
): ReplyRow[] {
  return db
    .prepare(
      `SELECT r.id, r.post_id, r.user_id, r.body, r.created_utc,
              COALESCE(u.handle, '(former caller)') AS author
       FROM replies r LEFT JOIN users u ON u.id = r.user_id
       WHERE r.post_id = ? AND r.deleted_utc IS NULL
       ORDER BY r.id
       LIMIT ? OFFSET ?`,
    )
    .all(postId, limit, offset) as unknown as ReplyRow[];
}

export function countReplies(db: Db, postId: number): number {
  const row = db
    .prepare('SELECT COUNT(*) AS n FROM replies WHERE post_id = ? AND deleted_utc IS NULL')
    .get(postId) as { n: number };
  return row.n;
}

export function countPostsForUser(db: Db, userId: number): number {
  const row = db
    .prepare('SELECT COUNT(*) AS n FROM posts WHERE user_id = ? AND deleted_utc IS NULL')
    .get(userId) as { n: number };
  return row.n;
}

export function userById(db: Db, id: number): UserRow | null {
  const row = db
    .prepare('SELECT id, handle, pass_hash, created_utc, title, is_sysop FROM users WHERE id = ?')
    .get(id) as UserRow | undefined;
  return row ?? null;
}
