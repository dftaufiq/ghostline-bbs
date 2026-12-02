# Design — message-boards

## Architecture

Boards hang off the session module's router: hotkey `M` or the `BOARDS` line command switches the session's screen to the board area. All board logic is UI-free: `src/boards/service.ts` exposes pure-ish functions over the data layer, and `src/boards/screens.ts` renders them as `Screen` objects (the interface defined in terminal-session).

```
session/router ──M──▶ boards/screens (BoardList, BoardIndex, ThreadView, ComposePost, ComposeReply)
                          │ render/onKey/onLine
                     boards/service  (pagination, view assembly, validation)
                          │
                     data/ (SQLite: boards, posts, replies) + event bus emit
```

## Components

### `src/boards/service.ts`
- `listBoards(): BoardSummary[]` — id, name, description, postCount, lastPostUtc.
- `listPosts(boardId, page): Page<PostHeader>` — 10 per page, newest threads first, with reply counts. `Page<T> = { items, page, pageCount }`.
- `readThread(postId, replyPage): ThreadView` — post + paginated flat replies.
- `createPost(userId, boardId, subject, body): Result<PostId, BoardError>`.
- `createReply(userId, postId, body): Result<ReplyId, BoardError>`.
- Validation lives here, not in screens: subject 1–60 chars, body ≤ 40 lines × 80 chars (soft-wrap longer lines at save, hard-limit length). `Result` is a discriminated union; user-facing text is mapped to in-world phrasing in the screens.

### `src/boards/screens.ts`
- Five `Screen` implementations, all returning strings for the terminal; no direct socket access.
- `BoardList` (pick board by number, `Q` back), `BoardIndex` (paged list, `[N]`/`[P]`, number to read, `POST` to compose), `ThreadView` (paged replies, `R` to reply, `Q` back), `ComposePost` / `ComposeReply` (subject/body prompts, `ABORT`, confirm). Each prompt loop reuses the parser; input is read line-by-line.
- Compose screens keep the draft in screen state so a failed save doesn't lose it (REQ-3.1).

### Pagination helper — `src/boards/paginate.ts`
- Pure `paginate<T>(items, page, size)`; pageCount = ceil(total/size), page clamped to [1, pageCount]; page > max returns last page plus an `atEnd` flag the screen renders as the in-world note. Unit- and property-tested (bounds never violated for arbitrary page/total).

## Rendering rules
- Dates: stored epoch ms UTC → `fmtBbsDate(ts)` (shared util, also used by Module 1's SysOp log): `MM/DD/YY` zero-padded, from UTC (BBSes showed board-local time; we render UTC consistently and label nothing, keeping the mystery).
- Sanitizer on render: strip ANSI escapes (`/\x1b\[[0-9;?]*[ -\/]*[@-~]/`), strip other C0 controls, hard-wrap at 80 columns preserving words. Applied in screens, never at storage.
- Headers/footers drawn from `public/ansi/` with plain-text fallback.

## Data models

```sql
boards(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL
);
posts(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  board_id INTEGER NOT NULL REFERENCES boards(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  subject TEXT NOT NULL,          -- ≤ 60 chars enforced in service
  body TEXT NOT NULL,
  created_utc INTEGER NOT NULL     -- epoch ms
);
replies(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id INTEGER NOT NULL REFERENCES posts(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  body TEXT NOT NULL,
  created_utc INTEGER NOT NULL
);
CREATE INDEX idx_posts_board ON posts(board_id, id);
CREATE INDEX idx_replies_post ON replies(post_id, id);
```

Foreign keys ON (`PRAGMA foreign_keys = ON` at connection open).

**Seeding** (`src/data/seed.ts`, idempotent — checks board count first): three boards with SysOp-voice descriptions, plus one welcome post per board authored by a seeded SysOp "user" (id reserved, handle `The SysOp`, flagged in users table via `is_sysop INTEGER DEFAULT 0` so Module 5 can post as him). The seeded SysOp user is created with a random unguessable password hash (unusable login) — his words come from the agent, not a login.

Event bus emissions: `POST_CREATED {userId, boardId, postId}`, `REPLY_CREATED {userId, boardId, postId, replyId}` — consumed later by moderation and the nightly bulletin.

## Error handling

- All service results are `Result` values; screens map failures to in-world messages. No exception crosses into the router.
- Draft preservation on save failure (retry allowed).
- Corrupt/missing rows (e.g. reply whose user was deleted — not possible yet, but defensively) render as author "(former caller)".

## Testing strategy

- **Unit**: service CRUD against a temp-database instance (node:sqlite in-memory or `:memory:`), pagination bounds, seed idempotency (run seed twice → still 3 boards, 3 welcome posts), date formatting (leap day, year boundary, zero-padding).
- **Property-based** (fast-check):
  - `paginate`: arbitrary (total ≥ 0, page, size > 0) → pageCount correct, clamped page within bounds, items never duplicated or dropped across consecutive pages.
  - Render sanitizer: arbitrary bodies (with escapes, control chars, long lines) produce output with no ANSI escape sequences and no line > 80 columns.
  - Board command handling: arbitrary input through the BoardIndex/ThreadView screen handlers never throws, unknown input yields in-world error.
- **Integration**: through the live terminal (Module 1's ws test client): open boards, read a seeded post, post, reply, restart the server process, verify the post is still there (REQ-4.1).
