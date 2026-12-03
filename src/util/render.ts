// Rendering utilities. Store UTC, render BBS-style at the edge (tech.md).

/** Zero-padded MM/DD/YY from epoch ms, UTC. */
export function fmtBbsDate(ts: number): string {
  const d = new Date(ts);
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const yy = String(d.getUTCFullYear() % 100).padStart(2, '0');
  return `${mm}/${dd}/${yy}`;
}

/** BBS-style clock: HH:MM, 24h, UTC. */
export function fmtBbsTime(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}

const ANSI_ESCAPE = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;

/** Strip ANSI escape sequences and other C0 controls (except \n, \r, \t). */
export function stripAnsi(text: string): string {
  return text
    .replace(ANSI_ESCAPE, '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '');
}

/** Hard-wrap a single logical line at `width` columns, preserving words. */
export function wrapLine(text: string, width = 80): string[] {
  const words = text.split(/\s+/).filter((w) => w.length > 0);
  if (words.length === 0) return [''];
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    // A single over-long word gets chopped; nothing escapes the 80 columns.
    let w = word;
    while (w.length > width) {
      const head = w.slice(0, width);
      if (current.length > 0) {
        lines.push(current);
        current = '';
      }
      lines.push(head);
      w = w.slice(width);
    }
    if (current.length === 0) {
      current = w;
    } else if (current.length + 1 + w.length <= width) {
      current += ' ' + w;
    } else {
      lines.push(current);
      current = w;
    }
  }
  if (current.length > 0 || lines.length === 0) lines.push(current);
  return lines;
}

/** Sanitize a stored text for terminal rendering: strip escapes, wrap at 80. */
export function sanitizeBody(text: string, width = 80): string[] {
  const clean = stripAnsi(text).replace(/\r\n?/g, '\n');
  const out: string[] = [];
  for (const line of clean.split('\n')) {
    if (line.trim().length === 0) {
      out.push('');
    } else if (line.length <= width) {
      // Already fits: keep it as written, so block-letter art and tables
      // keep their spacing. Tabs and non-ASCII separators become single spaces.
      out.push(line.replace(/[\t\u00a0\u2028\u2029]/g, ' ').trimEnd());
    } else {
      out.push(...wrapLine(line, width));
    }
  }
  return out;
}

/** Truncate a string to n columns with no ellipsis ceremony. */
export function trunc(text: string, n: number): string {
  return text.length <= n ? text : text.slice(0, n);
}

export function padRight(text: string, n: number): string {
  const t = trunc(text, n);
  return t + ' '.repeat(Math.max(0, n - t.length));
}
