# Tasks — door-game

Tasks cite requirements. Dependencies: terminal-session tasks 1–12 (screens, router, resume) and the boards render utils (`fmtBbsDate`, sanitizer, 80-col wrapper).

1. **Schema + data layer** — `door_runs` + `user_best` tables, indices, `src/data/doorRuns.ts` prepared statements (insert run, update best transactionally, top runs, personal best). [REQ-4.1, REQ-5.1] — DONE
2. **World (pure)** — `world.ts`: 12-room map, artifact table with point values, exit gate (≥4 artifacts), mulberry32 PRNG, `buildWorld(seed)`; unit tests for determinism and seed-1993 shape. [REQ-2.2, REQ-3.1, REQ-4.1] — DONE
3. **Carrier schedule** — precomputed per-seed schedule + adjacency hints; unit tests: encounter ends the run, adjacent rooms hint deterministically. [REQ-3.1] — DONE
4. **Command parser (pure)** — `parseDoorCommand` union, case-insensitive, letter aliases. [REQ-2.1] — DONE
5. **Engine (pure)** — `initialState`, `step`, `finalize` with bonus arithmetic and artifact gate; total on arbitrary input. [REQ-2.1, REQ-2.2, REQ-4.1, REQ-7.1] — DONE
6. **Engine PBT** — fast-check: score monotonicity over arbitrary command folds; never-throw + state-invariant on `fc.string()`; finalize bonus bounds. [REQ-4.1, REQ-7.1] — DONE
7. **Parser PBT** — arbitrary strings never throw, valid union member always. [REQ-7.1] — DONE
8. **DoorScreen** — title card with ANSI/fallback, intro, room render loop (name, description, exits, contents, carrier hint), `INV`/`SCORE`/`HELP`, `Q` unrecorded quit, `moduleContext.doorRunId` for resume. [REQ-1.1, REQ-2.1, REQ-6.1] — DONE
9. **Run end + persistence** — escape/death end-cards from `public/ansi/`, `finalize`, transactional run insert + best update, `RUN_FINISHED` event, personal-best congratulation with old/new best. [REQ-4.1, REQ-6.1] — DONE
10. **Leaderboard** — `SCORES` from main menu and in-game, top 10, `ORDER BY score DESC, id ASC`, MM/DD/YY dates, 80 cols. [REQ-5.1] — DONE
11. **Leaderboard PBT** — arbitrary run sets: strict (score desc, id asc) ordering, no rows lost, derived entirely from storage. [REQ-5.1] — DONE
12. **Robustness wiring** — internal-error in-world recovery ("The crypt flickers…"), stale runId tolerance, never-throw through the screen handlers. [REQ-7.1] — DONE
13. **Integration test** — live ws client: `D`, scripted winning run, escape, score + `SCORES`; scripted worse run leaves best intact; server restart, leaderboard persists; mid-run disconnect resumes within grace window. [REQ-1.1, REQ-4.1, REQ-5.1, REQ-1.1 resume] — DONE
