// Chat text hygiene (party-line task 8; REQ-5.1): strip ANSI and
// control characters with the boards sanitizer, then cut at 500
// characters with an in-world ellipsis note. Total on any string.
import { stripAnsi } from '../util/render.js';

/** Longest message body shown on the line. */
export const MAX_CHAT_CHARS = 500;

/** Appended when a body was cut. The body itself never exceeds 500. */
export const FADE_NOTE = '… (the line fades)';

export interface CleanChat {
  /** Printable text, at most MAX_CHAT_CHARS characters, one line. */
  text: string;
  /** True when the original ran past the limit. */
  truncated: boolean;
}

/**
 * Reuse the boards render sanitizer for escapes and C0 controls, then
 * flatten what it keeps on purpose (\n \r \t) and drop C1 controls, so
 * a chat line is always exactly one printable row.
 */
export function sanitizeChat(input: string): string {
  if (typeof input !== 'string') return '';
  return (
    stripAnsi(input)
      // eslint-disable-next-line no-control-regex
      .replace(/[\t\n\r\x80-\x9f]/g, ' ')
      .trim()
  );
}

/** Sanitize, then cut to the display limit. */
export function cleanChat(input: string): CleanChat {
  const clean = sanitizeChat(input);
  if (clean.length <= MAX_CHAT_CHARS) return { text: clean, truncated: false };
  return { text: clean.slice(0, MAX_CHAT_CHARS).trimEnd(), truncated: true };
}

/** The display form: clean body plus the fade note when cut. */
export function chatBody(input: string): string {
  const { text, truncated } = cleanChat(input);
  return truncated ? `${text}${FADE_NOTE}` : text;
}
