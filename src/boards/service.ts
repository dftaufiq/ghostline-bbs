// Board service: view assembly, validation, and events. UI-free; screens
// map every Result to in-world phrasing.
import { getDb } from '../data/db.js';
import * as q from '../data/boards.js';
import { emit } from '../events.js';
import type {
  BoardSummary,
  PostHeader,
  Result,
  ThreadView,
} from '../types.js';
import { paginate } from './paginate.js';
import { stripAnsi, wrapLine } from '../util/render.js';

export const PAGE_SIZE = 10;

export function listBoards(): BoardSummary[] {
  const db = getDb();
  return q.listBoards(db).map((b) => {
    const stats = q.boardStats(db, b.id);
    return {
      id: b.id,
      name: b.name,
      description: b.description,
      postCount: stats.postCount,
      lastPostUtc: stats.lastPostUtc,
    };
  });
}

export function listPosts(boardId: number, page: number) {
  const db = getDb();
  const total = q.countPosts(db, boardId);
  const headers = q.postHeaders(db, boardId, 0, total);
  const mapped: PostHeader[] = headers.map((h) => ({
    id: h.id,
    subject: h.subject,
    author: h.author,
    replyCount: h.replies,
    createdUtc: h.created_utc,
  }));
  return paginate(mapped, page, PAGE_SIZE);
}

export function readThread(postId: number, replyPage: number): ThreadView | null {
  const db = getDb();
  const post = q.getPost(db, postId);
  if (post === null) return null;
  const board = q.findBoard(db, post.board_id);
  const total = q.countReplies(db, postId);
  const replies = q.fetchReplies(db, postId, 0, total);
  return {
    post,
    boardName: board?.name ?? '?',
    replies: paginate(replies, replyPage, PAGE_SIZE),
  };
}

function cleanSubject(subject: string): string | null {
  const s = stripAnsi(subject).trim();
  if (s.length < 1) return null;
  return s.slice(0, 60);
}

/** Body stored as typed, minus escapes; lines soft-wrapped at 80, max 40. */
function cleanBody(body: string): string | null {
  const lines = stripAnsi(body).replace(/\r\n?/g, '\n').split('\n');
  const wrapped: string[] = [];
  for (const line of lines) {
    if (line.trim().length === 0) {
      wrapped.push('');
      continue;
    }
    for (const piece of wrapLine(line, 80)) wrapped.push(piece);
    if (wrapped.length > 40) break;
  }
  const trimmed = wrapped.slice(0, 40).join('\n');
  if (trimmed.trim().length === 0) return null;
  return trimmed;
}

export function createPost(
  userId: number,
  boardId: number,
  subject: string,
  body: string,
): Result<{ postId: number; boardId: number }> {
  const db = getDb();
  if (q.findBoard(db, boardId) === null) return { ok: false, error: 'no-board' };
  const subj = cleanSubject(subject);
  if (subj === null) return { ok: false, error: 'bad-subject' };
  const bod = cleanBody(body);
  if (bod === null) return { ok: false, error: 'bad-body' };
  try {
    const postId = q.insertPost(db, boardId, userId, subj, bod);
    emit('POST_CREATED', { userId, boardId, postId });
    return { ok: true, value: { postId, boardId } };
  } catch {
    return { ok: false, error: 'save-failed' };
  }
}

export function createReply(
  userId: number,
  postId: number,
  body: string,
): Result<{ replyId: number; postId: number; boardId: number }> {
  const db = getDb();
  const post = q.getPost(db, postId);
  if (post === null) return { ok: false, error: 'no-post' };
  const bod = cleanBody(body);
  if (bod === null) return { ok: false, error: 'bad-body' };
  try {
    const replyId = q.insertReply(db, postId, userId, bod);
    emit('REPLY_CREATED', { userId, boardId: post.board_id, postId, replyId });
    return { ok: true, value: { replyId, postId, boardId: post.board_id } };
  } catch {
    return { ok: false, error: 'save-failed' };
  }
}
