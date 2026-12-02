// Slash parser variants (party-line task 3; REQ-3.1, 3.2, 3.3).
import '../unit/env-first.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSlash } from '../../src/chat/commands.js';

test('/who parses bare', () => {
  assert.deepEqual(parseSlash('/who'), { kind: 'who' });
});

test('/WHO is case-insensitive', () => {
  assert.deepEqual(parseSlash('/WHO'), { kind: 'who' });
  assert.deepEqual(parseSlash('/Who'), { kind: 'who' });
});

test('leading spaces before the slash are tolerated', () => {
  assert.deepEqual(parseSlash('   /who'), { kind: 'who' });
  assert.deepEqual(parseSlash('\t/ME drifts'), { kind: 'me', action: 'drifts' });
});

test('/me parses the action', () => {
  assert.deepEqual(parseSlash('/me drifts through the wall'), {
    kind: 'me',
    action: 'drifts through the wall',
  });
});

test('/me with no action yields an empty action', () => {
  assert.deepEqual(parseSlash('/me'), { kind: 'me', action: '' });
  assert.deepEqual(parseSlash('/me   '), { kind: 'me', action: '' });
});

test('/page parses the message', () => {
  assert.deepEqual(parseSlash('/page the lights flicker on level 3'), {
    kind: 'page',
    message: 'the lights flicker on level 3',
  });
  assert.deepEqual(parseSlash('/PAGE help'), { kind: 'page', message: 'help' });
  assert.deepEqual(parseSlash('/page'), { kind: 'page', message: '' });
});

test('a slash line that is only / is unknown, not a crash', () => {
  const r = parseSlash('/');
  assert.equal(r.kind, 'unknown');
  if (r.kind === 'unknown') assert.equal(r.raw, '/');
});

test('unknown slash commands keep their raw form', () => {
  const r = parseSlash('/frobnicate 12');
  assert.equal(r.kind, 'unknown');
  if (r.kind === 'unknown') assert.equal(r.raw, '/frobnicate 12');
});

test('plain text passes through as-is (trimmed, control-free)', () => {
  assert.deepEqual(parseSlash('hello line'), { kind: 'plain', text: 'hello line' });
  assert.deepEqual(parseSlash('  spaces around  '), {
    kind: 'plain',
    text: 'spaces around',
  });
});

test('a word containing but not starting with / is plain', () => {
  assert.deepEqual(parseSlash('tcp/ip is fine here'), {
    kind: 'plain',
    text: 'tcp/ip is fine here',
  });
});

test('empty and whitespace-only lines are plain-empty', () => {
  assert.deepEqual(parseSlash(''), { kind: 'plain', text: '' });
  assert.deepEqual(parseSlash('   '), { kind: 'plain', text: '' });
});

test('control characters and ANSI escapes are scrubbed, never crash', () => {
  const r = parseSlash('/\x1b[31mme\x1b[0m haunts');
  assert.equal(r.kind, 'me');
  if (r.kind === 'me') assert.equal(r.action, 'haunts');
  const q = parseSlash('/who\x1b[31m');
  assert.deepEqual(q, { kind: 'who' });
  const s = parseSlash('/me\x07drifts');
  if (s.kind === 'me') assert.equal(s.action, 'drifts');
  else assert.fail('control char inside /me broke the parse');
});

test('/who with trailing junk still parses as who (args ignored)', () => {
  assert.deepEqual(parseSlash('/who all'), { kind: 'who' });
});

test('megabyte lines do not throw', () => {
  const big = '/me ' + 'x'.repeat(1_000_000);
  const r = parseSlash(big);
  assert.equal(r.kind, 'me');
  if (r.kind === 'me') assert.ok(r.action.length > 0);
});
