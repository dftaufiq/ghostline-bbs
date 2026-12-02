# Tasks — party-line

Tasks cite requirements. Dependencies: terminal-session tasks 1–12 (sessions, screens, event bus, front-end) must exist first.

1. **PartyLine core** — `partyLine.ts` with join/leave/broadcast/presence, per-subscriber try/catch fan-out, SysOp virtual presence. [REQ-1.1, REQ-2.1, REQ-5.1] — DONE
2. **Announcements** — `announcements.ts` with ≥6 join/leave variant pools, deterministic `pickAnnouncement`, unit tests pinning determinism and coverage. [REQ-4.1] — DONE
3. **Slash parser (pure)** — `commands.ts` `parseSlash` union, case-insensitivity, plain-text passthrough. [REQ-3.1, REQ-3.2, REQ-3.3] — DONE
4. **Parser PBT** — fast-check: arbitrary strings never throw, valid union member always, unknown slash → `{kind:'unknown'}`. [REQ-5.1] — DONE
5. **/who** — presence list, count, sorted, SysOp row ("listening in"), accurate immediately after join/leave. [REQ-2.1] — DONE
6. **/me** — emote broadcast to all including author; empty action → author-only usage note, nothing broadcast. [REQ-3.1] — DONE
7. **/page + rate limiter** — SysOp-log append, `PAGE_SYSOP` event, 5-per-60s window on the session, dry in-world decline; fake-timer tests. [REQ-3.2, REQ-4.1]
7. **/page + rate limiter** — SysOp-log append, `PAGE_SYSOP` event, 5-per-60s window on the session, dry in-world decline; fake-timer tests. [REQ-3.2, REQ-4.1]
8. **Sanitize + truncate** — reuse boards sanitizer, 500-char cut with in-world ellipsis; PBT: no control chars, length bound. [REQ-5.1]
9. **ChatScreen** — banner, text lines → broadcast, `Q` to leave, slash execution, chat lines delivered to any screen of on-line sessions. [REQ-1.1, REQ-3.3]
10. **Leave paths** — `Q`, `BYE`, disconnect, grace-expiry, socket error all funnel to one `leave(reason)` with SysOp announcement. [REQ-1.1, REQ-5.1]
11. **Unknown-slash executor safety** — author-only reply listing valid commands; PBT on executor with mocked broadcast. [REQ-3.3, REQ-5.1]
12. **Integration test** — two live ws clients: join/join, chat delivery both ways, leave announcement, `/who`, `/me`, abrupt-socket-drop cleanup. [REQ-1.1, REQ-2.1, REQ-3.1, REQ-5.1]
