# Design — party-line

## Architecture

One in-process channel object, `PartyLine`, held by the server. Sessions subscribe to it while on the line; the channel pushes output through each subscriber's session (which owns its socket). The SysOp is a virtual subscriber: never typed, always in `/who`, and the announcement writer.

```
session/screen Chat ──line input──▶ chat/commands.ts (slash cmds)
        │ ordinary text                     │ /page → sysopLog + event bus
        ▼                                   ▼
   PartyLine.broadcast(handle, text)   sysop/ (Module 5, later)
        │ fan-out
        ▼
  every on-line session.screen.chatOutput(text)  ← also SysOp announcements
```

## Components

### `src/chat/partyLine.ts`
- `class PartyLine`: `join(session)`, `leave(session, reason)`, `broadcast(fromHandle, text)`, `presence(): Handle[]`, `sysopSay(text)`.
- Presence is a `Map<lowerHandle, SessionRef>`; ordered list derived (sorted). The SysOp is rendered in `/who` as a constant extra row, not stored presence.
- `broadcast` iterates subscribers and calls `session.push(text)`; each push is individually try/caught — a failing socket loses that one message only (REQ-1.1).
- Announcement pool: `src/chat/announcements.ts`, pure function `pickAnnouncement(kind, handle, minuteEpoch): string` from arrays of ≥6 join and ≥6 leave variants, indexed by `(hash(handle) + minute) % pool.length`. Deterministic, pin-able in tests, rare repeats.

### `src/chat/commands.ts` (pure core, PBT target)
- `parseSlash(line): SlashCommand` — union: `{kind:'who'} | {kind:'me', action} | {kind:'page', message} | {kind:'unknown', raw} | {kind:'plain'}`. Pure; total; never throws (PBT with `fc.string()`).
- Impure executor maps the union to actions: `who` renders presence; `me` broadcasts emote; `page` goes through a per-session rate limiter (5 per 60s, in-memory sliding window on the session, REQ-3.2), then SysOp-log append + `PAGE_SYSOP` event; `unknown` replies to author only.

### `src/chat/chatScreen.ts`
- The `ChatScreen` implements the session `Screen` interface: banner on entry, all non-slash lines broadcast, `Q` leaves the line (back to main menu), `/`-commands to the executor.
- Chat output interleaves with any screen: while a session is on the line, `session.push(text)` writes to the terminal even if the caller is reading a board (classic BBS chat "always on"). For this build: the line is only fully usable while in the Chat screen, but SysOp announcements and chat lines are delivered to any screen of an on-line session, printed above a fresh re-prompt line. (Kept simple: on-line callers receive lines wherever they are; no input splitting.)

### Fan-out ordering
- All broadcasts happen on the event loop; delivery order per sender is FIFO. No queue needed at this scale (tens of callers). A message is composed as `<handle> text` server-side so every receiver, including the author, sees the identical line.

## Data models

No persistent tables of its own beyond reuse of `sysop_log` (pages and SysOp announcements) and the event bus. Presence is ephemeral in-memory only.

- `sysop_log` rows: `kind='PAGE'` (detail: handle + message), `kind='CHAT_JOIN'`/`'CHAT_LEAVE'` (announced lines), via the existing `appendLog`.
- Events: `CHAT_JOINED {handle}`, `CHAT_LEFT {handle, reason}`, `PAGE_SYSOP {handle, message}` — consumed by Module 5.

If a chat-history log is wanted for the nightly bulletin, add later as a non-goal-free extension: `chat_log(ts_utc, handle, text)`. Deferred; not in this spec.

## Truncation and sanitization
- Displayed message: sanitize (reuse the boards render sanitizer: strip ANSI/C0) then truncate at 500 chars with "… (the line fades)". Length check before broadcast, per REQ-5.1.

## Error handling
- Executor wraps all actions; any internal failure → in-world line to the author, broadcast unaffected.
- `/page` rate limiter state lives on the session object, dies with the session, no DB.
- Socket 'error'/'close' on an on-line session → `leave(reason: 'lost carrier')` + announcement (REQ-5.1); grace-window expiry path (Module 1) calls the same `leave`.

## Testing strategy

- **Unit**:
  - `parseSlash` variants: exact commands, case-insensitive (`/WHO`), leading spaces, empty action, `/` alone, plain text.
  - `pickAnnouncement` determinism: same inputs → same string; across a pool of handles/minutes, coverage of all variants.
  - Rate limiter: 6th page in window is declined; window passes → allowed (fake timers).
  - PartyLine with mock sessions: join/leave announcements reach all subscribers; a failing mock subscriber doesn't break others' delivery.
- **Property-based** (fast-check):
  - `parseSlash` never throws on arbitrary strings, always returns a valid union member; unknown slash commands are always `{kind:'unknown'}`.
  - Executor with mocked broadcast: arbitrary (command, state) pairs never throw.
  - Sanitize+truncate: output length ≤ 502, no control chars.
- **Integration**: two ws test clients: both join, one types, both see the line; one leaves, other sees the SysOp notice; `/who` shows both + SysOp; restart-safe (presence empty after server restart, no stale sessions broadcast).
