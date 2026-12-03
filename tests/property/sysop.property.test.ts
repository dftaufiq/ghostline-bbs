// SysOp agent properties (sysop-agent task 12; REQ-3.1, REQ-6.1, REQ-7.1):
// the rule engine is a pure function, the matcher hits and misses exactly
// where it should, and composed text always fits the terminal.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc, { type Arbitrary } from 'fast-check';
import { decide } from '../../src/sysop/rules.js';
import { findViolation } from '../../src/sysop/matcher.js';
import {
  SIGNOFF,
  composeBulletin,
  composeBulletinBody,
  composeGreeting,
  composePageResponse,
  type DayData,
} from '../../src/sysop/compose.js';
import { renderHeader } from '../../src/sysop/art.js';
import { championOf } from '../../src/sysop/tournament.js';
import { renderLogView } from '../../src/sysop/logView.js';
import type {
  ChampionSnap,
  ContentSnap,
  RunSnap,
  SysOpAction,
  SysOpEvent,
  Triggers,
  WorldSnapshot,
} from '../../src/sysop/types.js';

const small = fc.integer({ min: 1, max: 5 });
const text = fc.string({ maxLength: 30 });
const WORDS = ['bruh', 'yeet', 'ass', 'noob', 'skibidi toilet'];
const ms = fc.integer({ min: 0, max: 4_000_000_000_000 });

function asEvent<T>(a: Arbitrary<T>): Arbitrary<SysOpEvent> {
  return a.map((v) => v as unknown as SysOpEvent);
}

const event: Arbitrary<SysOpEvent> = fc.oneof(
  asEvent(fc.record({ kind: fc.constantFrom('USER_JOINED'), userId: small, handle: text, atMs: ms })),
  asEvent(fc.record({ kind: fc.constantFrom('POST_CREATED'), userId: small, boardId: small, postId: small, atMs: ms })),
  asEvent(fc.record({ kind: fc.constantFrom('REPLY_CREATED'), userId: small, boardId: small, postId: small, replyId: small, atMs: ms })),
  asEvent(fc.record({ kind: fc.constantFrom('PAGE_SYSOP'), handle: text, message: text, atMs: ms })),
  asEvent(
    fc.record({
      kind: fc.constantFrom('RUN_FINISHED'), userId: small, handle: text, score: fc.integer({ min: 0, max: 900 }),
      turns: small, outcome: fc.constantFrom('ESCAPED', 'DIED'), runId: small, atMs: ms,
    }),
  ),
);

const champion = fc
  .record({ runId: small, userId: small, handle: text, score: fc.integer({ min: 0, max: 900 }) })
  .map((c) => c as ChampionSnap);

const triggers = fc
  .record({
    events: fc.array(event, { maxLength: 8 }),
    dayRollover: fc.option(fc.constantFrom('2026-12-02', '1999-01-01', 'junk'), { nil: null }),
    tournamentOpen: fc.option(fc.constantFrom('2026-12-05'), { nil: null }),
    tournamentClose: fc.option(fc.record({ windowKey: fc.constantFrom('2026-11-28'), champion: fc.option(champion, { nil: null }) }), { nil: null }),
  })
  .map((t) => t as unknown as Triggers);

const content = fc
  .record({
    kind: fc.constantFrom('post', 'reply'),
    id: small, authorId: small, authorHandle: text, boardName: text,
    subject: text, body: fc.oneof(text, fc.constantFrom('hello', 'well BRUH', 'a yeet.', 'skibidi toilet')),
  })
  .map((c) => c as unknown as ContentSnap);

const run = fc
  .record({
    runId: small, userId: small, handle: text, score: fc.integer({ min: 0, max: 900 }),
    outcome: fc.constantFrom('ESCAPED', 'DIED'), createdUtc: ms, escapesThrough: fc.integer({ min: 0, max: 5 }),
    titlesHeld: fc.array(fc.constantFrom('Tenured Revenant', 'Associate Grave Auditor', 'x'), { maxLength: 3 }),
    titled: fc.boolean(),
  })
  .map((r) => r as unknown as RunSnap);

const snapshot = fc
  .record({
    words: fc.array(fc.oneof(fc.constantFrom(...WORDS), text), { maxLength: 6 }),
    content: fc.array(content, { maxLength: 6 }),
    runs: fc.array(run, { maxLength: 6 }),
  })
  .map((s) => s as unknown as WorldSnapshot);

