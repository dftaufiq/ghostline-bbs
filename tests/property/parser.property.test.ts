// Property-based tests for the pure parser and the frame decoder
// (terminal-session task 5; REQ-3.1, REQ-3.2).
// Core property: arbitrary input never throws and always yields a
// well-formed result; unknown commands classify as {kind:'unknown'}.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { parseLine, isHotkey, normalizeLine } from '../../src/session/parser.js';
import { decodeFrame } from '../../src/session/protocol.js';
import type { ScreenId } from '../../src/types.js';

const SCREEN_IDS: ScreenId[] = [
  'menu',
  'login-info',
  'caller-log',
  'board-list',
  'board-index',
  'thread-view',
  'compose-post',
  'compose-reply',
  'chat',
];

const arbitraryScreen = fc.constantFrom<ScreenId>(...SCREEN_IDS);

/** Anything the wire can carry, including controls and unicode. */
const hostileString = fc.string({ maxLength: 4096 });

/** Long inputs: the parser must stay total at scale too. */
const hugeString = fc.string({ minLength: 0, maxLength: 100_000 });

/** Exactly one character, any code point. */
const oneChar = fc.string({ minLength: 1, maxLength: 1 });

function isParseResult(v: unknown): boolean {
  if (typeof v !== 'object' || v === null) return false;
  const r = v as { kind?: unknown };
  if (r.kind === 'empty') return true;
  if (r.kind === 'unknown') return typeof (v as { raw?: unknown }).raw === 'string';
  if (r.kind === 'command') {
    const c = v as { name?: unknown; args?: unknown };
    return typeof c.name === 'string' && typeof c.args === 'string';
  }
  return false;
}

test('parseLine never throws on arbitrary input, always a valid result', () => {
  fc.assert(
    fc.property(hostileString, arbitraryScreen, (input: string, screen: ScreenId) => {
      const result = parseLine(input, screen);
      assert.ok(isParseResult(result));
      return true;
    }),
  );
});

test('parseLine never throws on very long input', () => {
  fc.assert(
    fc.property(hugeString, (input: string) => {
      const result = parseLine(input, 'menu');
      assert.ok(isParseResult(result));
      return true;
    }),
  );
});

test('unknown input classifies as unknown, never a crash', () => {
  fc.assert(
    fc.property(hostileString, arbitraryScreen, (input: string, screen: ScreenId) => {
      const result = parseLine(input, screen);
      if (result.kind === 'unknown') {
        assert.ok(result.raw.length > 0);
        assert.ok(result.raw.length <= 256);
      }
      assert.ok(isParseResult(result));
      return true;
    }),
  );
});

test('a word that is not a known command parses as unknown', () => {
  const words = fc.string({ minLength: 1, maxLength: 64 }).filter(
    (w) =>
      w.trim().length > 0 &&
      !/^(help|bye|menu|boards|chat|door|files|info|log|who|scores|q|quit|post|next|n|prev|p|reply|r|abort|send)$/i.test(
        w.trim(),
      ),
  );
  fc.assert(
    fc.property(words, (word: string) => {
      const result = parseLine(word, 'menu');
      assert.equal(result.kind, 'unknown');
      return true;
    }),
  );
});

test('normalizeLine is total, bounded, and control-free', () => {
  fc.assert(
    fc.property(hostileString, (input: string) => {
      const out = normalizeLine(input);
      assert.ok(typeof out === 'string');
      assert.ok(out.length <= 256);
      // eslint-disable-next-line no-control-regex
      assert.ok(!/[\x00-\x1f\x7f]/.test(out));
      return true;
    }),
  );
});

test('isHotkey never throws and answers boolean', () => {
  fc.assert(
    fc.property(oneChar, arbitraryScreen, (ch: string, screen: ScreenId) => {
      const r = isHotkey(ch, screen);
      assert.ok(typeof r === 'boolean');
      return true;
    }),
  );
});

test('isHotkey only fires for exactly one menu key on the menu', () => {
  fc.assert(
    fc.property(
      fc.string({ minLength: 0, maxLength: 4 }),
      arbitraryScreen,
      (s: string, screen: ScreenId) => {
        const hot = isHotkey(s, screen);
        if (hot) {
          assert.equal(screen, 'menu');
          assert.equal(s.length, 1);
          assert.ok('MCDFHLGB'.includes(s.toUpperCase()));
        }
        return true;
      },
    ),
  );
});

// Frame-level robustness: the "arbitrary input" property applies at the
// frame level too (design, testing strategy).
test('decodeFrame never throws on arbitrary raw strings', () => {
  fc.assert(
    fc.property(hostileString, (raw: string) => {
      const r = decodeFrame(raw);
      assert.equal(typeof r.ok, 'boolean');
      return true;
    }),
  );
});

test('decodeFrame never throws on arbitrary JSON values', () => {
  fc.assert(
    fc.property(fc.anything(), (raw: unknown) => {
      const r = decodeFrame(raw);
      assert.equal(typeof r.ok, 'boolean');
      if (r.ok) {
        assert.ok(['line', 'key', 'auth'].includes(r.frame.mode));
      }
      return true;
    }),
  );
});

test('well-formed line frames decode successfully', () => {
  fc.assert(
    fc.property(fc.string(), fc.string(), (a: string, b: string) => {
      const r = decodeFrame(JSON.stringify({ mode: 'line', text: a + b }));
      assert.ok(r.ok);
      return true;
    }),
  );
});
