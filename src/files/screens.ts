// File area screens (REQ-1.1, 2.1, 5.1): FileList shows the catalogue,
// BaudCeremony plays the fake 2400 baud transfer and then hands over an
// OSC 8 link to the real download. Ceremony state is ephemeral and lives
// on a WeakMap keyed by the session, like the door game's runs.
import type { Session } from '../types.js';
import type { Screen, ScreenCtx } from '../session/screen.js';
import { IN_WORLD_ERROR } from '../session/screen.js';
import { normalizeLine } from '../session/parser.js';
import { banner, C, hr } from '../util/ansi.js';
import { getCatalogue, type FileEntry } from './catalogue.js';

export const CEREMONY_MS = 4000;
export const STEPS = 40;
export const BAR_WIDTH = 30;
export const FILE_PROMPT = `${C.dim}files>${C.reset} `;
export const EMPTY_SHELVES = 'The shelves are bare. Even the ghosts took their files.';

const MAX_COLS = 79;

/** Replace control characters so catalogue text can never move the cursor. */
function plain(text: string): string {
  // eslint-disable-next-line no-control-regex
  return String(text).replace(/[\x00-\x1f\x7f-\x9f]/g, ' ');
}

function clip(text: string, width: number): string {
  if (width <= 0) return '';
  if (text.length <= width) return text;
  return width <= 3 ? text.slice(0, width) : `${text.slice(0, width - 3)}...`;
}

function safeInt(n: number): number {
  if (typeof n !== 'number' || !Number.isFinite(n)) return 0;
  return Math.min(Math.max(Math.floor(n), 0), Number.MAX_SAFE_INTEGER);
}

function fmtBytes(n: number): string {
  return safeInt(n).toLocaleString('en-US');
}

/**
 * One progress line, plain text: ` Receiving: [====>   ]  83%  38,912 bytes`.
 * Total: non-finite and out-of-range inputs are clamped.
 */
export function formatProgress(percent: number, bytes: number): string {
  const pct = typeof percent === 'number' && Number.isFinite(percent) ? Math.min(Math.max(Math.round(percent), 0), 100) : 0;
  const filled = Math.floor((BAR_WIDTH * pct) / 100);
  let bar: string;
  if (filled >= BAR_WIDTH) bar = '='.repeat(BAR_WIDTH);
  else if (filled === 0) bar = ' '.repeat(BAR_WIDTH);
  else bar = '='.repeat(filled - 1) + '>' + ' '.repeat(BAR_WIDTH - filled);
  return ` Receiving: [${bar}] ${String(pct).padStart(3)}%  ${fmtBytes(bytes)} bytes`;
}

// ---------------------------------------------------------------------------
// FileList

function row(e: FileEntry): string {
  const num = String(safeInt(e.id)).padStart(2);
  const name = clip(plain(e.displayName), 14).padEnd(14);
  const size = fmtBytes(e.bytes).padStart(10);
  const room = MAX_COLS - (num.length + 2 + name.length + 1) - (1 + size.length);
  const desc = clip(plain(e.description), room).padEnd(Math.max(room, 0));
  return `${num}. ${name} ${desc} ${size}`.slice(0, MAX_COLS);
}

function listLines(): string[] {
  const entries = getCatalogue();
  if (entries.length === 0) return [EMPTY_SHELVES];
  const head = ` #  ${'File'.padEnd(14)} ${'Description'.padEnd(MAX_COLS - 18 - 11)} ${'Bytes'.padStart(10)}`;
  return [`${C.dim}${head}${C.reset}`, ...entries.map(row)];
}

function say(ctx: ScreenCtx, line: string): void {
  ctx.io.write(`\n${line}\n`);
}

