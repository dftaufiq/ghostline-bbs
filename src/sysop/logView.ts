// The SysOp log view (sysop-agent task 10; REQ-7.1): the most recent 50
// entries, newest last, 80 columns, in-world phrasing throughout. Rendering
// is pure over the rows it is given; the screen reads them from SQLite.
import { C, hr } from '../util/ansi.js';
import { fmtBbsDate, fmtBbsTime, stripAnsi, wrapLine } from '../util/render.js';
import type { LogLine } from '../data/sysopLog.js';

export const LOG_VIEW_LIMIT = 50;

const STAMP_COLS = 'MM/DD/YY HH:MM'.length;
const INDENT = STAMP_COLS + 1;
const DETAIL_COLS = 79 - INDENT;

export const EMPTY_LOG = 'The logbook is blank. Even I find that unsettling.';

/** Remove controls and any machine-sounding wording before a line is shown. */
function inWorld(detail: string): string {
  return stripAnsi(String(detail))
    .replace(/\p{C}/gu, ' ')
    .replace(/\(socket error\)/g, '(the line went dead)');
}

/** Rows arrive newest first (as recentLog returns them); the view flips them. */
export function renderLogView(rowsNewestFirst: readonly LogLine[]): string {
  const rows = rowsNewestFirst.slice(0, LOG_VIEW_LIMIT).reverse();
  const body: string[] = [];
  if (rows.length === 0) {
    body.push(EMPTY_LOG);
  }
  for (const r of rows) {
    const stamp = `${fmtBbsDate(r.ts_utc)} ${fmtBbsTime(r.ts_utc)}`;
    const [first = '', ...rest] = wrapLine(inWorld(r.detail), DETAIL_COLS);
    body.push(`${C.dim}${stamp}${C.reset} ${first}`);
    for (const more of rest) body.push(`${' '.repeat(INDENT)}${more}`);
  }
  return [
    hr('='),
    `${C.bright}THE SYSOP LOG${C.reset}  ${C.dim}everything I do, in the order I did it${C.reset}`,
    hr('='),
    ...body,
    '',
    `${C.dim}Press Enter or MENU to return.${C.reset} `,
  ].join('\n');
}
