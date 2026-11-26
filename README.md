# GhostLine BBS

> The BBS that refused to die. A 1993 dial-up bulletin board system, resurrected as a modern web app — and operated by an autonomous SysOp agent.

**Kiroween 2026 — Category: Resurrection**

*Status: pre-build draft (Nov 26, 2026). This README will be completed during the build with run instructions, architecture notes, and judge test steps.*

## What is this?

In 1993 you would have dialed a phone number, heard a modem scream, and landed on a BBS: ANSI menus, message boards, a party-line chat, and door games — all run by a mostly-absent human SysOp.

GhostLine BBS brings that world back on the modern web:

- **Web terminal** — an ANSI-styled terminal in your browser (xterm.js + WebSocket). No modem required; the scream is optional.
- **Message boards** — threaded boards (General, Tech Graveyard, Haunted Helpdesk) with persistent posts.
- **Party line** — real-time chat with everyone currently "dialed in".
- **Door game** — *Crypt of the Dead Modem*, a persistent text adventure with a leaderboard.
- **The SysOp** — an autonomous agent that runs the board: nightly bulletins with generated ANSI art, new-caller onboarding, word-filter moderation, and door-game tournaments. It works fully offline with a deterministic rule engine; an LLM endpoint can be plugged in via environment variables.
- **File area** — public-domain texts presented as lovingly preserved 90s "warez".

## Tech stack (planned)

- Node.js 24 + TypeScript, single-process server
- WebSocket (`ws`) for the terminal and party line
- SQLite for boards, users, game state
- xterm.js front-end, hand-rolled ANSI art

## How it was built

GhostLine BBS is built **spec-first with Kiro** (CLI): one spec per module (requirements → design → tasks), steering docs for product/tech/tone, a custom dev agent, agent hooks for tests, and property-based tests for the terminal command parser and the door-game scoring engine. See the `/.kiro` directory and the Devpost write-up for the full story.

## License

MIT — see [LICENSE](LICENSE).
