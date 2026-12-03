# Requirements — sysop-agent

## Introduction

The SysOp agent is the ghost in the machine: an autonomous, in-process loop that acts on the board without being asked. He greets new callers, moderates the boards against a word list, posts nightly bulletins with a generated ANSI-art header, announces door-game tournaments, and awards titles. Every action he takes is written to the SysOp log, which the front-end shows so judges can watch him work.

By default he is a deterministic rule engine: same inputs, same actions, same words, no API keys, fully judgeable offline. An optional LLM mode (enabled only via `SYSOP_LLM_*` env vars) can reword his text; it must never be required for the board to run.

He speaks in the register of sysop-voice: dry 90s BBS humor, warm to newcomers, firm on moderation, never breaks character.

## Glossary

- **Agent loop** — the single in-process scheduled timer that wakes the SysOp on ticks.
- **Tick** — one loop iteration. A fast tick (~10s) processes events (greetings, pages, moderation); the nightly tick posts the bulletin.
- **Tool** — a named action the agent can perform (post bulletin, greet, moderate, announce tournament, award title, say on the party line).
- **Rule engine** — the deterministic decision layer that maps observable state and events to tool calls with fixed text templates.
- **Word list** — the moderation list of disallowed words, seeded and stored in SQLite.
- **Bulletin** — a nightly post to the General board, authored by "The SysOp", summarizing the day's posts and door scores, with an ANSI-art header.
- **Title** — a mock-bureaucratic honor appended to a caller's profile and shown in listings (from `users.title`).
- **SysOp log** — the append-only on-screen record of the SysOp's actions and observations (`sysop_log` table, front-end view).
- **LLM mode** — optional `SYSOP_LLM_*`-configured text-generation backend; rewording only, never deciding.

## Requirements

### REQ-1: The agent loop

**1.1** — As a judge, I want to see the SysOp act within minutes of arriving, so that the board feels haunted-but-operational.

- **Acceptance (EARS):**
  - **When** the server boots, **the system shall** start one in-process agent loop (no workers, no child processes) with a fast tick (default 10s, configurable via `SYSOP_TICK_MS`, minimum 1s for tests).
  - **When** a fast tick runs, **the system shall** drain the event bus (new registrations, posts, replies, party-line pages, finished door runs) and, for each drained event, decide zero or more tool calls via the rule engine.
  - **When** any tool call executes, **the system shall** append a line to the SysOp log (in-world phrasing, BBS-style timestamp) as part of the same action, so the log is a faithful record of what the agent did.
  - **When** the loop's own tick handler throws, **the system shall** log an in-world line to the SysOp log ("Something rattled in the walls. I'll look into it.") and the loop shall keep ticking; the process never exits from an agent error.
  - **When** the event bus is empty at tick time, **the system shall** idle without writes to the log (no busy spinning into the log).

### REQ-2: Greeting new callers

**2.1** — As a new caller, I want the SysOp to greet me personally, so that the board feels staffed.

- **Acceptance (EARS):**
  - **When** a `USER_JOINED` event is drained, **the system shall** deliver a SysOp-voice greeting to that caller's terminal (warm, slightly old-fashioned, nudging toward the boards and the door game, per sysop-voice), posted within one tick of registration.
  - **When** the greeting is composed, **the system shall** draw it from a pool of at least 5 greeting variants chosen deterministically (hash of handle + registration minute), and it shall end with the full sign-off.
  - **When** the caller is no longer connected at delivery time, **the system shall** record the greeting in the SysOp log and mark it for delivery on the caller's next login (delivered as the first lines after the main menu).

### REQ-3: Moderation

**3.1** — As a caller, I want the boards kept clean of a filter list of words, so that the board stays in period character.

- **Acceptance (EARS):**
  - **When** a `POST_CREATED` or `REPLY_CREATED` event is drained, **the system shall** check subject and body against the word list (case-insensitive, word-boundary match) before the content is visible for more than the moment of posting.
  - **When** a violation is found, **the system shall** remove the post or reply (soft-delete), notify the author in-world with a short, unamused, non-negotiable notice, and append a moderation line to the SysOp log (author, board, which word, BBS timestamp).
  - **When** moderation takes no action, **the system shall** leave the content untouched and write nothing (moderation of clean posts is invisible).
  - **When** the word list is consulted, **the system shall** read it from SQLite so it can be extended without code changes; the seeded list ships in the migration.
  - **If** the author of a moderated post is not connected, **the system shall** record the notice for next-login delivery (same queue as REQ-2.1).

