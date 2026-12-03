# Tasks — sysop-agent

Tasks cite requirements. Dependencies: terminal-session (event bus, sessions, sysop_log, users.title), message-boards (posts/replies, seeded SysOp user), party-line (sysopSay), door-game (door_runs, RUN_FINISHED event).

1. **Schema + word list seed** — `word_list`, `sysop_pending_notices`, `sysop_meta`, `deleted_utc` on posts/replies, `tournament` flag on `door_runs`; seeded word list in migration; board queries filter soft-deleted. [REQ-3.1, REQ-5.1] — DONE
2. **Word-list matcher (pure)** — case-insensitive, word-boundary matching against SQLite-loaded list; unit tests for boundaries and case. [REQ-3.1] — DONE
3. **Rule engine (pure)** — `decide(triggers, snapshot)` covering greet, moderate, page-response, titles, tournament tag, bulletin trigger. [REQ-1.1, REQ-2.1, REQ-3.1, REQ-5.1] — DONE
4. **Text composition (pure)** — `compose.ts` variant pools (≥5 greetings, ≥4 page responses, ≥3 quiet-day bulletins), deterministic variant choice, `composeBulletin` from day data; `compose` determinism unit tests. [REQ-2.1, REQ-4.1, REQ-6.1] — DONE
5. **ANSI header generator (pure)** — `art.ts` block-letter renderer, ≤80 cols, MM/DD/YY date embed; unit tests on bounds and glyphs. [REQ-4.1] — DONE
6. **Tools (impure)** — greet, moderate, postBulletin (as seeded SysOp user in General), awardTitle, announce/say, respondToPage; each appends its `sysop_log` row in the same execution, log-write failures swallowed. [REQ-1.1, REQ-2.1, REQ-3.1, REQ-5.1, REQ-7.1, REQ-8.1] — DONE
7. **Agent loop** — `SysOpAgent` with `setInterval` fast tick (`SYSOP_TICK_MS`, min 1s), event-bus drain, snapshot fetch, decide → execute; nightly trigger at `SYSOP_BULLETIN_UTC_HOUR` + `SYSOP_BULLETIN_NOW=1`; full tick try/catch with in-world recovery line; `tickNow()` for tests. [REQ-1.1, REQ-4.1] — DONE
8. **Pending notices** — queue on undeliverable greet/moderate/award notices, deliver on next-login post-auth hook, mark delivered exactly once. [REQ-2.1, REQ-3.1] — DONE
9. **Titles + tournaments** — threshold rules (1st escape, 300, 500, 3 escapes), at most one per run, no re-award; weekly window, run tagging, champion resolution (score desc, earliest id), party-line announcements, crowning addendum. [REQ-5.1] — DONE
10. **SysOp log view** — hotkey `G` / `LOG` screen (`L` is Login Info; decision recorded in requirements REQ-7.1): last 50 entries newest-last, 80 cols, in-world phrasing; all reads from SQLite. [REQ-7.1] — DONE
11. **LLM mode (optional)** — `llm.ts` passthrough when unset; `SYSOP_LLM_*` rewording of greetings/bulletin prose/page responses only, 5s timeout, retry-free fallback to deterministic text; log lines and moderation notices never reworded. [REQ-6.1] — DONE
12. **Determinism PBT** — fast-check: `decide` pure-repeat equality on arbitrary (triggers, snapshot); matcher hit/no-hit generators; bulletin 80-col/no-control-char properties. [REQ-3.1, REQ-6.1] — DONE
13. **Integration test** — boot with `SYSOP_TICK_MS=1000`: register → greeting ≤ 2s + log entry; violation post → removed + notice + `MODERATE` logged; `SYSOP_BULLETIN_NOW=1` → bulletin in General with ANSI header; door run → title awarded; restart → log and bulletin survive; full run with no env vars (offline). [REQ-1.1, REQ-2.1, REQ-3.1, REQ-4.1, REQ-5.1, REQ-6.1, REQ-7.1] — DONE
