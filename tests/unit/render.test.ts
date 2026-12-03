import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fmtBbsDate, sanitizeBody, stripAnsi, wrapLine } from '../../src/util/render.js';

test('fmtBbsDate renders MM/DD/YY zero-padded, UTC', () => {
  assert.equal(fmtBbsDate(Date.UTC(2026, 11, 2)), '12/02/26');
  assert.equal(fmtBbsDate(Date.UTC(1993, 9, 31)), '10/31/93');
});

test('fmtBbsDate handles leap day and year boundary', () => {
  assert.equal(fmtBbsDate(Date.UTC(2024, 1, 29)), '02/29/24');
  assert.equal(fmtBbsDate(Date.UTC(1999, 11, 31)), '12/31/99');
  assert.equal(fmtBbsDate(Date.UTC(2000, 0, 1)), '01/01/00');
});

test('stripAnsi removes escape sequences and controls', () => {
  const dirty = '\x1b[31mred\x1b[0m plain\x07\x00 end';
  const clean = stripAnsi(dirty);
  assert.ok(!clean.includes('\x1b'));
  assert.ok(!clean.includes('\x07'));
  assert.ok(clean.includes('red plain'));
});

test('wrapLine never exceeds the width', () => {
  const long = 'word '.repeat(100);
  for (const line of wrapLine(long, 80)) {
    assert.ok(line.length <= 80, `line too long: ${line.length}`);
  }
});

test('sanitizeBody strips escapes and wraps long lines', () => {
  const body = 'a\x1b[1mb\n' + 'x'.repeat(200);
  const lines = sanitizeBody(body);
  for (const line of lines) {
    assert.ok(line.length <= 80, `line too long: ${line.length}`);
    assert.ok(!line.includes('\x1b'));
  }
});

test('sanitizeBody keeps lines that already fit exactly as written', () => {
  const art = ['  ██  ██', ' ██    ██', '    ██', 'a  b   c'];
  assert.deepEqual(sanitizeBody(art.join('\n')), art);
  assert.deepEqual(sanitizeBody('tab\there   '), ['tab here']);
});

test('sanitizeBody still wraps a line that does not fit, and never exceeds the width', () => {
  const lines = sanitizeBody(`  ${'word '.repeat(40)}`);
  assert.ok(lines.length > 1);
  for (const l of lines) assert.ok(l.length <= 80);
});