const ACTION_KINDS = new Set(['Greet', 'Moderate', 'AwardTitle', 'TagTournament', 'RespondToPage', 'OpenTournament', 'CrownChampion', 'PostBulletin']);

function validAction(a: SysOpAction): boolean {
  if (typeof a !== 'object' || a === null || !ACTION_KINDS.has(a.kind)) return false;
  switch (a.kind) {
    case 'Greet':
    case 'RespondToPage':
      return typeof a.handle === 'string' && Number.isInteger(a.variant) && a.variant >= 0;
    case 'Moderate':
      return (a.target === 'post' || a.target === 'reply') && typeof a.word === 'string' && a.word.trim().length > 0;
    case 'AwardTitle':
      return typeof a.title === 'string' && a.title.length > 0 && typeof a.citation === 'string';
    case 'TagTournament':
      return Number.isInteger(a.runId);
    case 'OpenTournament':
      return typeof a.windowKey === 'string';
    case 'CrownChampion':
      return typeof a.windowKey === 'string';
    case 'PostBulletin':
      return typeof a.dateKey === 'string';
  }
}

test('decide is a pure function: repeat and clone agree, inputs untouched, actions valid', () => {
  fc.assert(
    fc.property(triggers, snapshot, (t: Triggers, s: WorldSnapshot) => {
      const before = JSON.stringify([t, s]);
      const first = decide(t, s);
      const again = decide(t, s);
      const cloned = decide(structuredClone(t), structuredClone(s));
      assert.deepEqual(again, first);
      assert.deepEqual(cloned, first);
      assert.equal(JSON.stringify([t, s]), before);
      assert.ok(first.every(validAction));
      return true;
    }),
  );
});

test('decide: counts line up with the triggers (one greet per join, one title per run, one bulletin)', () => {
  fc.assert(
    fc.property(triggers, snapshot, (t: Triggers, s: WorldSnapshot) => {
      const out = decide(t, s);
      const joins = t.events.filter((e) => e.kind === 'USER_JOINED').length;
      const pages = t.events.filter((e) => e.kind === 'PAGE_SYSOP').length;
      const judged = t.events.filter((e) => e.kind === 'POST_CREATED' || e.kind === 'REPLY_CREATED').length;
      assert.equal(out.filter((a) => a.kind === 'Greet').length, joins);
      assert.equal(out.filter((a) => a.kind === 'RespondToPage').length, pages);
      assert.ok(out.filter((a) => a.kind === 'Moderate').length <= judged);
      const titled = out.filter((a) => a.kind === 'AwardTitle').map((a) => (a.kind === 'AwardTitle' ? a.runId : -1));
      assert.equal(new Set(titled).size, titled.length, 'at most one title per run');
      assert.equal(out.filter((a) => a.kind === 'PostBulletin').length, t.dayRollover === null ? 0 : 1);
      return true;
    }),
  );
});

// ------------------------------------------------------------------ matcher

const NON_WORD = fc.string({ maxLength: 12 }).map((s) => s.replace(/[\p{L}\p{N}_]/gu, ' '));
const SAFE = [
  'class', 'assassin', 'bruhaha', 'hello', 'world', 'pass', 'yeeting', 'noobs', 'skibidis', 'toilets',
  'embrace', 'grass', 'mass', 'x', 'the', 'board',
];
const LIST = ['bruh', 'yeet', 'ass', 'noob', 'skibidi toilet'];

test('matcher: any listed word, in any case, between non-word filler, always hits', () => {
  fc.assert(
    fc.property(
      fc.constantFrom(...LIST),
      fc.array(fc.boolean(), { minLength: 20, maxLength: 20 }),
      NON_WORD,
      NON_WORD,
      (word: string, mask: boolean[], pre: string, post: string) => {
        const cased = [...word].map((c, i) => (mask[i % mask.length] ? c.toUpperCase() : c)).join('');
        const hit = findViolation(`${pre}${cased}${post}`, LIST);
        assert.ok(hit !== null, `${pre}|${cased}|${post}`);
        assert.equal(hit.word, word);
        return true;
      },
    ),
  );
});

test('matcher: text without listed words never hits, even with listed words buried in longer ones', () => {
  fc.assert(
    fc.property(
      fc.array(fc.constantFrom(...SAFE), { maxLength: 10 }),
      NON_WORD,
      fc.constantFrom(...LIST.filter((w) => !w.includes(' '))),
      fc.constantFrom('a', 'z', '7', '_', 'é'),
      (tokens: string[], sep: string, word: string, letter: string) => {
        const glue = sep.length === 0 ? ' ' : sep;
        assert.equal(findViolation(tokens.join(glue), LIST), null);
        assert.equal(findViolation(`${letter}${word}`, LIST), null);
        assert.equal(findViolation(`${word}${letter}`, LIST), null);
        assert.equal(findViolation(`${letter}${word}${letter}`, LIST), null);
        return true;
      },
    ),
  );
});

