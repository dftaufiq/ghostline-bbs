# Tasks — file-area

Tasks cite requirements. Dependency: terminal-session tasks 1–9 (data layer, parser, screens, router) must exist first. No database work needed here.

1. **Seed public-domain files** — add at least five public-domain texts to `public/files/` with in-world 8.3 filenames. [REQ-4.1] **[DONE: six original CC0 texts in the SysOp voice (GHSTRULE, MODEMETQ, LOSTCALL, SURVIVE, CRYPTHNT, NOCARRIR) instead of Gutenberg poems, because the build environment has no network and cannot reproduce existing works]**
2. **Catalogue module** — `src/files/catalogue.ts`: static entry list, `loadCatalogue(filesDir)` validates existence via `fs.statSync`, logs warnings for missing files, returns `FileEntry[]` with real byte counts; unit tests (all present, some missing, empty dir). [REQ-4.1] **[DONE: catalogue.ts + catalogue.test.ts]**
3. **`FileList` screen** — renders ANSI header (plain-text fallback), numbered catalogue table (display name, description, byte count, ≤ 80 cols), `Q` to exit, number to start ceremony, in-world error for unknown input; wired to the loaded catalogue. [REQ-1.1, REQ-5.1] **[DONE]**
4. **`BaudCeremony` screen** — stateful screen: entry line, `setInterval` tick advancing a 30-char progress bar with `\r\x1b[K` updates, `CEREMONY_MS = 4000`, simulated byte counter, completion line, OSC 8 hyperlink emission, return to `FileList` on done. [REQ-2.1] **[DONE]**
5. **HTTP `/files/:name` route** — register in `src/server.ts` before static catch-all: strip/validate name (no path separators, resolved path must start with `filesDir`), stream file with `Content-Disposition: attachment` and `Content-Type: text/plain; charset=utf-8`, 404 for missing or traversal. [REQ-3.1] **[DONE: route.ts, wired in server.ts]**
6. **Router wiring** — hotkey `F` and `FILES` command from the main menu route into `FileList`; session teardown clears any in-progress ceremony interval. [REQ-1.1] **[DONE]**
7. **HTTP route unit tests** — valid request serves file with correct headers; traversal attempts return 404; nonexistent name returns 404. [REQ-3.1] **[DONE: fileRoute.test.ts]**
8. **Screen input PBT** — fast-check: arbitrary input to `FileList.onLine` never throws; no output line exceeds 80 columns; progress-bar formatter stays within 80 columns for arbitrary (percent, bytes) inputs. [REQ-5.1] **[DONE]**
