# Product — GhostLine BBS

## Vision
GhostLine BBS is a 1993 dial-up bulletin board system resurrected as a web app, run by an autonomous SysOp agent. A caller opens the site, lands in an ANSI-styled terminal in the browser, and experiences the classic BBS ritual — login screen, message boards, party-line chat, a door game, a file area — without a modem. The twist: the SysOp who "ran" the board in 1993 is dead, and the agent is his ghost, still on duty.

Built for Kiroween 2026, Resurrection category. Everything must be demonstrable to judges offline, in a single process, with no API keys.

## Target users
- **Kiroween judges** — must be able to open the site, register a handle, and see the SysOp agent act (log, bulletins, moderation) within minutes, without setup or credentials.
- **BBS nostalgists** — people who dialed into boards in the early 90s and want the ritual back: ANSI art, BBS timestamps, party line chatter.
- **Curious web users** — newcomers with zero BBS context; the SysOp's onboarding must carry them.

## The six core features
1. **Web terminal** — xterm.js client over WebSocket; line-based command parser with single-key menu hotkeys; sessions survive brief disconnects and resume on reconnect.
2. **Message boards** — threaded boards (General, Tech Graveyard, Haunted Helpdesk) with persistent posts, flat replies, terminal-friendly pagination, MM/DD/YY timestamps.
3. **Party line** — one shared real-time chat channel for all connected callers; join/leave announced; slash commands `/who`, `/me`, `/page`.
4. **Door game: "Crypt of the Dead Modem"** — deterministic text adventure; collect baud-rate artifacts, dodge the Phantom Carrier; persistent per-user best score and global leaderboard.
5. **SysOp agent** — autonomous in-process loop that posts nightly bulletins with ANSI art, greets new callers, moderates a word list, announces tournaments, awards titles. Deterministic rule engine by default; optional LLM via env vars. Every action visible in an on-screen SysOp log.
6. **File area** — public-domain texts as 90s "warez", with fake baud-rate download ceremony and real file download.

## Scope control
Seven-day build. No telnet/SSH, no payments, no email, no external social integrations, no user-uploaded files. Anything not in the six features is a non-goal until the build says otherwise.

## Judge path (first five minutes)
Open site → ANSI login → register → SysOp greeting appears → post to General → join party line → run the door game once → SysOp log shows the agent acting. This path is the acceptance bar for the whole build.