export const fileListScreen: Screen = {
  id: 'files',
  render() {
    return [banner('files'), hr(), ...listLines(), hr(), `Pick a number to download, or Q to go back. ${FILE_PROMPT}`].join('\n');
  },
  help() {
    return [
      'Type a file number and Enter to start a download.',
      'Q goes back to the main menu. Nothing here is for sale.',
    ];
  },
  onLine(input, ctx) {
    try {
      const line = normalizeLine(input);
      const head = line.toUpperCase();
      if (head === 'Q' || head === 'QUIT') {
        ctx.go('menu');
        return;
      }
      if (/^\d{1,6}$/.test(line)) {
        const n = Number(line);
        const entry = getCatalogue().find((e) => e.id === n);
        if (entry !== undefined) {
          beginCeremony(ctx.session, entry);
          ctx.go('file-ceremony');
          return;
        }
        say(ctx, 'No such file on my shelves. I checked twice.');
      } else {
        say(ctx, 'Pick a number off the list, or Q to leave.');
      }
      ctx.refresh();
    } catch {
      try {
        ctx.io.write(`\n${IN_WORLD_ERROR}\n\n`);
      } catch {
        // The router's guard has the last word.
      }
    }
  },
};

// ---------------------------------------------------------------------------
// BaudCeremony

interface Ceremony {
  entry: FileEntry;
  step: number;
  timer: ReturnType<typeof setInterval> | null;
  ctx: ScreenCtx | null;
}

const ceremonies = new WeakMap<Session, Ceremony>();

/** Stop any ceremony for this session. Safe to call at any time. */
export function cancelCeremony(session: Session): void {
  const c = ceremonies.get(session);
  if (c === undefined) return;
  if (c.timer !== null) clearInterval(c.timer);
  c.timer = null;
  ceremonies.delete(session);
}

export function beginCeremony(session: Session, entry: FileEntry): void {
  cancelCeremony(session);
  ceremonies.set(session, { entry, step: 0, timer: null, ctx: null });
}

/** Is a ceremony (possibly with a live timer) held for this session? */
export function ceremonyActive(session: Session): boolean {
  return ceremonies.has(session);
}

function barFor(c: Ceremony): string {
  const percent = Math.floor((100 * c.step) / STEPS);
  const bytes = Math.min(Math.floor((c.entry.bytes * c.step) / STEPS), c.entry.bytes);
  return formatProgress(percent, bytes);
}

/** Advance one step. Cancels itself when the caller has left or a write fails. */
export function ceremonyTick(session: Session): void {
  const c = ceremonies.get(session);
  if (c === undefined) return;
  const ctx = c.ctx;
  if (ctx === null || session.screen !== 'file-ceremony') {
    cancelCeremony(session);
    return;
  }
  try {
    c.step = Math.min(c.step + 1, STEPS);
    ctx.io.write(`\r\x1b[K${barFor(c)}`);
    if (c.step < STEPS) return;
    const entry = c.entry;
    cancelCeremony(session);
    const text = clip(`Transfer complete. Click here to fetch ${plain(entry.displayName)}.`, 78);
    const url = `/files/${encodeURIComponent(entry.realName)}`;
    ctx.io.write(`\n${C.green}\x1b]8;;${url}\x07${text}\x1b]8;;\x07${C.reset}\n`);
    ctx.io.write('Handle it with care. It is older than you are. Mostly.\n');
    ctx.go('files');
  } catch {
    cancelCeremony(session);
    // Do not leave the session parked on a screen that has no state.
    try {
      if (session.screen === 'file-ceremony') ctx.go('files');
    } catch {
      // Nothing more to do.
    }
  }
}

export const fileCeremonyScreen: Screen = {
  id: 'file-ceremony',
  render(session) {
    const c = ceremonies.get(session);
    if (c === undefined) return '';
    const name = clip(plain(c.entry.displayName), 30);
    return [
      '',
      `Sending ${name} at 2400 baud. Do not touch the phone.`,
      barFor(c),
    ].join('\n');
  },
  help() {
    return ['A transfer is in progress. Patience is the whole point.'];
  },
  onEnter(ctx) {
    try {
      const c = ceremonies.get(ctx.session);
      if (c === undefined) {
        ctx.go('files');
        return;
      }
      c.ctx = ctx;
      if (c.timer !== null) return;
      const session = ctx.session;
      c.timer = setInterval(() => ceremonyTick(session), CEREMONY_MS / STEPS);
      c.timer.unref();
    } catch {
      cancelCeremony(ctx.session);
    }
  },
  onLine(_input, ctx) {
    try {
      say(ctx, 'Transfer in progress. Hold your horses.');
    } catch {
      // Nothing to say.
    }
  },
};
