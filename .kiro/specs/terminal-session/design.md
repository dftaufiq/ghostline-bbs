# Design — terminal-session

## Architecture

Single Node.js 24 process. `src/server.ts` boots an `http` server (static files from `public/`, later downloads) and attaches a `ws` WebSocketServer on the same port. One event loop serves terminal sessions, and later the party line, SysOp loop, and door ticks.

```
browser (xterm.js + term.js)
        │ WebSocket
┌───────┴────────────────────────────────┐
│ server.ts  ── http + ws bootstrap      │
│ session/                               │
│   connection.ts   socket → session mgmt│
│   auth.ts        login/register flows │
│   screen.ts      screen state machine │
│   parser.ts      hotkeys + line cmds   │
│   resume.ts      grace window, resume  │
│ data/             SQLite users, events │
│ sysop/            event bus consumer   │
└────────────────────────────────────────┘
```

The session module owns a small in-process event bus (`emit('userJoined', …)` etc.) so the SysOp agent (Module 5) and party line (Module 3) can react without coupling. This spec defines the bus interface; consumers arrive later.

## Components

### `src/session/connection.ts`
- Maps WebSocket → a `Connection` object (pre-auth). Owns a write queue: all server→client output goes through `conn.write(text)`, which serializes to a single string per flush. Never writes raw user input back unsanitized (echo of typed input is done client-side by xterm; the server only echoes for line mode when the front-end is in raw single-key mode).
- Input handling is byte-oriented: the server receives UTF-8 text frames from the front-end, which is responsible for key encoding (Enter → `\n`, single hotkeys sent as one-char frames flagged by the client as "no Enter"). The server treats a frame ending in `\n` as a line; a single-char frame without `\n` as a hotkey candidate, only honored on the main menu.

### `src/session/auth.ts`
- Drives the pre-auth screen state machine: `PROMPT_HANDLE → PROMPT_PASSWORD → (AUTH_OK | REGISTER_* | FAIL)`.
- Passwords hashed with `crypto.scrypt` (Node built-in), salt per user, constant-time compare. No plaintext ever stored or logged.
- Identical response for unknown-handle and wrong-password; attempt counter per connection; disconnect after 3.

### `src/session/screen.ts`
- `Screen` type: `{ id, render(ctx): string, onLine(input): Screen | Command }`. The login flow, main menu, help, and (later) per-module screens implement this. The parser dispatches to the current screen; unknown screen commands bubble the in-world error.
- The main menu also implements `onKey(char)` for hotkeys. `M`→boards, `C`→chat, `D`→door, `F`→files, `H`→help, `B`→bye.

### `src/session/parser.ts` (pure function — PBT target)
- `parseLine(input: string, screenId: ScreenId): ParseResult` where `ParseResult` is a discriminated union (`{kind:'command', name, args} | {kind:'unknown', raw} | {kind:'empty'}`). No I/O, no throws: the function normalizes input (trim, strip control chars except the ones it needs) and always returns a value. Property tests feed `fc.string()` / arbitrary bytes and assert a result is returned and never a throw.
- Hotkey decision: `isHotkey(char, screenId): boolean`, also pure.
- The router (impure) lives in `session/router.ts`: maps `ParseResult` + session state to actions; wraps every dispatch in try/catch that converts any internal error to "The line hisses. Something broke on my end. I'll look into it."

### `src/session/resume.ts`
- `SessionRegistry` keyed by lowercased handle: `{ session, lastSeen, expiresAt }`. On disconnect, `expiresAt = now + 60_000` (configurable via `GRACE_MS` env, min 5s for tests). A timer sweeps expired sessions and emits `USER_LEFT` for party-line cleanup.
- Reconnect with same handle → password re-check → session re-attached to new socket, screen re-rendered; old socket force-closed if alive.
- `Session` object itself: `{ userId, handle, screen, moduleContext: { boardId?, partyLine: boolean, doorRunId? } }` — `moduleContext` fields are set by later modules; the type is defined now in `types.ts`.

### Front-end (`public/term.js`)
- xterm.js loaded as static ESM from `public/` (vendored copy, no CDN — offline judging). Connects `ws://host/term`. Local echo for line input; sends hotkey frames as `{mode:'key', key:'M'}` vs `{mode:'line', text:'...'}` (small JSON envelope) so the server distinguishes cleanly.
- Reconnect: exponential backoff 1s→8s; on reconnect shows in-terminal re-auth prompt, sends credentials, expects the resumed screen re-render (server sends `{mode:'render'}` payload).

### Wire protocol
JSON envelopes, one per frame:
- client→server: `{mode:'line', text}`, `{mode:'key', key}`, `{mode:'auth', handle, password}` (reconnect path)
- server→client: `{mode:'out', text}` (terminal output, includes ANSI), `{mode:'close', reason}`
Malformed frames (not JSON, wrong shape) are dropped with an in-world nudge, never crash the socket handler. This is also under the PBT "arbitrary input" property, applied at the frame level.

## Data models

`data/ghostline.db` (created on first run by the data layer):

```sql
users(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  handle TEXT NOT NULL UNIQUE COLLATE NOCASE,
  pass_hash TEXT NOT NULL,   -- scrypt: salt$hash, base64
  created_utc INTEGER NOT NULL,  -- epoch ms
  title TEXT                -- awarded by SysOp later, nullable
);
sysop_log(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts_utc INTEGER NOT NULL,
  kind TEXT NOT NULL,       -- 'CONNECT','LOGIN','REGISTER','RESUME','LOGOFF',...
  detail TEXT NOT NULL       -- in-world phrasing, rendered with BBS ts
);
```

Migrations: `src/data/migrate.ts` runs versioned schema statements on boot via prepared statements; version tracked in `PRAGMA user_version`.

`src/data/users.ts` — prepared statements: `createUser`, `findByHandle`, `verifyPassword(handle, pw)`. `src/data/sysopLog.ts` — `appendLog(kind, detail)`; write failures are caught and swallowed with a console-level note (REQ-6.1).

## Error handling

- Every user-facing failure renders in-world (sysop-voice): login mismatch, unknown command, malformed frame, internal dispatch error.
- The parser cannot throw by construction (pure + total). The router catches everything else.
- Socket errors (`ws` 'error' event) close the connection gracefully and run the disconnect path (grace window).
- Missing ANSI banner file → plain-text fallback (REQ-1.1).

## Testing strategy

- **Unit** (`node --test` + `tsc`): auth flow (register, dup handle, wrong password, 3-strike disconnect, hash/verify round-trip), screen transitions, grace-window expiry with fake timers, session registry resume.
- **Property-based** (fast-check):
  - `parseLine` / `isHotkey` never throw on `fc.string()` (including control characters, unicode, megabyte-length inputs) and always return a valid `ParseResult`.
  - Frame decoder: arbitrary JSON-ish payloads never throw; only well-formed envelopes act.
  - Router: for arbitrary (screen, ParseResult) pairs, dispatch never throws (mocked handlers).
- **Integration**: spin up the real server on an ephemeral port, drive a WebSocket with a small test client: connect → register → menu hotkey → line command → kill socket → reconnect → assert resumed screen. This test doubles as the judge-path smoke test.
