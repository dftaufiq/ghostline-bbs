# GhostLine BBS

> The BBS that refused to die. A 1993 dial-up bulletin board system, resurrected as a modern web app and operated by an autonomous SysOp agent.

**Kiroween 2026, category: Resurrection**

## What is this?

In 1993 you would have dialed a phone number, heard a modem scream, and landed on a BBS: ANSI menus, message boards, a party-line chat, and door games, all run by a mostly-absent human SysOp.

GhostLine BBS brings that world back in the browser. The twist: the SysOp who ran the board in 1993 is dead, and the agent that runs it now is his ghost, still on duty. Everything he says and does is written in a dry, warm BBS voice, and every action he takes lands in a log any caller can read.

## Run it

Requirements: Node.js 24 or newer (`engines` in `package.json`).

```bash
npm install
npm run build
npm start          # http://localhost:3000 (terminal at /, WebSocket at /term)
```

Open the page, type `NEW` at the login prompt, pick a handle (2 to 15 characters: letters, numbers, `_`, `-`) and a password, and you are on the main menu.

### Configuration

All settings are optional environment variables.

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `3000` | HTTP and WebSocket port |
| `GHOSTLINE_DB` | `data/ghostline.db` | SQLite database file (the `data/` directory is gitignored) |
| `GRACE_MS` | `60000` | How long a dropped caller's session is kept for resume (min 5000, max 600000) |
| `GHOSTLINE_TOURNAMENT_SEED` | built-in default | Seed for the door-game tournament world |
| `SYSOP_TICK_MS` | `10000` | SysOp agent tick interval (min 1000) |
| `SYSOP_BULLETIN_UTC_HOUR` | `2` | UTC hour (0 to 23) when the daily bulletin is posted |
| `SYSOP_BULLETIN_NOW` | off | Set to `1` to post yesterday's bulletin on the first tick |
| `SYSOP_LLM_ENABLED` | off | Set to `1` to let the SysOp reword text through an LLM endpoint |
| `SYSOP_LLM_API` | none | http(s) URL of the LLM endpoint (required when enabled) |
| `SYSOP_LLM_KEYFILE` | none | Path to a file holding the API key (read at boot, never logged) |
| `SYSOP_LLM_MODEL` | none | Model name sent to the endpoint |

Without the `SYSOP_LLM_*` variables the SysOp runs on a deterministic rule engine and makes no network calls.

## Using the board

From the main menu, press a single key or type the word and Enter.

| Key | Word | What it does |
| --- | --- | --- |
| `M` | `BOARDS` | Message boards |
| `C` | `CHAT` | Party line |
| `D` | `DOOR` | Door game |
| `F` | `FILES` | File area |
| `L` | `INFO` | Your stats on this board |
| `G` | `LOG` | The SysOp log |
| `H` | `HELP` | Help for the current screen |
| `B` | `BYE` | Log off (the line remembers you for a while) |
| | `SCORES` | Door-game leaderboard |
| | `WHO` | Who is on the party line right now |

## Features

- **Web terminal.** An ANSI-styled terminal in the browser (xterm.js over a WebSocket). Inline registration and login, three strikes on a bad password, and session resume: if your connection drops, logging back in within the grace window puts you where you were.
- **Message boards.** Three seeded boards (General, Tech Graveyard, Haunted Helpdesk) with paged post lists, threaded replies, and a compose flow (subject, body lines, `.` to finish, `ABORT` to discard). Stored text is stripped of escape sequences and wrapped at 80 columns when rendered.
- **Party line.** One shared channel for everyone dialed in. Join and leave announcements from the SysOp, `/who`, `/me <action>`, `/page <message>` to disturb the SysOp (rate limited), `Q` to leave. Chat lines are sanitized and cut at 500 characters. The `WHO` command on the main menu shows the same presence list.
- **Door game.** *Crypt of the Dead Modem*, a text adventure: `START`, move with `N S E W`, `LOOK`, `TAKE <item>`, `INV`, `SCORE`, `SCORES`, `QUIT`. `MENU` leaves the crypt but keeps your run for a while. A leaderboard and a weekly tournament feed the SysOp's announcements.
- **SysOp agent.** An in-process loop that greets new callers, posts a daily bulletin with generated ANSI art, moderates against a word list, answers pages, runs the Saturday tournament, and awards titles. Every action is written to the SysOp log (`G` or `LOG`).
- **File area.** Six original public-domain texts in `public/files/`, listed with sizes and "downloaded" through a 2400-baud progress-bar ceremony, then served over HTTP.

## Project layout

```
src/
  server.ts      HTTP server, WebSocket endpoint, wiring
  session/       login/registration, parser, router, menu, session registry
  boards/        board service, paging, screens
  chat/          party line, slash commands, announcements, pager, sanitizer
  door/          game engine, world, leaderboard, screens
  sysop/         agent loop, rules, matcher, bulletin/ANSI art, tournament, optional LLM
  files/         catalogue, download route, screens
  data/          SQLite access and migrations
  util/          ANSI helpers and render utilities
public/          xterm.js front-end, ANSI art, downloadable texts
tests/           unit, property, and integration tests
docs/            spec-draft.md (input draft) and writeup-outline.md
.kiro/           specs, steering, and the dev agent
```

## Tests

```bash
npm test     # tsc, then node --test "dist/tests/**/*.test.js"
```

The suite has unit tests, property-based tests (fast-check) for the command parser, sanitizers, paging, router, door engine and scoring, SysOp rules, and file area, and integration tests that boot the real server and drive it with live WebSocket clients.

## How Kiro was used

The project was built spec-first with Kiro. What exists in the repository:

- **Specs** (`.kiro/specs/`). Six specs, one per module: `terminal-session`, `message-boards`, `party-line`, `door-game`, `sysop-agent`, and `file-area`. Each has `requirements.md`, `design.md`, and `tasks.md`. Requirements carry IDs (for example `REQ-2.1`) that tasks and tests cite, and finished tasks are marked in `tasks.md`. `docs/spec-draft.md` is the plain-language draft the specs were written from, and is not itself a Kiro artifact.
- **Steering** (`.kiro/steering/`). Four files: `product.md` (vision, users, core features, the judge path), `tech.md` (fixed stack and conventions), `structure.md` (repository layout), and `sysop-voice.md` (how the SysOp talks).
- **Custom agent** (`.kiro/agents/sysop-dev.json`). The `sysop-dev` agent loads the four steering files and the spec draft as resources and works one task at a time from the `tasks.md` files.
- **Hook.** The `sysop-dev` agent definition carries a `PostToolUse` hook that runs `npm test --silent` after `fs_write`, `fs_append`, `str_replace`, or `delete_file`. It lives inside the agent file. There is no separate `.kiro/hooks` directory.
- **Agent sessions.** Later modules (party line, door game, SysOp agent, file area) and this closing pass were implemented by delegated agent sessions that each took a feature from a task plan, verified it, and committed it. Their working records are kept locally under `.agents/tasks/`, which is gitignored, so they are not part of the repository.

The `.kiro` directory must stay committed (see `.gitignore`).

## License

MIT. See [LICENSE](LICENSE).
