# Requirements — file-area

## Introduction

The file area presents a curated set of public-domain texts dressed up as 1993 BBS "warez": forbidden knowledge, rare finds, digital contraband. When a caller initiates a download, the system runs a fake baud-rate ceremony — a progress bar that crawls across the terminal at a simulated 2400 baud — and then delivers the actual file over HTTP. No uploads, no user-contributed content.

The SysOp narrates every step in his voice.

## Glossary

- **File listing** — the catalogue of downloadable texts shown to the caller in the terminal.
- **File entry** — one item: an in-world filename (e.g. `DEADMANS.TXT`), a flavour description, a byte count, and an HTTP path.
- **Baud ceremony** — the fake progress-bar sequence rendered in the terminal, timed to simulate a 2400 baud transfer before the real download is served.
- **Content directory** — `public/files/`, where the actual files live and are served statically.
- **Real download** — an HTTP `GET` to `/files/<filename>` that the browser handles as a file download.

## Requirements

### REQ-1: File listing

**1.1** — As a caller, I want to browse the file area and see what is available, so that I know what to grab.

- **Acceptance (EARS):**
  - **When** the caller presses hotkey `F` (or issues `FILES`) from the main menu, **the system shall** render a file-area header (from `public/ansi/` with plain-text fallback) and list all available files, one per line: sequential number, in-world filename, description, and byte count, all within 80 columns.
  - **When** the file list is rendered, **the system shall** derive it from the static catalogue defined in `src/files/catalogue.ts`; no database reads are required.
  - **When** no files are present in the catalogue, **the system shall** show an in-world note ("The shelves are bare. Even the ghosts took their files.") instead of a blank list.
  - **When** the caller presses `Q`, **the system shall** return to the main menu.

### REQ-2: Baud ceremony

**2.1** — As a nostalgist, I want a fake progress bar that feels like a 2400 baud download, so that the ceremony is part of the experience.

- **Acceptance (EARS):**
  - **When** the caller selects a file by number, **the system shall** render a SysOp-voice download-start line naming the file and simulated baud rate, then stream a progress bar to the terminal in increments, completing in roughly 3–6 seconds regardless of actual file size, before the real download is triggered.
  - **When** the progress bar renders, **the system shall** show a fixed-width bar (e.g. `[========>   ] 64%`) with percentage and simulated bytes-transferred, all within 80 columns, updating in place using ANSI cursor controls.
  - **When** the ceremony completes, **the system shall** render a SysOp-voice transfer-complete line and emit the download URL to the caller's terminal as a clickable link (using the OSC 8 hyperlink escape), so the browser can retrieve the file.
  - **When** the caller selects a number that is not in the catalogue, **the system shall** respond with an in-world error and show the file list again, never throw.

### REQ-3: Real file delivery

**3.1** — As a caller, I want the file I downloaded to be a real file I can open, so that the ceremony actually delivers something.

- **Acceptance (EARS):**
  - **When** the HTTP server starts, **the system shall** serve everything under `public/files/` at `/files/<filename>` with a `Content-Disposition: attachment` header so browsers prompt a save-as dialog.
  - **When** a file in the catalogue is requested over HTTP, **the system shall** return the exact bytes from `public/files/` with an appropriate `Content-Type` (e.g. `text/plain; charset=utf-8` for `.txt` files).
  - **When** a path outside `public/files/` is requested via the `/files/` route, **the system shall** return 404 and not traverse the directory (path-traversal prevention).

### REQ-4: Content

**4.1** — As a caller, I want the files to feel like genuine 90s contraband, so that the flavour holds up.

- **Acceptance (EARS):**
  - **When** the server ships, **the system shall** include at least five public-domain texts in `public/files/` (e.g. short works from Project Gutenberg), each with an in-world filename and a one-line SysOp-voice description in the catalogue.
  - **When** a file entry is defined, **the system shall** store the real filename, an in-world display name, a description ≤ 60 chars, and byte count; byte count is computed at startup from the actual file size, not hard-coded.
  - **When** a file listed in the catalogue is missing from `public/files/` at startup, **the system shall** log a warning and exclude that entry from the listing (never expose a broken download to callers).

### REQ-5: Presentation

**5.1** — As a nostalgist, I want the file area to look and read 1993, so that it fits the board.

- **Acceptance (EARS):**
  - **When** any file-area screen renders, **the system shall** keep every line ≤ 80 columns and use the shared `fmtBbsDate` for any dates shown.
  - **When** ANSI art is absent from `public/ansi/`, **the system shall** fall back to a plain-text header without error.
  - **When** arbitrary input arrives in the file-area command prompt, **the system shall** respond in-world or no-op, never throw. (Reuses the Module 1 never-throw property; property-based test target.)
