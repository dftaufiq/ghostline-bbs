# Requirements — door-game

## Introduction

"Crypt of the Dead Modem" is GhostLine's door game: a small deterministic text adventure the caller plays from the terminal. The caller descends into a crypt beneath the board, explores rooms, collects baud-rate artifacts, and tries to get out before the Phantom Carrier finds them. Score is artifacts collected plus a turns bonus; the best score per caller and a global leaderboard persist in SQLite.

Determinism is the hard rule: the same inputs produce the same run, so tests can pin behavior and judges can replay. The game is reached through the session router (hotkey `D`), and every score event is visible to the SysOp agent (Module 5) for bulletins and titles.

The game's narrator is the SysOp, per sysop-voice: dry, deadpan, a little tired of haunting his own basement.

## Glossary

- **Door game** — in-world term for an external game a BBS "dropped the user into". Ours is built in.
- **Run** — one play-through of the crypt, from entry to exit, death, or quit.
- **Room** — a node in the crypt map; has a description, exits, and contents.
- **Baud-rate artifact** — a collectible item (e.g. the 300 baud Bone Whistle, the 2400 baud Modem of Last Rites). Each has a point value.
- **Phantom Carrier** — the hazard. It moves through the crypt; sharing a room with it is lethal (in-game).
- **Turn** — one player action (move, take, look). The world advances one step per turn.
- **Turns bonus** — points awarded at exit, decreasing with turns used: the faster the escape, the higher the bonus.
- **Best score** — the caller's personal maximum, persisted.
- **Leaderboard** — the global ranking of best scores across all callers.

## Requirements

### REQ-1: Entry and the game loop

**1.1** — As a caller, I want to play a door game from the main menu, so that the board has a game to lose an evening to.

- **Acceptance (EARS):**
  - **When** the caller presses hotkey `D` (or issues `DOOR`) from the main menu, **the system shall** render the game's ANSI title screen, a short SysOp-voice introduction, and the entry prompt, as a `Screen` in the session state machine (in-progress run recorded in the session's `moduleContext`).
  - **When** the caller starts a run, **the system shall** create a run state (current room, inventory, turns, seed) and render the first room's description with its exits.
  - **When** the caller quits mid-run (`Q` or `QUIT`), **the system shall** end the run unrecorded with an in-world farewell and return to the main menu; the caller's best score is untouched.
  - **When** a session with an in-progress run disconnects, **the system shall** keep the run in the session's grace window with the rest of the session state (Module 1 resume applies; no separate persistence).

### REQ-2: Exploration and commands

**2.1** — As a caller, I want to explore rooms with simple commands, so that play is readable at 80 columns.

- **Acceptance (EARS):**
  - **When** the caller issues a movement command (`N`, `S`, `E`, `W` or full words), **the system shall** move to the linked room if an exit exists and render it; a missing exit gets an in-world refusal ("The wall is unimpressed.").
  - **When** the caller issues `LOOK`, **the system shall** re-render the current room, its contents, and exits.
  - **When** the caller issues `TAKE <item>`, **the system shall** move the artifact into the inventory, render a SysOp-voice pickup line, and award its points to the run score.
  - **When** the caller issues `INV` (or `I`), **the system shall** list the inventory with per-item point values and the running score.
  - **When** the caller issues an unknown command, **the system shall** reply in-world, never throw, and consume no turn. (Property-based test target; reuses the Module 1 never-throw property.)
  - **When** the caller issues `HELP` in-game, **the system shall** list the movement, `LOOK`, `TAKE`, `INV`, `SCORE`, and `QUIT` commands.

**2.2** — As a caller, I want the crypt to be the same crypt every time, so that skill matters.

- **Acceptance (EARS):**
  - **When** a run is started with a given seed (default: a fixed tournament seed; per-run seeds derived deterministically from the run start), **the system shall** generate the same room layout, artifact placement, and Phantom Carrier schedule for that seed on every execution.
  - **When** the game state advances, **the system shall** do so only as a pure function of (state, command): the update function performs no I/O and no wall-clock reads. (Determinism test target.)

### REQ-3: The Phantom Carrier

**3.1** — As a caller, I want a hazard to dodge, so that collecting everything isn't a walk.

- **Acceptance (EARS):**
  - **When** a turn passes, **the system shall** move the Phantom Carrier one step along its deterministic schedule for the run's seed.
  - **When** the carrier enters the caller's room, **the system shall** render a carrier-encounter warning line (hiss, screech, SysOp deadpan) and end the run with score 0 recorded as a death (in-world), not a best-score update beyond a death being logged.
  - **When** the carrier is in an adjacent room, **the system shall** hint at it (a faint line noise in the room description), deterministically.

### REQ-4: Scoring

**4.1** — As a caller, I want a score that rewards artifacts and speed, so that the leaderboard means something.

- **Acceptance (EARS):**
  - **When** the run score is computed, **the system shall** use score = sum of collected artifact values + turns bonus, where turns bonus = max(0, 200 − 5 × turns used), and the exit room requires a minimum artifact count to open (so a bare sprint cannot win).
  - **When** the caller exits the crypt through the exit room with the required artifacts, **the system shall** end the run, render a SysOp-voice closing with the final score and breakdown, and persist the score for the caller.
  - **While** a run is in progress, **the system shall** never decrease the run's score: turns only add the (pre-computed) bonus at exit and artifact points only accumulate. (Property-based test target: score monotonic within a run.)
  - **When** a run ends (exit or death), **the system shall** update the caller's best score if the final score is higher, and persist the run outcome (score, turns, artifacts, outcome) for the nightly bulletin (Module 5 event).

### REQ-5: Leaderboard

**5.1** — As a caller, I want a global leaderboard, so that I can see who haunts the crypt best.

- **Acceptance (EARS):**
  - **When** the caller issues `SCORES` (in-game or from the main menu), **the system shall** render the top 10 runs: rank, handle, score, BBS-style date, one per line, 80 columns.
  - **When** the leaderboard is ordered, **the system shall** sort by score descending, then by earliest achievement (lower run id first) — a strictly stable, total ordering. (Property-based test target.)
  - **When** a new run ends with a score, **the system shall** insert it and re-derive the leaderboard entirely from stored runs; no in-memory ranking.
  - **When** the caller's own best score is beaten, **the system shall** show an in-world congratulation noting the old and new best.

### REQ-6: Presentation

**6.1** — As a nostalgist, I want the game to look and read 1993, so that it feels like a door game.

- **Acceptance (EARS):**
  - **When** any room or screen renders, **the system shall** keep every line ≤ 80 columns, use ANSI color from a small fixed palette, and fall back to plain text per screen if art is absent.
  - **When** any date is shown, **the system shall** render it MM/DD/YY from stored UTC (shared `fmtBbsDate`).
  - **When** the run ends, **the system shall** render an ANSI end-card (escape or death variants) from `public/ansi/` with plain-text fallback.

### REQ-7: Robustness

**7.1** — As a caller, I want to type anything into the game without breaking it, so that the crypt survives my keyboard.

- **Acceptance (EARS):**
  - **When** arbitrary input (empty lines, control characters, ANSI escapes, megabyte lines) is sent as a game command, **the system shall** respond in-world or no-op, never throw, and never corrupt the run state. (Property-based test target: pure update function over arbitrary commands.)
  - **When** a run's state is somehow unrecoverable (internal error), **the system shall** end the run in-world ("The crypt flickers. Something broke on my end."), preserve the caller's best score, and return to the menu.