### REQ-4: Nightly bulletin

**4.1** — As a caller, I want a nightly bulletin from the SysOp, so that the board has a heartbeat.

- **Acceptance (EARS):**
  - **When** the day rolls over (default 02:00 UTC, configurable via `SYSOP_BULLETIN_UTC_HOUR`, and also forced by a `SYSOP_BULLETIN_NOW=1` test trigger), **the system shall** post a bulletin to the General board as "The SysOp": a generated ANSI-art header, a one-paragraph summary of the day (posts per board, new callers, top door scores), and the full sign-off.
  - **When** the bulletin is composed, **the system shall** build it entirely from stored data for the previous UTC day, with deterministic phrasing: same day's data → identical bulletin text.
  - **When** the day had no posts, no new callers, and no door runs, **the system shall** still post a short quiet-day bulletin in the SysOp's register ("The boards are quiet tonight. Then again, so am I."-adjacent).
  - **When** the ANSI header is generated, **the system shall** compose it from a fixed figlet-style block font in code (no external binary), rendered ≤ 80 columns, with the previous day's date MM/DD/YY embedded.

### REQ-5: Tournaments and titles

**5.1** — As a door-game player, I want the SysOp to announce tournaments and award titles, so that playing well is noticed.

- **Acceptance (EARS):**
  - **When** a door run finishes, **the system shall** evaluate title rules (deterministic thresholds: first escape, score ≥ 300, score ≥ 500, three escapes lifetime) and award at most one new title per run, if earned and not already held.
  - **When** a title is awarded, **the system shall** update `users.title`, notify the caller with mock bureaucratic ceremony (in-world), and log the award with the citation.
  - **When** a tournament window is active (a fixed weekly window defined by rule, default Saturday 00:00–23:59 UTC), **the system shall** announce it on the party line and in the daily bulletin, and door runs inside the window are tagged `tournament` in the runs table so the bulletin can crown a champion.
  - **When** a tournament window closes, **the system shall** announce the champion (highest tagged run, ties by earliest run id) on the party line and post a crowning bulletin addendum, all in-world.

### REQ-6: Determinism and optional LLM mode

**6.1** — As a judge, I want the SysOp to work with no API keys, so that the demo runs offline.

- **Acceptance (EARS):**
  - **When** the server runs with no `SYSOP_LLM_*` environment variables set, **the system shall** run the full rule engine (greetings, moderation, bulletins, titles, tournaments) with no network calls and no external dependencies.
  - **When** the same observable inputs (events, day's data, word list) are fed to the rule engine, **the system shall** produce identical tool calls and identical text (tests pin this).
  - **If** `SYSOP_LLM_*` variables are set (e.g. `SYSOP_LLM_ENABLED=1`, `SYSOP_LLM_MODEL`, `SYSOP_LLM_API`), **the system shall** use the configured endpoint only to reword the rule engine's decided messages (tone pass), never to decide actions or bypass moderation, and with a short timeout (≤ 5s) after which the deterministic text is used verbatim.
  - **When** the LLM endpoint fails or times out, **the system shall** fall back to deterministic text with no user-visible error and no dropped action.

### REQ-7: The SysOp log

**7.1** — As a judge, I want an on-screen SysOp log showing everything the agent did, so that I can see the ghost work.

- **Acceptance (EARS):**
  - **When** any SysOp action executes, **the system shall** append its log line to `sysop_log` (kind, BBS timestamp, in-world detail) atomically with the action.
  - **When** a caller opens the log view (main-menu hotkey `G`, or the command `LOG`, or the front-end log pane; `L` stays Login Info per terminal-session REQ-3.1), **the system shall** render the most recent 50 entries newest-last, 80 columns, with in-world phrasing throughout — no technical strings, no stack traces, no "as an AI".
  - **When** a log write fails, **the system shall** swallow the failure (console note only); the action itself must not be rolled back or lost.
  - **When** the log is read, **the system shall** derive it entirely from SQLite (survives restarts).

### REQ-8: Party-line presence of the agent

**8.1** — As a caller on the line, I want the SysOp to occasionally speak, so that the party line has a ghost in it.

- **Acceptance (EARS):**
  - **When** a `PAGE_SYSOP` event is drained, **the system shall** respond on the party line (if the caller is on the line) or to the caller directly, in his voice, within one tick.
  - **When** the SysOp posts to the party line, **the system shall** attribute lines to `The SysOp`, using the sign-off only where a natural close exists (per party-line REQ-4.1).