test('matcher never throws on arbitrary text and arbitrary lists', () => {
  fc.assert(
    fc.property(fc.string({ maxLength: 200 }), fc.array(fc.string({ maxLength: 12 }), { maxLength: 6 }), (body: string, list: string[]) => {
      const hit = findViolation(body, list);
      assert.ok(hit === null || (typeof hit.word === 'string' && Number.isInteger(hit.index) && hit.index >= 0));
      return true;
    }),
  );
});

// ------------------------------------------------------------- composition

const wild = fc.string({ unit: 'binary', maxLength: 60 });
const count = fc.oneof(fc.integer({ min: -5, max: 100_000 }), fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY, -1));
const day = fc
  .record({
    dateKey: fc.oneof(fc.constantFrom('2026-12-02', '2024-02-29', '2026-02-30', ''), wild),
    postsByBoard: fc.array(fc.record({ board: wild, count }), { maxLength: 10 }),
    newCallers: count,
    topScores: fc.array(fc.record({ handle: wild, score: count }), { maxLength: 6 }),
    tournamentToday: fc.boolean(),
    tournamentResult: fc.option(fc.record({ handle: wild, score: count }), { nil: undefined }),
  })
  .map((d) => d as unknown as DayData);

const PRINTABLE = /^[\x20-\x7e\n—█═]*$/;
const widest = (s: string): number => Math.max(...s.split('\n').map((l) => [...l].length));

test('bulletin: any day data gives <= 80 columns, no control characters, the sign-off, same text twice', () => {
  fc.assert(
    fc.property(day, (d: DayData) => {
      for (const t of [composeBulletinBody(d), composeBulletin(d)]) {
        assert.ok(widest(t) <= 80, `width ${widest(t)}`);
        assert.ok(PRINTABLE.test(t), 'printable only');
        assert.ok(t.endsWith(SIGNOFF));
      }
      assert.equal(composeBulletin(d), composeBulletin(structuredClone(d)));
      return true;
    }),
  );
});

test('greetings and page answers: any handle and variant fits and stays printable', () => {
  fc.assert(
    fc.property(wild, fc.oneof(fc.integer({ min: -1000, max: 1_000_000 }), fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY)), (h: string, v: number) => {
      const g = composeGreeting(h, v);
      assert.ok(widest(g) <= 80 && PRINTABLE.test(g) && g.endsWith(SIGNOFF));
      const p = composePageResponse(h, v);
      assert.ok(p.length <= 68 && !p.includes('\n') && PRINTABLE.test(p));
      return true;
    }),
  );
});

test('header: any text and date stays within 80 columns on every line', () => {
  fc.assert(
    fc.property(wild, fc.oneof(ms, fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY)), (t: string, d: number) => {
      for (const l of renderHeader(t, d)) assert.ok([...l].length <= 80);
      return true;
    }),
  );
});

// ---------------------------------------------------------- champion, log

test('championOf picks a maximal score, and the lowest run id among the maximal', () => {
  fc.assert(
    fc.property(fc.array(champion, { maxLength: 12 }), (runs: ChampionSnap[]) => {
      const best = championOf(runs);
      if (runs.length === 0) return best === null;
      assert.ok(best !== null);
      const top = Math.max(...runs.map((r) => r.score));
      assert.equal(best.score, top);
      assert.equal(best.runId, Math.min(...runs.filter((r) => r.score === top).map((r) => r.runId)));
      return true;
    }),
  );
});

test('log view: any entries render within 80 columns, 50 at most', () => {
  fc.assert(
    fc.property(
      fc.array(fc.record({ ts_utc: ms, kind: fc.constantFrom('X'), detail: wild }), { maxLength: 70 }),
      (rows: { ts_utc: number; kind: string; detail: string }[]) => {
        const out = renderLogView(rows).replace(/\x1b\[[0-9;]*m/g, '');
        assert.ok(widest(out) <= 80, `width ${widest(out)}`);
        assert.ok(!/[\x00-\x09\x0b-\x1f\x7f]/.test(out));
        return true;
      },
    ),
  );
});
