# Tasks — message-boards

Tasks cite requirements. Dependencies: terminal-session tasks 1–9 (data layer, parser, screens, router) must exist first.

1. **Schema + seed** — `boards`, `posts`, `replies` tables with FKs and indices in migrations; idempotent seed of the three boards, SysOp-voice descriptions, and welcome posts by the seeded `The SysOp` user. [REQ-1.1, REQ-4.1]
2. **Data layer** — `src/data/boards.ts` with prepared statements (board CRUD, post/reply insert, post lists with reply counts, thread fetch) and `PRAGMA foreign_keys = ON`. [REQ-4.1]
3. **Pagination helper (pure)** — `paginate.ts` + unit tests. [REQ-2.1]
4. **Pagination PBT** — fast-check: bounds, clamping, no dup/drop across pages. [REQ-2.1] **[DONE — `tests/property/paginate.property.test.ts`; found and fixed a NaN-size poisoning bug in `paginate` (non-finite size collapsed every bound)]**
5. **Service layer** — `listBoards`, `listPosts`, `readThread`, `createPost`, `createReply` with validation and `Result` returns; event bus emissions. [REQ-1.1, REQ-2.1, REQ-3.1, REQ-4.1]
6. **Render utils** — `fmtBbsDate` (UTC → MM/DD/YY), ANSI-escape sanitizer, 80-column wrapper; unit tests incl. leap day and year boundary. [REQ-5.1, REQ-6.1]
7. **BoardList + BoardIndex screens** — board list with counts/last dates, paged post list with `[N]`/`[P]`/number/`Q`/`POST`, at-end in-world note, 80-col layout. [REQ-1.1, REQ-2.1, REQ-5.1]
8. **ThreadView screen** — post header/body, flat replies chronological, reply pagination, `R` to reply. [REQ-2.1, REQ-5.1]
9. **Compose screens** — subject/body prompts, length limits, `ABORT`, confirm, draft preserved on save failure, in-world confirmations. [REQ-3.1]
10. **Router wiring** — hotkey `M` + `BOARDS` command from the menu route into BoardList; unknown board input falls through to in-world errors. [REQ-1.1, REQ-6.1]
11. **Screen-input PBT** — arbitrary input through all five board screens never throws; escapes/controls sanitized on render. [REQ-6.1] **[DONE — `tests/property/boards-screens.property.test.ts` (8 properties: never-throw scenarios, in-world unknown-command errors, escape/80-column render sanitization, hostile save survives); ThreadView subject capped at 78 cols on render]**
12. **Integration test** — live server: open boards, read seeded post, post, reply, restart process, verify persistence. [REQ-2.1, REQ-3.1, REQ-4.1] **[DONE — `tests/integration/persistence.integration.test.ts`; real child process booted, SIGTERM'd, and rebooted on the same SQLite file; ws client factored into `tests/integration/client.ts` and shared with the resume test; also pins seed idempotency across restart]**
