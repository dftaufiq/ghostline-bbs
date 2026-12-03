// Word-list matcher (sysop-agent task 2; REQ-3.1). Pure: no database, no
// clock. Case-insensitive, whole-word matching, so "class" never trips
// on "ass"-style fragments. The list itself is loaded from SQLite by the
// caller (src/data/wordList.ts).

export interface Violation {
  /** The listed word that matched, exactly as it appears in the list. */
  word: string;
  /** Index of the match in the text that was searched. */
  index: number;
}

const REGEX_SPECIALS = /[.*+?^${}()|[\]\\]/g;

function escapeRegex(s: string): string {
  return s.replace(REGEX_SPECIALS, '\\$&');
}

/** Letters, digits, and underscore join a word; anything else ends it. */
function wordRegex(word: string): RegExp {
  return new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRegex(word)}(?![\\p{L}\\p{N}_])`, 'iu');
}

/**
 * First violation in `text`: the earliest match by position, ties broken
 * by list order. Blank list entries are ignored. Total on any input.
 */
export function findViolation(text: string, words: readonly string[]): Violation | null {
  if (typeof text !== 'string' || text.length === 0) return null;
  let best: Violation | null = null;
  for (const raw of words) {
    if (typeof raw !== 'string') continue;
    const word = raw.trim();
    if (word.length === 0) continue;
    const m = wordRegex(word).exec(text);
    if (m !== null && (best === null || m.index < best.index)) {
      best = { word: raw, index: m.index };
    }
  }
  return best;
}

/** Subject and body are checked together; subject comes first. */
export function findContentViolation(
  subject: string,
  body: string,
  words: readonly string[],
): Violation | null {
  return findViolation(`${subject}\n${body}`, words);
}
