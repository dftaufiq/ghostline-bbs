// Shared types for GhostLine BBS. No `any` in public APIs (tech.md).

export type ScreenId =
  | 'menu'
  | 'login-info'
  | 'caller-log'
  | 'board-list'
  | 'board-index'
  | 'thread-view'
  | 'compose-post'
  | 'compose-reply';

/** Result of the pure command parser. */
export type ParseResult =
  | { kind: 'command'; name: string; args: string }
  | { kind: 'unknown'; raw: string }
  | { kind: 'empty' };

export interface UserRow {
  id: number;
  handle: string;
  pass_hash: string;
  created_utc: number;
  title: string | null;
  is_sysop: number;
}

export interface BoardRow {
  id: number;
  name: string;
  description: string;
}

export interface PostRow {
  id: number;
  board_id: number;
  user_id: number;
  subject: string;
  body: string;
  created_utc: number;
  author: string | null;
}

export interface ReplyRow {
  id: number;
  post_id: number;
  user_id: number;
  body: string;
  created_utc: number;
  author: string | null;
}

/** What one logged-in caller carries between screens. */
export interface Session {
  userId: number;
  handle: string;
  screen: ScreenId;
  connectedAt: number;
  /** Module context; fields owned by later modules. */
  boards: BoardContext;
}

export interface BoardContext {
  boardId: number | null;
  boardPage: number;
  postId: number | null;
  replyPage: number;
  draft: Draft | null;
}

export interface Draft {
  subject: string;
  bodyLines: string[];
  /** Which prompt the compose flow is currently on. */
  stage: 'subject' | 'body' | 'confirm';
}

export interface BoardSummary {
  id: number;
  name: string;
  description: string;
  postCount: number;
  lastPostUtc: number | null;
}

export interface PostHeader {
  id: number;
  subject: string;
  author: string;
  replyCount: number;
  createdUtc: number;
}

export interface Page<T> {
  items: T[];
  page: number;
  pageCount: number;
  atEnd: boolean;
}

export interface ThreadView {
  post: PostRow;
  replies: Page<ReplyRow>;
  boardName: string;
}

export type BoardError =
  | 'bad-subject'
  | 'bad-body'
  | 'no-board'
  | 'no-post'
  | 'save-failed';

export type Result<T> = { ok: true; value: T } | { ok: false; error: BoardError };

/** Event bus payloads. Consumers arrive in later modules. */
export interface Events {
  USER_JOINED: { userId: number; handle: string };
  USER_LEFT: { userId: number; handle: string };
  LOGIN: { userId: number; handle: string };
  LOGOFF: { userId: number; handle: string };
  POST_CREATED: { userId: number; boardId: number; postId: number };
  REPLY_CREATED: { userId: number; boardId: number; postId: number; replyId: number };
}
