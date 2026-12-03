// Text composition (sysop-agent task 4; REQ-2.1, REQ-4.1, REQ-6.1).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  GREETING_POOL,
  PAGE_POOL,
  QUIET_POOL,
  SIGNOFF,
  bbsDate,
  cleanName,
  composeBulletinBody,
  composeGreeting,
  composeModerationNotice,
  composePageResponse,
  composeTitleNotice,
  dateKeyMs,
  poolIndex,
  type DayData,
} from '../../src/sysop/compose.js';
import { variantSeed } from '../../src/sysop/rules.js';

const LONG = 'W'.repeat(60);
const widest = (s: string): number => Math.max(...s.split('\n').map((l) => l.length));

test('pool sizes meet the spec minimums', () => {
  assert.ok(GREETING_POOL.length >= 5);
  assert.ok(PAGE_POOL.length >= 4);
  assert.ok(QUIET_POOL.length >= 3);
});

test('every greeting names the caller, nudges, ends with the full sign-off', () => {
  for (let v = 0; v < GREETING_POOL.length; v++) {
    const text = composeGreeting('Mortis', v);
    assert.ok(text.includes('Mortis'), `variant ${v}`);
    assert.ok(text.endsWith(SIGNOFF), `variant ${v}`);
    assert.ok(/board|Messages|Helpdesk|General/i.test(text), `variant ${v} nudges the boards`);
    assert.ok(/door|Crypt/i.test(text), `variant ${v} nudges the door game`);
    assert.ok(widest(text) <= 80, `variant ${v} width`);
    assert.ok(!/[\x00-\x09\x0b-\x1f\x7f]/.test(text));
  }
});

test('variants are distinct, deterministic, and chosen by handle + minute', () => {
  const all = new Set(GREETING_POOL.map((_, v) => composeGreeting('Mortis', v)));
  assert.equal(all.size, GREETING_POOL.length);
  assert.equal(composeGreeting('Mortis', 3), composeGreeting('Mortis', 3));
  const at = Date.UTC(2026, 11, 3, 12, 0);
  assert.equal(
    composeGreeting('Mortis', variantSeed('Mortis', at)),
    composeGreeting('Mortis', variantSeed('Mortis', at + 1000)),
    'same minute, same greeting',
  );
  const seen = new Set<string>();
  for (let m = 0; m < GREETING_POOL.length; m++) {
    seen.add(composeGreeting('Mortis', variantSeed('Mortis', at + m * 60_000)));
  }
  assert.equal(seen.size, GREETING_POOL.length, 'consecutive minutes walk the whole pool');
});

test('poolIndex is total on odd seeds', () => {
  for (const s of [0, -7, 1.9, Number.NaN, Infinity, -Infinity, 2 ** 40]) {
    const i = poolIndex(5, s);
    assert.ok(Number.isInteger(i) && i >= 0 && i < 5, String(s));
  }
  assert.equal(poolIndex(0, 3), 0);
});

test('greeting survives a hostile or enormous handle', () => {
  const text = composeGreeting(`\x1b[31m${LONG}\n\x07evil`, 0);
  assert.ok(widest(text) <= 80);
  assert.ok(!text.includes('\x1b') && !text.includes('\x07'));
  assert.ok(composeGreeting('', 0).includes('caller'));
});

test('page responses are single short lines that fit beside the party-line tag', () => {
  for (let v = 0; v < PAGE_POOL.length; v++) {
    const line = composePageResponse('M'.repeat(24), v);
    assert.ok(!line.includes('\n'));
    assert.ok(line.length <= 80 - 'The SysOp | '.length, `variant ${v}: ${line.length}`);
    assert.ok(!line.includes(SIGNOFF));
  }
  assert.equal(composePageResponse('a', 1), composePageResponse('a', 1));
});

