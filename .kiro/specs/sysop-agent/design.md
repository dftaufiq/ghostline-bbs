# Design — sysop-agent

## Architecture

One `SysOpAgent` object owns a `setInterval` loop and a queue of drained bus events. Decisions are made by a pure rule engine (`src/sysop/rules.ts`): `(Triggers, WorldSnapshot) → SysOpAction[]`. Actions are executed by impure tools (`src/sysop/tools.ts`) that do I/O (post, log, notify, party-line say). The split keeps determinism testable: the rule engine and all text composition are pure; only the executor and the loop touch the clock and database.

```
event bus (session/boards/door/chat emit)
        │ drained each tick
   SysOpAgent (loop, timer, tick try/catch)
        │ pure
   rules.ts: Triggers → SysOpAction[]  (+ compose*.ts text, deterministic)
        │ impure
   tools.ts: postBulletin, greet, moderate, awardTitle, announce, say
        │
   data/ (posts as The SysOp, sysop_log, word list, pending notices)
```

### Loop mechanics
- Fast tick (default 10s, `SYSOP_TICK_MS`, min 1s): drain events (never block: the bus queue is drained in one pass), fetch a `WorldSnapshot` (recent users, today's posts, door runs, tournament window), run rules, execute actions.
- Nightly tick: computed by comparing last bulletin date to today's UTC date; fires at `SYSOP_BULLETIN_UTC_HOUR` (default 2) on the first fast tick after the hour passes. `SYSOP_BULLETIN_NOW=1` triggers immediately at boot (test/demo path).
- Timer errors: the tick body is fully try/caught; failures log "Something rattled in the walls…" and continue (REQ-1.1).
- Tests use `agent.tickNow()` (manual tick) plus fake timers — no waiting on real intervals.

## Components

### `src/sysop/rules.ts` (pure — PBT target)
- `Triggers` = drained events (`USER_JOINED`, `POST_CREATED`, `REPLY_CREATED`, `PAGE_SYSOP`, `RUN_FINISHED`, day-rollover flag).
- `decide(triggers, snapshot): SysOpAction[]` — deterministic mapping:
  - `USER_JOINED` → `Greet{userId, variantIndex}`.
  - `POST_CREATED`/`REPLY_CREATED` + word-list hit (matcher is pure, word-boundary, case-insensitive) → `Moderate{postId|replyId, word, authorId}`.
  - `RUN_FINISHED` → title evaluation (thresholds 1st escape, ≥300, ≥500, 3 escapes lifetime — computed from snapshot aggregates) → `AwardTitle{userId, title, citation}`; tournament-window tagging derived from `created_utc`.
  - `PAGE_SYSOP` → `RespondToPage{userId, message, variantIndex}`.
  - Day rollover → `PostBulletin{dateKey}`.
- Same (triggers, snapshot) → same actions, structurally. Fast-check property.

### `src/sysop/compose.ts` + `src/sysop/art.ts` (pure)
- Variant pools: ≥5 greetings, ≥4 page-responses, ≥3 quiet-day bulletins, join/leave handled by Module 3. Variant choice: `pool[(hash(handle) + minuteEpoch) % pool.length]`, same hashing approach as party-line announcements.
- `composeBulletin(snapshot, dateKey): string` — deterministic from the day's stored counts: ANSI header + summary paragraph + sign-off. Same data → identical text.
- `art.ts`: block-letter ASCII renderer, `renderHeader(text, date)` — 5×7 glyph table in code, ≤ 80 cols, small fixed palette. No figlet binary, no external files (REQ-4.1).
- All user-facing strings in the SysOp's register per sysop-voice; sign-off on greetings/bulletins; short lines for chat.

### `src/sysop/tools.ts` (impure executor)
- `greet(user, variant)`: send to session if connected; else enqueue pending notice; log `GREET`.
- `moderate(target, word, author)`: soft-delete the row, author notice (immediate or pending), log `MODERATE`.
- `postBulletin(text)`: insert as a post by the seeded SysOp user in General (reuses Module 2 `createPost` internals with the reserved author), log `BULLETIN`.
- `awardTitle(userId, title)`: `UPDATE users SET title=?`, notify, log `TITLE` with citation.
- `announce(text)` / `say(text)`: party-line broadcast via `PartyLine.sysopSay`; tournament open/close and champion lines.
- `respondToPage(user, message, variant)`: party-line or direct reply, log `PAGE_ANSWER`.
- Every tool appends its `sysop_log` row via the existing `appendLog` in the same execution (REQ-1.1, REQ-7.1); a failed log write is caught and swallowed, the action stands.

### `src/sysop/llm.ts` (optional mode)
- Reads `SYSOP_LLM_ENABLED`, `SYSOP_LLM_API`, `SYSOP_LLM_MODEL`, `SYSOP_LLM_KEYFILE` at boot. If not enabled, the module is a passthrough (`reword(text) → text`).
- If enabled: `reword(text, kind)` POSTs the deterministic text with a tone instruction to the configured endpoint, 5s timeout, single retry; any failure → original text (REQ-6.1). Applied only in `tools.ts` at delivery time, never in `rules.ts` — the LLM cannot decide, moderate, or add actions. Moderation notices and log lines are never reworded (they must stay exact); only greetings, bulletin prose, and page responses.
- No keys in code or logs; the keyfile path is read at boot, the key never printed.

## Data models

Reuses `users` (title column already defined in terminal-session), `sysop_log`, `posts`/`replies` (bulletins are posts in General by the seeded SysOp user; moderation soft-deletes via a new column), `door_runs` (tournament tag).

```sql
word_list(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  word TEXT NOT NULL UNIQUE
);
sysop_pending_notices(          -- next-login delivery queue
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  text TEXT NOT NULL,           -- in-world, pre-composed
  created_utc INTEGER NOT NULL,
  delivered_utc INTEGER         -- null until delivered
);
-- posts/replies gain: deleted_utc INTEGER (null = live; moderation sets it)
-- door_runs gain: tournament INTEGER NOT NULL DEFAULT 0
sysop_meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);  -- last_bulletin_date etc.
```

`sysop_log` kinds extended: `GREET`, `MODERATE`, `BULLETIN`, `TITLE`, `TOURNAMENT`, `PAGE_ANSWER`, plus the Module 1 lifecycle kinds. Rendered view: last 50, newest-last (REQ-7.1).

Seeding: word list (a short, tasteful list of slurs-substitutes and modern chat slang the SysOp has no patience for) ships in the migration/seed; boards' queries filter `deleted_utc IS NULL`.

## Error handling

- Tick body wrapped: any tool exception → in-world log line, loop continues (REQ-1.1).
- Pending-notice delivery on login happens in the session's post-auth hook; delivery failure keeps the notice queued.
- Bulletin post failure → logged in-world, retried on the next tick (once; then logged as failed — the board does not retry forever).
- LLM failures are invisible (REQ-6.1).

## Testing strategy

- **Unit**:
  - `decide`: each trigger → expected actions; clean post → no `Moderate` action; word-list matcher (case, boundaries, "class" not matching "ass" style false positives — pick the list so boundaries work).
  - `composeBulletin`: given a fixed snapshot, exact text; quiet-day variant; determinism across calls.
  - `art.ts` header: 80-col bound, all glyphs render, date embedded.
  - Title thresholds: 1st escape, 300, 500, 3-escapes; at most one per run; no re-award.
  - Tournament window: runs inside/outside window tagged correctly; champion ties → earliest run id.
  - Pending notices: queued when offline, delivered once at login, marked delivered.
- **Property-based** (fast-check):
  - Determinism: arbitrary (triggers, snapshot) pairs → `decide` returns the same actions on repeated calls; actions are structurally valid.
  - Word-list matcher: arbitrary bodies containing listed words (word-wrapped in arbitrary filler) always hit; bodies without listed words never hit (generator constructs both classes).
  - Bulletin composition: for arbitrary day data, output lines ≤ 80 columns, no control characters, contains sign-off.
- **Integration**: boot the server with `SYSOP_TICK_MS=1000`: register a user → greeting appears within ~2s and in the log; post a violation → post disappears, notice arrives, `MODERATE` in log; `SYSOP_BULLETIN_NOW=1` → bulletin post appears in General with ANSI header; door run → `RUN_FINISHED` → title awarded and logged; restart server, log and bulletin survive; run with no env vars set (offline) — full behavior.
