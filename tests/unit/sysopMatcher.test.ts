// Word-list matcher (sysop-agent task 2; REQ-3.1).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findContentViolation, findViolation } from '../../src/sysop/matcher.js';
import { openDatabase } from '../../src/data/db.js';
import { loadWordList } from '../../src/data/wordList.js';

const LIST = ['bruh', 'ass', 'yeet'];

test('matches case-insensitively and reports the listed word', () => {
  assert.deepEqual(findViolation('well BrUh, that happened', LIST), { word: 'bruh', index: 5 });
});

test('whole words only: fragments inside longer words do not match', () => {
  for (const clean of ['class', 'assassin', 'bruhaha', 'ayeeted', 'pass_ass', 'ass1']) {
    assert.equal(findViolation(clean, LIST), null, clean);
  }
});

test('punctuation, spaces, line ends and string edges are boundaries', () => {
  for (const hit of ['bruh', '(bruh)', 'oh, bruh.', 'no\nbruh\nyes', 'yeet!', '"ass"', 'x-ass-y']) {
    assert.ok(findViolation(hit, LIST) !== null, hit);
  }
});

test('unicode letters count as word characters', () => {
  assert.equal(findViolation('ébruh', LIST), null);
  assert.equal(findViolation('bruhé', LIST), null);
});

test('the earliest match wins; list order breaks ties', () => {
  assert.equal(findViolation('yeet and bruh', LIST)?.word, 'yeet');
  assert.equal(findViolation('bruh', ['bruh', 'bruh'])?.word, 'bruh');
});

test('regex specials in list entries are literal, blanks and junk are ignored', () => {
  assert.ok(findViolation('say a.b now', ['a.b']) !== null);
  assert.equal(findViolation('say axb now', ['a.b']), null);
  assert.equal(findViolation('anything', ['', '   ', '(', '[']), null);
  assert.equal(findViolation('anything', []), null);
  assert.equal(findViolation('', LIST), null);
});

test('multi-word entries match as a phrase', () => {
  assert.ok(findViolation('this is so skibidi toilet', ['skibidi toilet']) !== null);
  assert.equal(findViolation('skibidi', ['skibidi toilet']), null);
});

test('subject and body are checked together', () => {
  assert.equal(findContentViolation('Bruh', 'clean', LIST)?.word, 'bruh');
  assert.equal(findContentViolation('Clean', 'a yeet in the body', LIST)?.word, 'yeet');
  assert.equal(findContentViolation('Clean', 'all clean here', LIST), null);
});

test('the seeded list loads from SQLite and extends without code changes', () => {
  const db = openDatabase(':memory:');
  const words = loadWordList(db);
  assert.ok(words.includes('bruh'));
  assert.equal(findViolation('so cringe', words)?.word, 'cringe');
  assert.equal(findViolation('so gnarly', words), null);
  db.prepare('INSERT INTO word_list (word) VALUES (?)').run('gnarly');
  assert.equal(findViolation('so gnarly', loadWordList(db))?.word, 'gnarly');
});