test('moderation notice is short and firm', () => {
  const t = composeModerationNotice('post', 'bruh', 'General');
  assert.ok(t.includes('removed') && t.includes('"bruh"') && t.includes('General'));
  assert.ok(t.includes('Neither is the post'));
  assert.ok(composeModerationNotice('reply', 'x', 'G').includes('Neither is the reply'));
  assert.ok(widest(composeModerationNotice('post', LONG, LONG)) <= 80);
});

test('title notice carries the ceremony, the title, the citation, the sign-off', () => {
  const t = composeTitleNotice('Mortis', 'Tenured Revenant', 'for three escapes');
  const flat = t.replace(/\s+/g, ' ');
  assert.ok(flat.includes('Mortis') && flat.includes('Tenured Revenant') && flat.includes('for three escapes'));
  assert.ok(t.endsWith(SIGNOFF));
  assert.ok(widest(t) <= 80);
});

const DAY: DayData = {
  dateKey: '2026-12-02',
  postsByBoard: [
    { board: 'General', count: 3 },
    { board: 'Tech Graveyard', count: 1 },
    { board: 'Haunted Helpdesk', count: 0 },
  ],
  newCallers: 2,
  topScores: [
    { handle: 'zerocool', score: 450 },
    { handle: 'nightowl', score: 300 },
  ],
};

test('bulletin body: exact text for a fixed day', () => {
  assert.equal(
    composeBulletinBody(DAY),
    [
      'Here is how 12/02/26 went, for those who missed it.',
      '',
      'Posts: 4 messages. General 3, Tech Graveyard 1.',
      '',
      'New callers: 2. I have greeted each of them. It is the least a ghost can do.',
      '',
      'Top door scores: 1. zerocool 450, 2. nightowl 300.',
      '',
      SIGNOFF,
    ].join('\n'),
  );
});

test('bulletin body is deterministic', () => {
  assert.equal(composeBulletinBody(DAY), composeBulletinBody(structuredClone(DAY)));
});

test('quiet day: short bulletin in the SysOp register, every variant reachable', () => {
  const seen = new Set<string>();
  for (let d = 1; d <= 28; d++) {
    const key = `2026-11-${String(d).padStart(2, '0')}`;
    const t = composeBulletinBody({ dateKey: key, postsByBoard: [], newCallers: 0, topScores: [] });
    assert.ok(t.endsWith(SIGNOFF));
    assert.ok(QUIET_POOL.some((q) => t.replace(/\n/g, ' ').includes(q.slice(0, 20))), key);
    seen.add(t);
  }
  assert.equal(seen.size, QUIET_POOL.length);
});

test('singular wording and empty sections', () => {
  const t = composeBulletinBody({
    dateKey: '2026-12-02',
    postsByBoard: [{ board: 'General', count: 1 }],
    newCallers: 1,
    topScores: [],
  });
  assert.ok(t.includes('Posts: 1 message. General 1.'));
  assert.ok(t.includes('I have greeted them.'));
  assert.ok(t.includes('Nobody braved the Crypt'));
});

test('hostile day data: wrapped, sanitized, never throws', () => {
  const t = composeBulletinBody({
    dateKey: 'not-a-date',
    postsByBoard: Array.from({ length: 12 }, (_, i) => ({ board: `\x1b[1m${LONG}\n${i}`, count: i + 1 })),
    newCallers: Number.NaN,
    topScores: [{ handle: `\x07${LONG}`, score: -5 }, { handle: '', score: Infinity }],
  });
  assert.ok(widest(t) <= 80);
  assert.ok(!/[\x00-\x09\x0b-\x1f\x7f]/.test(t));
  assert.ok(t.includes('00/00/00'));
});

test('date helpers', () => {
  assert.equal(bbsDate('2026-12-02'), '12/02/26');
  assert.equal(bbsDate('2024-02-29'), '02/29/24');
  assert.equal(dateKeyMs('2026-02-30'), null);
  assert.equal(dateKeyMs('2026-12-02'), Date.UTC(2026, 11, 2));
  assert.equal(cleanName('a\tb\u202ec'), 'a b?c');
});
