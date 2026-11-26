# Spec Draft — GhostLine BBS (INPUT MATERIAL, not a Kiro artifact)

This document is a plain-language requirements draft prepared **before** the Kiro
workflow starts. In the build sessions, each module below will be turned into a real
Kiro spec (requirements.md → design.md → tasks.md) inside `/.kiro/specs/`, and the
tasks will be executed with Kiro CLI. Nothing in this file is presented as a `.kiro`
artifact.

## Product summary
A web-based resurrection of a 1993 dial-up BBS, operated by an autonomous SysOp
agent. Single Node.js process; browser terminal over WebSocket; SQLite storage.

## Module 1 — Terminal protocol & session
- On connect, server renders an ANSI login screen and prompts for handle + password.
- New callers can register a handle inline; returning callers authenticate.
- A line-based command parser routes input: menu navigation (single-key hotkeys),
  board commands, chat commands, door-game entry, `PAGE SYSOP`, `BYE` to log off.
- Sessions survive brief disconnects (reconnect with same handle resumes state).
- Correctness targets for property-based tests: parser never throws on arbitrary
  input; unknown commands always produce an in-world error, never a crash.

## Module 2 — Message boards
- Boards: General, Tech Graveyard, Haunted Helpdesk (seeded, admin-extensible).
- Post, reply (flat threads), list with pagination in terminal-friendly widths.
- Posts persist in SQLite; timestamps rendered in BBS style (MM/DD/YY).

## Module 3 — Party line (real-time chat)
- All connected callers share one chat channel; join/leave announced by the SysOp.
- Slash commands: `/who`, `/me`, `/page <handle>`.

## Module 4 — Door game: "Crypt of the Dead Modem"
- Small deterministic text adventure: explore rooms, collect baud-rate artifacts,
  avoid the Phantom Carrier. Score = artifacts + turns bonus.
- Persistent per-user best score + global leaderboard.
- Property-based tests: score is monotonic within a run; leaderboard ordering stable.

## Module 5 — SysOp agent (autonomous)
- A scheduled agent loop (in-process) with tools: post bulletin, greet new callers,
  moderate boards (word list), announce tournaments, award titles.
- Nightly bulletin: summary of the day's posts/scores + generated ANSI-art header.
- Deterministic rule engine by default (no external API key needed to run or judge);
  optional LLM mode via `SYSOP_LLM_*` env vars.
- Every SysOp action is logged to an on-screen "SysOp log" so judges can see the
  agent working.

## Module 6 — File area
- Static list of public-domain texts with fake-90s download ceremony (progress bar
  in "baud"), actual file download at the end.

## Non-goals (scope control for a 7-day build)
- No real telnet/SSH server (web terminal only).
- No payments, no email, no external social integrations.
- No user-uploaded files.
