# Design — file-area

## Architecture

The file area hangs off the session router exactly like the boards: hotkey `F` or the `FILES` command switches the session to a `FileList` screen. The baud ceremony is a screen state machine — no WebSocket outside the session needed. The real download is a plain HTTP route in the existing server.

```
session/router ──F──▶ files/screens (FileList, BaudCeremony)
                          │ render/onKey/onLine
                     files/catalogue  (static array, loaded at startup)
                          │
                     HTTP server ──/files/:name──▶ public/files/ (static, attachment)
```

No database involvement. All file-area state is ephemeral session state.

## Components

### `src/files/catalogue.ts`

Exports a single `loadCatalogue(filesDir: string): FileEntry[]` function that:

1. Reads the static list of intended entries (real filename, display name, description, expected path).
2. For each entry, calls `fs.statSync` to confirm the file exists and read its byte count.
3. Excludes missing files with a `console.warn` (startup only).
4. Returns the validated array.

Called once at server startup; result stored in module scope and shared with the `FileList` screen. No reloading at runtime.

```typescript
interface FileEntry {
  id: number;          // 1-based, stable within a run
  realName: string;    // filename in public/files/
  displayName: string; // in-world name shown in the listing
  description: string; // ≤ 60 chars, SysOp voice
  bytes: number;       // from stat at startup
}
```

### `src/files/screens.ts`

Two `Screen` implementations:

**`FileList`** — shows the ANSI header (from `public/ansi/files-header.ans`, plain-text fallback), then the catalogue table (number, display name, description, byte count), then the prompt. Accepts a file number to begin the ceremony or `Q` to leave. Unknown input yields an in-world error without throwing.

**`BaudCeremony`** — stateful screen for the fake progress sequence. On entry, renders the SysOp-voice download-start line. Each `tick()` call (driven by `setInterval` on the session's socket) advances the progress and writes an updated bar line to the terminal using `\r` and ANSI erase-to-end-of-line (`\x1b[K`). On completion:
  1. Renders the SysOp-voice transfer-complete line.
  2. Emits an OSC 8 hyperlink to `/files/<realName>` so the browser can click through.
  3. Returns to `FileList`.

The tick interval is computed so the ceremony takes ~4 seconds (adjustable constant `CEREMONY_MS = 4000`), independent of file size. The progress bar width is 30 chars inside a fixed-width frame.

Progress bar format (within 80 cols):
```
 Receiving: [========================>     ]  83%  38,912 bytes
```

The simulated byte count increments proportionally to the percentage of `CEREMONY_MS` elapsed, using the entry's real byte count as the ceiling, so the display is plausible without exposing internal timing.

### `src/server.ts` additions

One new route registered before the static-file catch-all:

```
GET /files/:name
```

Handler:
1. Strips any path separators from `:name` (e.g. `../`, `/`), rejecting traversal attempts with 404.
2. Resolves the path to `<filesDir>/<name>`.
3. Confirms the resolved path starts with `filesDir` (double-check traversal).
4. Streams the file with:
   - `Content-Type: text/plain; charset=utf-8` (for `.txt`; extensible).
   - `Content-Disposition: attachment; filename="<name>"`.
   - 404 if absent.

### `public/files/`

Seeded with at least five public-domain texts sourced from Project Gutenberg (short works, pre-1927). In-world filenames use all-caps 8.3 format where plausible (e.g. `OZYMNDAS.TXT`, `RAVEN666.TXT`). The catalogue definition lives in `src/files/catalogue.ts` as a plain typed array — no database, no config file.

## Rendering rules

- All lines ≤ 80 columns (shared constraint).
- Dates (last-modified of file, if shown) use `fmtBbsDate` from the shared util.
- ANSI escape sequences used only for the progress-bar update sequence and the OSC 8 link; all other output is plain text with optional color from the small fixed palette.
- OSC 8 hyperlink format: `\x1b]8;;<url>\x07<text>\x1b]8;;\x07` — xterm.js supports this; plain terminals see the text without a link.

## Error handling

- Missing file at startup: `loadCatalogue` excludes the entry and warns; callers never see a broken entry.
- Missing ANSI header art: `FileList` falls back to a plain-text header string without throwing.
- Bad HTTP request to `/files/`: 404, no traversal.
- Unknown command in `FileList`: in-world error, re-render prompt, no throw.
- Internal error during ceremony (e.g. session closes mid-progress): interval is cleared in the session teardown; no dangling timers.

## Testing strategy

- **Unit**: `loadCatalogue` with a temp directory — all files present, some missing (excluded with warn), empty directory (empty list with no throw).
- **Unit**: HTTP `/files/` route — valid name serves file with correct headers; traversal attempts (`../secret`, `%2F..%2F`) return 404; nonexistent name returns 404.
- **Unit**: Progress bar formatter — arbitrary (percent 0–100, bytes, bar width) → output within 80 cols, no ANSI escapes in the text portion.
- **Property-based** (fast-check): arbitrary input to `FileList.onLine` never throws; output contains no line > 80 cols.
