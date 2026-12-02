# Tech — GhostLine BBS

## Stack (fixed, do not drift)
- **Node.js 24 + TypeScript**, single process. No worker processes, no containers for the demo.
- **`ws`** for WebSocket: terminal transport and party line. No socket.io.
- **`node:sqlite`** (Node's built-in module) for storage: users, posts, game state, leaderboard, SysOp log. No ORM, no external database.
- **xterm.js** front-end served as static files from `public/`. No bundler, no React, no build step beyond `tsc`.
- **No external API keys required at runtime.** The SysOp is a deterministic rule-based engine by default. LLM mode is optional, enabled only via `SYSOP_LLM_*` env vars; the app must run fully and be judgeable without it.

## Conventions
- TypeScript strict mode; ESM modules (`"type": "module"`).
- One module per concern under `src/`; shared types in a central `types.ts`, no `any` in public APIs.
- The command parser and the door-game scoring engine are pure functions where possible — they are the targets of property-based tests (fast-check).
- Database access goes through a thin data layer; no SQL strings scattered in handlers. Use prepared statements.
- Time handling: store UTC, render BBS-style (MM/DD/YY) at the edge.
- Errors in user-facing paths become in-world messages ("The line hisses..."), never stack traces. The parser must never throw on arbitrary input.
- SysOp determinism: same inputs, same outputs, so tests can pin behavior.

## Process model
- One event loop: HTTP server (static files + downloads), WebSocket server (terminal sessions, party line), scheduled SysOp loop (in-process timer), door-game tick.
- Reconnect logic keys sessions by handle with a grace window, so a dropped browser tab resumes state.

## Testing
- `node --test` runner, TypeScript via a compile step.
- Property-based tests with **fast-check**: parser robustness (arbitrary input never throws, unknown commands produce in-world errors) and scoring invariants (score monotonic within a run, leaderboard ordering stable).
- Unit tests for boards, session resume, SysOp rules.
