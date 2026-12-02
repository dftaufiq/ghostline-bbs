# Requirements — terminal-session

## Introduction

The terminal and session module is the spine of GhostLine BBS. A caller opens the site, the browser presents an xterm.js terminal connected over WebSocket, and everything the caller does flows through this module: the ANSI login/registration screen, handle+password authentication, the line-based command parser with single-key menu hotkeys, and session resume on reconnect. Every other module (boards, party line, door game, SysOp) is reached through the parser's routing.

The user-facing host of this terminal is the SysOp (deceased, still on duty), per the sysop-voice steering. All screens, prompts, and errors are written in his register.

## Glossary

- **Caller** — an authenticated user of the board. In-world term for "user".
- **Handle** — a caller's login name, unique, case-insensitive.
- **Session** — server-side state for one connected caller: authentication, current screen, and module context (current board, party-line presence, door-game state).
- **Login screen** — the first screen rendered on connect, before authentication.
- **Hotkey** — a single-key command active on the main menu (e.g. `M` for messages, `C` for chat), executed without pressing Enter.
- **In-world error** — an error rendered as a SysOp-voice line ("The line hisses. Something broke on my end.") rather than a technical message or stack trace.
- **Grace window** — the period after a disconnect during which a session is retained and can be resumed by the same handle.

## Requirements

### REQ-1: Connection and login screen

**1.1** — As a caller, I want an ANSI-styled login screen when I connect, so that I experience the BBS ritual from the first byte.

- **Acceptance (EARS):**
  - **When** a WebSocket connection is opened, **the system shall** render the login screen, including the ANSI banner from `public/ansi/`, a prompt for handle, then password, **within** the same connected socket.
  - **When** the login screen is rendered, **the system shall** offer a "new caller" path (`NEW` at the handle prompt) for registration.
  - **If** the ANSI banner file is missing, **the system shall** render a plain-text fallback header and log the absence to the SysOp log, **not** crash or show a broken screen.

**1.2** — As a returning caller, I want to log in with my handle and password, so that I can resume my identity on the board.

- **Acceptance (EARS):**
  - **When** a valid handle and correct password are submitted, **the system shall** authenticate the caller, transition to the main menu, and emit a SysOp greeting visible to that caller.
  - **When** the password is incorrect, **the system shall** show an in-world message ("The password doesn't match the handle. Happens to the best of us, living or otherwise.") and re-prompt, **without** revealing whether the handle exists.
  - **When** three consecutive login attempts for one connection fail, **the system shall** disconnect with an in-world farewell, and no session state shall be retained for that connection.
  - **If** a login attempt references a handle that does not exist, **the system shall** respond identically to the wrong-password case (no user enumeration).

### REQ-2: Registration

**2.1** — As a new caller, I want to register a handle and password inline, so that I can join the board without leaving the terminal.

- **Acceptance (EARS):**
  - **When** the caller enters `NEW` at the handle prompt, **the system shall** run a registration flow: desired handle, password, password confirmation, and a one-line welcome in the SysOp's voice.
  - **When** a desired handle is already taken (case-insensitive), **the system shall** say so in-world and re-prompt, **without** disclosing any details about the existing owner.
  - **When** a handle is submitted, **the system shall** accept 2–15 characters of `[A-Za-z0-9_-]` only; anything else gets an in-world rejection and a re-prompt.
  - **When** registration completes, **the system shall** record the user in SQLite (password stored as a salted hash, never plaintext), emit a `USER_JOINED` event for the SysOp agent, and transition the caller to the main menu.
  - **When** the two password entries do not match, **the system shall** re-prompt for both, in-world.

### REQ-3: Command parser

**3.1** — As a caller, I want a line-based command parser with single-key hotkeys, so that I can navigate the board the 1993 way.

- **Acceptance (EARS):**
  - **When** the caller is on the main menu and presses a single hotkey (`M`, `C`, `D`, `F`, `L`, `G`, `B`), **the system shall** route immediately to the corresponding area (Messages, Chat, Door, Files, Login-info, loG, Bye) without waiting for Enter.
  - **When** the caller is not on the main menu, **the system shall** treat input as line-based commands, terminated by Enter, echoing as typed.
  - **When** a line command is not recognized, **the system shall** respond with an in-world error ("I don't know that one. Try HELP, or just poke around.") and return to the current screen.
  - **While** the parser runs, **the system shall never throw on arbitrary input**: for any byte sequence of any length, the outcome is either a routed action, an in-world error, or a no-op — never an uncaught exception or a server restart. (This is a property-based test target.)

**3.2** — As a caller, I want `HELP` and `BYE` available from anywhere, so that I am never stuck.

- **Acceptance (EARS):**
  - **When** the caller types `HELP` on any screen, **the system shall** list the commands valid for the current screen.
  - **When** the caller types `BYE` or the disconnect occurs, **the system shall** show an in-world logoff sequence and end the session (subject to the grace window).

### REQ-4: Session resume

**4.1** — As a caller, I want my session to survive a brief disconnect, so that a dropped tab doesn't cost me my place.

- **Acceptance (EARS):**
  - **When** a socket disconnects, **the system shall** retain the session state for that handle for a grace window of at least 60 seconds.
  - **When** the same handle reconnects within the grace window, **the system shall** resume the session: the caller lands on the screen they left, with module context (current board, party-line membership, in-progress door run) intact.
  - **When** the grace window expires, **the system shall** end the session, log the caller out of the party line with a SysOp announcement, and mark the session closed.
  - **When** a handle reconnects while an unexpired session for that handle already exists, **the system shall** require re-authentication (handle + password) before resuming, and the old socket, if still open, shall be closed.
  - **When** a session is resumed, **the system shall** re-render the current screen to the caller.

### REQ-5: Transport and front-end

**5.1** — As a caller, I want a browser terminal that reconnects by itself, so that I don't have to refresh.

- **Acceptance (EARS):**
  - **When** the page loads, **the browser shall** connect via WebSocket to the server and attach xterm.js as the renderer.
  - **When** the WebSocket drops, **the front-end shall** retry with backoff (initial ~1s, capped) and, on success, send the handle + password pair obtained from an in-terminal re-auth prompt to resume the session.
  - **When** the front-end reconnects, **the system shall** not render a duplicate login screen to a resumed session.

### REQ-6: SysOp-visible events

**6.1** — As a judge, I want connection, login, registration, and logoff visible in the SysOp log, so that I can see the board is alive.

- **Acceptance (EARS):**
  - **When** connect, login, registration, resume, or logoff occurs, **the system shall** append a line to the SysOp log (in-world phrasing, BBS timestamp) with no user-facing failure if the log write fails.
