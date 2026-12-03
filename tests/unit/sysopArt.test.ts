// ANSI header generator and full bulletin (sysop-agent task 5; REQ-4.1).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  GLYPH_CHARS,
  GLYPH_HEIGHT,
  GLYPH_WIDTH,
  MAX_HEADER_CHARS,
  renderBlockText,
  renderHeader,
} from '../../src/sysop/art.js';
import { SIGNOFF, composeBulletin, composeBulletinBody } from '../../src/sysop/compose.js';
import { sanitizeBody } from '../../src/util/render.js';

const DEC2 = Date.UTC(2026, 11, 2);
const CONTROL = /[\x00-\x09\x0b-\x1f\x7f-\x9f\x1b]/;

test('every supported character renders seven rows of five columns, ink included', () => {
  assert.ok(GLYPH_CHARS.length >= 36);
  for (const ch of GLYPH_CHARS) {
    const rows = renderBlockText(ch);
    assert.equal(rows.length, GLYPH_HEIGHT, ch);
    for (const r of rows) assert.ok(r.length <= GLYPH_WIDTH, `${ch}: ${r.length}`);
    if (ch !== ' ') assert.ok(rows.some((r) => r.includes('█')), `${ch} has ink`);
  }
});

test('letters are distinct from each other', () => {
  const seen = new Map<string, string>();
  for (const ch of GLYPH_CHARS) {
    if (ch === ' ') continue;
    const key = renderBlockText(ch).join('|');
    assert.equal(seen.get(key), undefined, `${ch} duplicates ${seen.get(key)}`);
    seen.set(key, ch);
  }
});

test('lowercase renders as uppercase; unknown characters become a question mark', () => {
  assert.deepEqual(renderBlockText('bulletin'), renderBlockText('BULLETIN'));
  assert.deepEqual(renderBlockText('~'), renderBlockText('?'));
  assert.deepEqual(renderBlockText('é'), renderBlockText('?'));
});

test('header is at most 80 columns for any input, however long', () => {
  for (const text of ['', 'BULLETIN', 'GHOSTLINE BBS NIGHTLY', 'W'.repeat(500), '😀'.repeat(40), '\x1b[31m\n\t']) {
    const lines = renderHeader(text, DEC2);
    assert.equal(lines.length, GLYPH_HEIGHT + 1);
    for (const l of lines) assert.ok([...l].length <= 80, `${text.slice(0, 10)}: ${[...l].length}`);
  }
  const widest = renderBlockText('W'.repeat(500))[3] ?? '';
  assert.equal([...widest].length <= 80, true);
  assert.equal(MAX_HEADER_CHARS, 13);
});

test('header embeds the date as MM/DD/YY; a bad date does not throw', () => {
  assert.ok(renderHeader('BULLETIN', DEC2).join('\n').includes(' 12/02/26 '));
  assert.ok(renderHeader('BULLETIN', Date.UTC(1993, 9, 31)).join('\n').includes(' 10/31/93 '));
  assert.ok(renderHeader('BULLETIN', Number.NaN).join('\n').includes(' 00/00/00 '));
});

test('header is deterministic and carries no control characters', () => {
  assert.deepEqual(renderHeader('BULLETIN', DEC2), renderHeader('BULLETIN', DEC2));
  assert.ok(!CONTROL.test(renderHeader('BULLETIN', DEC2).join('\n')));
});

test('exact block letters for a known glyph', () => {
  assert.deepEqual(renderBlockText('A'), [' ███', '█   █', '█   █', '█████', '█   █', '█   █', '█   █']);
});

const DAY = {
  dateKey: '2026-12-02',
  postsByBoard: [{ board: 'General', count: 3 }],
  newCallers: 1,
  topScores: [{ handle: 'zerocool', score: 450 }],
};

test('composeBulletin: header, then prose, then sign-off; 80 columns; no controls', () => {
  const text = composeBulletin(DAY);
  const lines = text.split('\n');
  assert.ok(lines[0]?.includes('█'));
  assert.ok(text.includes(' 12/02/26 '), 'header carries the previous day date');
  assert.ok(text.includes(composeBulletinBody(DAY)));
  assert.ok(text.endsWith(SIGNOFF));
  for (const l of lines) assert.ok([...l].length <= 80, l);
  assert.ok(!CONTROL.test(text));
  assert.equal(composeBulletin(DAY), composeBulletin(structuredClone(DAY)));
});

test('a stored bulletin renders on the boards with its art intact and within 80 columns', () => {
  const stored = composeBulletin(DAY);
  const shown = sanitizeBody(stored);
  const art = stored.split('\n').slice(0, GLYPH_HEIGHT);
  assert.deepEqual(shown.slice(0, GLYPH_HEIGHT), art, 'block letters keep their spacing');
  for (const l of shown) assert.ok(l.length <= 80);
});

test('quiet-day bulletin also carries the header', () => {
  const text = composeBulletin({ dateKey: '2026-12-02', postsByBoard: [], newCallers: 0, topScores: [] });
  assert.ok(text.includes('█') && text.includes(' 12/02/26 ') && text.endsWith(SIGNOFF));
});
