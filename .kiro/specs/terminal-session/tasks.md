# Tasks — terminal-session

Each task cites the requirements it implements. Tasks are ordered so the spine (transport, auth, parser) lands before resume and front-end polish.

1. **Scaffold** — package.json (type:module, Node 24, ws + typescript + fast-check as dev deps), tsconfig strict, `src/server.ts` booting http + ws, static serving of `public/`. [REQ-5.1 partially; enables all]
2. **Data layer: users + sysop_log** — `src/data/` with migrations, prepared statements, `scrypt` hash/verify in `src/data/users.ts`, `appendLog` in `src/data/sysopLog.ts`. [REQ-2.1, REQ-6.1]
3. **Wire protocol + connection object** — JSON envelope codec, frame validation, `conn.write`, malformed-frame in-world nudge. [REQ-5.1, REQ-3.1 (never-throw at frame level)]
4. **Parser (pure)** — `parser.ts` with `parseLine`, `isHotkey`, `ParseResult` union, control-char normalization; no I/O. [REQ-3.1, REQ-3.2]
5. **Property tests for the parser** — fast-check: arbitrary strings/bytes never throw, valid result always, unknown commands classified as `{kind:'unknown'}`. [REQ-3.1, REQ-3.2] **[DONE — `tests/property/parser.property.test.ts`; also covers the frame decoder per design]**
6. **Login screen + auth flow** — ANSI banner render (with fallback), handle/password prompts, `NEW` path, 3-strike disconnect, no user enumeration. [REQ-1.1, REQ-1.2]
7. **Registration flow** — handle validation (2–15, `[A-Za-z0-9_-]`), password confirm, hash + insert, `USER_JOINED` event, SysOp greeting in his voice. [REQ-2.1]
8. **Screen state machine + main menu** — `Screen` interface, main menu with hotkeys M/C/D/F/H/B, `HELP` per screen, `BYE` logoff sequence. [REQ-3.1, REQ-3.2]
9. **Router** — dispatch table mapping ParseResult + session to actions, global try/catch → "The line hisses…", event emission (LOGIN/REGISTER/LOGOFF) to SysOp log. [REQ-3.1, REQ-3.2, REQ-6.1]
10. **Session registry + grace window** — disconnect retention (60s, `GRACE_MS`), sweep timer, `USER_LEFT` on expiry, session `moduleContext` type in `types.ts`. [REQ-4.1] **[DONE — `src/session/registry.ts`, `ModuleContext`/`SessionLifecycle` in `types.ts`, registry unit tests with injected clock]**
11. **Resume flow** — reconnect + re-auth, old-socket close, screen re-render, party-line cleanup hook on expiry (interface only). [REQ-4.1, REQ-6.1] **[DONE — `{mode:'auth'}` re-auth frame, takeover `terminate()`, resume greeting + re-render, `SessionLifecycle` hook; connection-level resume tests]**
12. **Front-end** — vendored xterm.js, `term.js` client: local echo, key/line envelope, reconnect backoff, in-terminal re-auth prompt. [REQ-5.1]
13. **Integration test** — live server + ws test client: connect → register → hotkey → unknown command → disconnect → reconnect → resumed screen. [REQ-1.2, REQ-2.1, REQ-3.1, REQ-4.1, REQ-5.1] **[DONE — `tests/integration/resume.integration.test.ts`; also covers grace expiry, fresh re-login, and SysOp log entries]**
14. **Router robustness PBT** — property: arbitrary (screen, input) pairs through the router with mocked handlers never throw; internal handler throw renders in-world error. [REQ-3.1] **[DONE — `tests/property/router.property.test.ts`; router screen table made injectable (`ScreenMap`)]]
