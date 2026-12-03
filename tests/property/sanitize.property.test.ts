// Sanitize + truncate, property-based (party-line task 8; REQ-5.1):
// no control characters survive and the length bound always holds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import {
  FADE_NOTE,
  MAX_CHAT_CHARS,
  chatBody,
  cleanChat,
} from '../../src/chat/sanitize.js';

const CONTROLS = /[\x00-\x1f\x7f-\x9f]/;

const hostile = fc.oneof(
  fc.string({ maxLength: 2048 }),
  fc.string({ unit: 'binary', maxLength: 2048 }),
  fc.array(fc.constantFrom('\x1b[31m', '\x1b[2J', '\x1b', '\n', '\r', '\t', '\x00', '\x9b', 'hi ', '/', 'é'), {
    maxLength: 300,
  }).map((a) => a.join('')),
  fc.integer({ min: 400, max: 5000 }).map((n) => 'a'.repeat(n)),
);

test('cleaned text has no control characters and never exceeds 500', () => {
  fc.assert(
    fc.property(hostile, (s: string) => {
      const { text } = cleanChat(s);
      assert.ok(text.length <= MAX_CHAT_CHARS);
      assert.ok(!CONTROLS.test(text));
      return true;
    }),
  );
});

test('display form stays within 500 plus the fade note, with no controls', () => {
  fc.assert(
    fc.property(hostile, (s: string) => {
      const body = chatBody(s);
      assert.ok(body.length <= MAX_CHAT_CHARS + FADE_NOTE.length);
      assert.ok(!CONTROLS.test(body));
      return true;
    }),
  );
});

test('the fade note appears exactly when the clean text was cut', () => {
  fc.assert(
    fc.property(hostile, (s: string) => {
      const { truncated } = cleanChat(s);
      assert.equal(chatBody(s).endsWith(FADE_NOTE), truncated);
      return true;
    }),
  );
});
