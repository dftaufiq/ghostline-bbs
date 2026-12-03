// ANSI-art header generator (sysop-agent task 5; REQ-4.1). Pure: a fixed
// 5x7 block-letter font in code, no figlet binary, no external files.
// Output is block characters and spaces only (no escape sequences), so it
// survives the boards' sanitizer and the "no control characters" rule.
import { fmtBbsDate } from '../util/render.js';

export const GLYPH_WIDTH = 5;
export const GLYPH_HEIGHT = 7;
/** Columns between glyphs. */
const GAP = 1;
const MAX_COLS = 80;
const FILL = '█';

/** Most characters that fit in 80 columns: n*5 + (n-1) <= 80. */
export const MAX_HEADER_CHARS = Math.floor((MAX_COLS + GAP) / (GLYPH_WIDTH + GAP));

const BLANK = ['.....', '.....', '.....', '.....', '.....', '.....', '.....'];

// '#' is ink, '.' is paper. Seven rows of five.
const FONT: Record<string, readonly string[]> = {
  A: ['.###.', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  B: ['####.', '#...#', '#...#', '####.', '#...#', '#...#', '####.'],
  C: ['.####', '#....', '#....', '#....', '#....', '#....', '.####'],
  D: ['####.', '#...#', '#...#', '#...#', '#...#', '#...#', '####.'],
  E: ['#####', '#....', '#....', '####.', '#....', '#....', '#####'],
  F: ['#####', '#....', '#....', '####.', '#....', '#....', '#....'],
  G: ['.####', '#....', '#....', '#..##', '#...#', '#...#', '.####'],
  H: ['#...#', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  I: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '#####'],
  J: ['..###', '...#.', '...#.', '...#.', '...#.', '#..#.', '.##..'],
  K: ['#...#', '#..#.', '#.#..', '##...', '#.#..', '#..#.', '#...#'],
  L: ['#....', '#....', '#....', '#....', '#....', '#....', '#####'],
  M: ['#...#', '##.##', '#.#.#', '#.#.#', '#...#', '#...#', '#...#'],
  N: ['#...#', '##..#', '#.#.#', '#..##', '#...#', '#...#', '#...#'],
  O: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  P: ['####.', '#...#', '#...#', '####.', '#....', '#....', '#....'],
  Q: ['.###.', '#...#', '#...#', '#...#', '#.#.#', '#..#.', '.##.#'],
  R: ['####.', '#...#', '#...#', '####.', '#.#..', '#..#.', '#...#'],
  S: ['.####', '#....', '#....', '.###.', '....#', '....#', '####.'],
  T: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '..#..'],
  U: ['#...#', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  V: ['#...#', '#...#', '#...#', '#...#', '#...#', '.#.#.', '..#..'],
  W: ['#...#', '#...#', '#...#', '#.#.#', '#.#.#', '##.##', '#...#'],
  X: ['#...#', '#...#', '.#.#.', '..#..', '.#.#.', '#...#', '#...#'],
  Y: ['#...#', '#...#', '.#.#.', '..#..', '..#..', '..#..', '..#..'],
  Z: ['#####', '....#', '...#.', '..#..', '.#...', '#....', '#####'],
  '0': ['.###.', '#...#', '#..##', '#.#.#', '##..#', '#...#', '.###.'],
  '1': ['..#..', '.##..', '..#..', '..#..', '..#..', '..#..', '.###.'],
  '2': ['.###.', '#...#', '....#', '...#.', '..#..', '.#...', '#####'],
  '3': ['####.', '....#', '....#', '.###.', '....#', '....#', '####.'],
  '4': ['...#.', '..##.', '.#.#.', '#..#.', '#####', '...#.', '...#.'],
  '5': ['#####', '#....', '####.', '....#', '....#', '#...#', '.###.'],
  '6': ['.###.', '#....', '#....', '####.', '#...#', '#...#', '.###.'],
  '7': ['#####', '....#', '...#.', '..#..', '.#...', '.#...', '.#...'],
  '8': ['.###.', '#...#', '#...#', '.###.', '#...#', '#...#', '.###.'],
  '9': ['.###.', '#...#', '#...#', '.####', '....#', '....#', '.###.'],
  ' ': BLANK,
  '/': ['....#', '....#', '...#.', '..#..', '.#...', '#....', '#....'],
  '-': ['.....', '.....', '.....', '#####', '.....', '.....', '.....'],
  '.': ['.....', '.....', '.....', '.....', '.....', '.....', '..#..'],
  '!': ['..#..', '..#..', '..#..', '..#..', '..#..', '.....', '..#..'],
  ':': ['.....', '..#..', '..#..', '.....', '..#..', '..#..', '.....'],
  '?': ['.###.', '#...#', '....#', '...#.', '..#..', '.....', '..#..'],
};

/** Characters with a glyph of their own; anything else renders as '?'. */
export const GLYPH_CHARS: readonly string[] = Object.keys(FONT);

function glyph(ch: string): readonly string[] {
  return FONT[ch] ?? FONT[ch.toUpperCase()] ?? FONT['?'] ?? BLANK;
}

/** The block letters alone, as rows (no date line). Rows have no trailing spaces. */
export function renderBlockText(text: string): string[] {
  const chars = [...(typeof text === 'string' ? text : '')].slice(0, MAX_HEADER_CHARS);
  const rows: string[] = [];
  for (let y = 0; y < GLYPH_HEIGHT; y++) {
    const row = chars
      .map((c) => (glyph(c)[y] ?? '.....').replaceAll('#', FILL).replaceAll('.', ' '))
      .join(' '.repeat(GAP));
    rows.push(row.trimEnd());
  }
  return rows;
}

/**
 * Block-letter header with the date (MM/DD/YY, UTC) embedded on a rule
 * line beneath. Every line is at most 80 columns. An invalid date renders
 * as 00/00/00 rather than throwing.
 */
export function renderHeader(text: string, dateMs: number): string[] {
  const rows = renderBlockText(text);
  const width = Math.max(24, ...rows.map((r) => r.length));
  const date = Number.isFinite(dateMs) ? fmtBbsDate(dateMs) : '00/00/00';
  const label = ` ${date} `;
  const side = Math.max(0, width - label.length);
  const left = Math.floor(side / 2);
  const rule = `${'═'.repeat(left)}${label}${'═'.repeat(side - left)}`;
  return [...rows, rule];
}
