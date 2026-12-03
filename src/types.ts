// Shared types for GhostLine BBS. No `any` in public APIs (tech.md).

export type ScreenId =
  | 'menu'
  | 'login-info'
  | 'caller-log'
  | 'board-list'
  | 'board-index'
  | 'thread-view'
  | 'compose-post'
  | 'compose-reply'
  | 'chat'
  | 'door'
  | 'files'
  | 'file-ceremony';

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
  /** Module context: state owned by the feature modules. */
  moduleContext: ModuleContext;
}

/**
 * Everything the feature modules hang off a session: the board the caller
 * is reading, party-line presence, and any in-progress door run.
 * Fields are set by their owning modules; the session module only
 * carries the type (terminal-session task 10).
 */
export interface ModuleContext {
  /** Current board (message boards module). */
  boardId: number | null;
  boardPage: number;
  postId: number | null;
  replyPage: number;
  draft: Draft | null;
  /** Party-line presence (chat module). */
  partyLine: boolean;
  /** In-progress door run, if any (door module). */
  doorRunId: string | null;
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
  RESUME: { userId: number; handle: string };
  CHAT_JOINED: { handle: string };
  CHAT_LEFT: { handle: string; reason: string };
  PAGE_SYSOP: { handle: string; message: string };
  RUN_FINISHED: {
    userId: number;
    handle: string;
    score: number;
    turns: number;
    outcome: 'ESCAPED' | 'DIED';
    runId: number;
  };
}

/**
 * Lifecycle hook for modules that need to clean up when a retained
 * session finally expires (party line removes the caller from the
 * channel, the door game closes the run). Interface only for now —
 * the party line arrives in its own spec (terminal-session task 11).
 */
export interface SessionLifecycle {
  onSessionEnd(session: Session): void;
}
