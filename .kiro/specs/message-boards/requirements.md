# Requirements — message-boards

## Introduction

The message boards are the heart of the BBS: threaded areas where callers post, read, and reply. Three boards are seeded on first run (General, Tech Graveyard, Haunted Helpdesk), and all content persists in SQLite so the board survives restarts. Reading is terminal-friendly: paginated lists, flat replies inside a thread, BBS-style dates.

The SysOp reads these boards (for moderation and nightly bulletins, Module 5), so every post is persisted with the fields later modules need.

## Glossary

- **Board** — a named message area (e.g. General). Seeded, admin-extensible.
- **Post** — a top-level message in a board: author handle, subject, body, timestamp.
- **Reply** — a message attached to a post (flat: replies attach to the post, not to each other).
- **Thread** — a post plus its replies, in creation order.
- **BBS-style date** — `MM/DD/YY` (e.g. `10/31/93`), rendered at the edge from stored UTC.

## Requirements

### REQ-1: Board areas

**1.1** — As a caller, I want a board area with the three seeded boards, so that I have somewhere to talk from day one.

- **Acceptance (EARS):**
  - **When** the database is created on first run, **the system shall** seed the boards General, Tech Graveyard, and Haunted Helpdesk with board descriptions in the SysOp's voice and a welcome post in each by "The SysOp".
  - **When** a caller opens the board area (hotkey `M`), **the system shall** list boards with post counts and last-post BBS dates, one per line.
  - **When** a caller selects a board, **the system shall** show the board's post list, paginated.

### REQ-2: Reading

**2.1** — As a caller, I want to page through a board's posts in a terminal-friendly width, so that reading is comfortable at 80 columns.

- **Acceptance (EARS):**
  - **When** a post list is shown, **the system shall** display at most 10 posts per page as a numbered list (number, subject, author, reply count, MM/DD/YY date), wrapped/truncated so no line exceeds 80 columns.
  - **When** the caller is on a page, **the system shall** offer `[N]ext`, `[P]rev`, a post number to read, and `Q` to return to the board list; commands act on Enter.
  - **If** the caller requests a page beyond the last, **the system shall** hold the last page and show an in-world note ("That's the end of the line. Literally.").
  - **When** the caller reads a post, **the system shall** render the header (subject, author, date in BBS style, board), then the body, then its flat replies in chronological order, each with author and MM/DD/YY date.
  - **When** a post has more replies than one screen, **the system shall** paginate replies the same way as post lists.

### REQ-3: Posting and replying

**3.1** — As a caller, I want to post and reply from the terminal, so that I can participate.

- **Acceptance (EARS):**
  - **When** the caller issues `POST` in a board, **the system shall** prompt for subject (non-empty, ≤60 chars) then body (up to 40 lines, each ≤80 chars), confirm, and persist the post attributed to the caller's handle with a UTC timestamp.
  - **When** the caller issues `REPLY <n>` (or `R` while reading post n), **the system shall** prompt for a body and persist a reply attached to that post.
  - **When** a post or reply is saved, **the system shall** emit a `POST_CREATED` / `REPLY_CREATED` event (author, board, post id) for the SysOp agent, and show an in-world confirmation.
  - **If** persistence fails, **the system shall** show an in-world failure ("The chalk wouldn't take the writing. Try again.") and not lose the caller's draft from the screen.
  - **When** the caller aborts a post with the in-flow `ABORT` command, **the system shall** discard the draft and return to the board without saving anything.

### REQ-4: Persistence and integrity

**4.1** — As a caller, I want my posts to survive restarts, so that the board has a memory.

- **Acceptance (EARS):**
  - **When** the server restarts, **the system shall** load all boards, posts, and replies from SQLite with no data loss.
  - **When** any board listing or thread is rendered, **the system shall** derive it entirely from the database, never from in-memory state.
  - **When** a reply is persisted, **the system shall** enforce (via foreign key) that it points to an existing post, and a post to an existing board and user.

### REQ-5: BBS-style presentation

**5.1** — As a nostalgist, I want dates and stats rendered the 1993 way, so that it feels right.

- **Acceptance (EARS):**
  - **When** any date is shown to a caller, **the system shall** render it as MM/DD/YY, zero-padded (e.g. `12/02/26`), derived from stored UTC.
  - **When** a board area header renders, **the system shall** include the ANSI board-area banner from `public/ansi/` (plain-text fallback if absent).
  - **When** a post is authored by the SysOp, **the system shall** render his posts with his sign-off convention per sysop-voice (the signature lives in the seeded content, not rendered by the board).

### REQ-6: Safety of input

**6.1** — As a caller, I want to be able to type anything in a post without breaking the board, so that weird characters are harmless.

- **Acceptance (EARS):**
  - **When** a subject or body contains control characters, ANSI escape sequences, or very long lines, **the system shall** sanitize on render (strip escape codes, wrap at 80) so the terminal is never corrupted; stored text is preserved as typed.
  - **When** arbitrary bytes arrive in any board command or prompt, **the parser shall** never throw (reuses the Module 1 never-throw property; board handlers must uphold it). (Property-based test target.)
