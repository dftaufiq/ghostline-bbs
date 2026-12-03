// Chat sanitize + truncate (party-line task 8; REQ-5.1).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FADE_NOTE,
  MAX_CHAT_CHARS,
  chatBody,
  cleanChat,
  sanitizeChat,
} from '../../src/chat/sanitize.js';

test('ANSI escapes and control characters are stripped', () => {
  assert.equal(sanitizeChat('\x1b[31mred\x1b[0m alert\x07'), 'red alert');
  assert.equal(sanitizeChat('a\x00b\x1bc\x7fd'), 'abcd');
});

test('newlines, tabs, and C1 controls flatten to a single row', () => {
  assert.equal(sanitizeChat('one\ntwo\r\nthree\tfour'), 'one two  three four');
  assert.ok(!/[\x80-\x9f]/.test(sanitizeChat('a\x85b\x9bc')));
});

test('short text passes untouched and is not marked truncated', () => {
  assert.deepEqual(cleanChat('hello line'), { text: 'hello line', truncated: false });
  assert.equal(chatBody('hello line'), 'hello line');
});

test('exactly 500 characters is not cut; 501 is', () => {
  assert.equal(cleanChat('x'.repeat(MAX_CHAT_CHARS)).truncated, false);
  const cut = cleanChat('x'.repeat(MAX_CHAT_CHARS + 1));
  assert.equal(cut.truncated, true);
  assert.equal(cut.text.length, MAX_CHAT_CHARS);
});

test('a cut body carries the in-world fade note', () => {
  const body = chatBody('y'.repeat(2000));
  assert.ok(body.endsWith(FADE_NOTE));
  assert.equal(body.length, MAX_CHAT_CHARS + FADE_NOTE.length);
});

test('a megabyte line is handled', () => {
  const body = chatBody('z'.repeat(1_000_000));
  assert.equal(body.length, MAX_CHAT_CHARS + FADE_NOTE.length);
});

test('non-string input yields an empty line, not a throw', () => {
  assert.equal(sanitizeChat(undefined as unknown as string), '');
});
