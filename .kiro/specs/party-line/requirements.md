# Requirements — party-line

## Introduction

The party line is the one shared real-time chat channel every connected caller can join. When you're on the line, everything anyone says appears on your terminal as they say it. The SysOp announces joins and leaves in his voice, and callers get a small set of slash commands. It is the board's social heartbeat: always on, always slightly haunted.

## Glossary

- **Party line** — the single shared chat channel. There is exactly one.
- **Presence** — the set of callers currently on the line.
- **On the line** — a session state: the caller's terminal shows the channel and receives its messages.
- **Slash command** — a line command beginning `/` (e.g. `/who`), executed by the chat handler, not routed as a board command.
- **Paging** — `/page` sends an attention request to the SysOp (the agent), not to another caller.

## Requirements

### REQ-1: The channel

**1.1** — As a caller, I want one shared chat channel, so that everyone on the board is one room.

- **Acceptance (EARS):**
  - **When** a caller joins the line (hotkey `C`, or `CHAT`), **the system shall** set the session's presence to on-line, render the ANSI chat banner, and announce the join to all present callers in the SysOp's voice with the caller's handle.
  - **When** a caller on the line types a line of text, **the system shall** broadcast it to every other on-line caller as `<handle> text` within one event-loop tick of receipt, and to the author as-is.
  - **When** a caller leaves the line (`Q`, `BYE`, disconnect, or grace-window expiry), **the system shall** remove their presence and announce the leave in the SysOp's voice to remaining callers.
  - **When** no other caller is on the line, **the system shall** say so once, in the SysOp's voice ("The line is quiet. Then again, so am I."-adjacent, but not that exact line every time), and the channel remains usable one-caller.
  - **If** the broadcast to a connected caller fails, **the system shall** drop that message for that caller without affecting delivery to others and without crashing the channel.

### REQ-2: Presence and /who

**2.1** — As a caller, I want to see who is on the line, so that I know who hears me.

- **Acceptance (EARS):**
  - **When** a caller issues `/who`, **the system shall** list every on-line handle, one per line, with a count, ordered alphabetically, plus the SysOp himself listed as "listening in" (he is always present).
  - **When** a caller joins or leaves, **the system shall** update the list source of truth (in-memory presence registry) so the next `/who` is accurate immediately.

### REQ-3: Slash commands

**3.1** — As a caller, I want `/me`, so that I can emote.

- **Acceptance (EARS):**
  - **When** a caller issues `/me <action>`, **the system shall** broadcast a third-person line ("* handle drifts through the wall") to all on-line callers, including the author.
  - **When** `/me` is issued with no action, **the system shall** show an in-world usage note to the author only, and broadcast nothing.

**3.2** — As a caller, I want `/page`, so that I can summon the SysOp.

- **Acceptance (EARS):**
  - **When** a caller issues `/page <message>`, **the system shall** acknowledge to the caller in-world, append the page to the SysOp log (with handle, message, BBS timestamp), and emit a `PAGE_SYSOP` event for the SysOp agent (Module 5) to respond to.
  - **When** `/page` is issued with no message, **the system shall** prompt-free reject with an in-world usage note; no log entry, no event.
  - **When** a caller pages more than 5 times within 60 seconds, **the system shall** respond in-world with dry disapproval and decline further pages until the window passes. (Rate limit; no lockout state persisted.)

**3.3** — As a caller, I want unknown slash commands handled in-world, so that typos don't kill the line.

- **Acceptance (EARS):**
  - **When** a caller issues an unknown `/command`, **the system shall** reply to the author only ("I don't know that one...") listing the valid ones (`/who`, `/me`, `/page`), and **never** broadcast the error or crash the channel.

### REQ-4: SysOp announcements

**4.1** — As a judge, I want to see the SysOp act in chat, so that the board feels haunted-but-operational.

- **Acceptance (EARS):**
  - **When** any caller joins or leaves the line, **the system shall** broadcast a SysOp-voice announcement line (join/leave notices don't need the full sign-off, per sysop-voice).
  - **When** the SysOp agent (Module 5) emits a channel message, **the system shall** broadcast it to the line attributed to `The SysOp` with his sign-off only where a natural close exists.
  - **When** announcements are composed, **the system shall** draw join/leave lines from a rotating pool of at least 6 variants per event type, chosen deterministically (hash of handle + minute) so repeats are rare and tests can pin behavior.

### REQ-5: Robustness

**5.1** — As a caller, I want the line to survive anything I type, so that the channel never dies.

- **Acceptance (EARS):**
  - **When** arbitrary input (empty lines, `/` alone, megabyte lines, control characters, ANSI escapes) is sent by an on-line caller, **the system shall** handle it without throwing: broadcast or in-world reply, never a crash of the channel or the process. (Property-based test target.)
  - **When** a broadcast message body would exceed 500 characters, **the system shall** truncate for display with an in-world ellipsis note, and never wrap the terminal.
  - **When** a caller disconnects abruptly (socket error), **the system shall** clean presence and announce the leave as if they had said goodbye.
