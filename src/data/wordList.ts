// Moderation word list, read from SQLite on each use so operators can
// extend it with a plain INSERT (sysop-agent REQ-3.1).
import type { Db } from './db.js';

/** Words in id order. A failed read yields an empty list (no moderation). */
export function loadWordList(db: Db): string[] {
  try {
    return (db.prepare('SELECT word FROM word_list ORDER BY id').all() as { word: string }[]).map(
      (r) => r.word,
    );
  } catch {
    return [];
  }
}
