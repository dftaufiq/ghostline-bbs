// Parser robustness, property-based (party-line task 4; REQ-5.1):
// arbitrary strings never throw; the result is always a valid union
// member; slash lines that are not who/me/page are always `unknown`.
import '../unit/env-first.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { parseSlash } from '../../src/chat/commands.js';

const VALID_KINDS = new Set(['who', 'me', 'page', 'unknown', 'plain']);

const hostile = fc.oneof(
  fc.string({ maxLength: 2048 }),
  fc.string({ minLength: 1, maxLength: 64, unit: 'binary' }),
  fc.string({ minLength: 0, maxLength: 32, unit: 'grapheme' }),
  fc.constantFrom('', '/', '//', '///who', '/ ', ' /', '\x00', '\x1b[31m'),
  fc.stringMatching(/\/[A-Za-z]{1,12}( .*)?/),
  fc.stringMatching(/\/(me|page|who|WHO|Me) .{0,64}/),
);

test('parseSlash never throws and always returns a valid union member', () => {
  fc.assert(
    fc.property(hostile, (input) => {
      let result: unknown;
      try {
        result = parseSlash(input);
      } catch (err) {
        return false;
      }
      if (typeof result !== 'object' || result === null) return false;
      const kind = (result as { kind?: unknown }).kind;
      if (typeof kind !== 'string' || !VALID_KINDS.has(kind)) return false;
      // Plain lines keep a string text; unknowns keep a bounded raw.
      if (kind === 'plain') {
        return typeof (result as { text?: unknown }).text === 'string';
      }
      if (kind === 'unknown') {
        const raw = (result as { raw?: unknown }).raw;
        return typeof raw === 'string' && raw.length <= 200;
      }
      if (kind === 'me') {
        return typeof (result as { action?: unknown }).action === 'string';
      }
      if (kind === 'page') {
        return typeof (result as { message?: unknown }).message === 'string';
      }
      return true;
    }),
    { numRuns: 2000 },
  );
});

test('non-slash lines are always plain', () => {
  fc.assert(
    fc.property(
      fc
        .string({ minLength: 1, maxLength: 128 })
        .filter((s) => s.trim().length > 0 && !s.trimStart().startsWith('/')),
      (input) => {
        const r = parseSlash(input);
        return r.kind === 'plain';
      },
    ),
    { numRuns: 1000 },
  );
});

test('any slash word outside who/me/page is always unknown (REQ-3.3)', () => {
  fc.assert(
    fc.property(
      fc
        .stringMatching(/^[A-Za-z]{1,10}$/)
        .filter((w) => !['who', 'me', 'page'].includes(w.toLowerCase())),
      (word) => {
        const r = parseSlash(`/${word} some args`);
        if (r.kind !== 'unknown') return false;
        return r.raw.toLowerCase().startsWith(`/${word.toLowerCase()}`);
      },
    ),
    { numRuns: 1000 },
  );
});

test('valid slash words in any case always parse to their kind', () => {
  fc.assert(
    fc.property(
      fc.constantFrom('who', 'me', 'page'),
      fc.constantFrom('', 'x', 'Y', '  spaced  '),
      fc.option(fc.constantFrom(true), { nil: undefined }),
      (word, tail, upper) => {
        const w = upper ? word.toUpperCase() : word;
        const r = parseSlash(`/${w} ${tail}`);
        return r.kind === word;
      },
    ),
    { numRuns: 500 },
  );
});
