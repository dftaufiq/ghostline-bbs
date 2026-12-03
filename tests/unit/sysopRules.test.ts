// Rule engine (sysop-agent task 3; REQ-1.1, REQ-2.1, REQ-3.1, REQ-5.1).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decide, inTournamentWindow, variantSeed } from '../../src/sysop/rules.js';
import type { RunSnap, SysOpEvent, Triggers, WorldSnapshot } from '../../src/sysop/types.js';

const AT = Date.UTC(2026, 11, 3, 12, 30); // a Thursday
const SAT = Date.UTC(2026, 11, 5, 9, 0);

const EMPTY: WorldSnapshot = { words: ['bruh'], content: [], runs: [] };
const trig = (events: SysOpEvent[], dayRollover: string | null = null): Triggers => ({
  events,
  dayRollover,
});

function run(over: Partial<RunSnap> = {}): RunSnap {
  return {
    runId: 1,
    userId: 7,
    handle: 'nightowl',
    score: 100,
    outcome: 'ESCAPED',
    createdUtc: AT,
    escapesThrough: 1,
    titlesHeld: [],
    titled: false,
    ...over,
  };
}
const finished = (runId: number, userId = 7): SysOpEvent => ({
  kind: 'RUN_FINISHED',
  userId,
  handle: 'nightowl',
  score: 0,
  turns: 1,
  outcome: 'ESCAPED',
  runId,
  atMs: AT,
});

test('no events and no rollover: no actions', () => {
  assert.deepEqual(decide(trig([]), EMPTY), []);
});

test('USER_JOINED greets with a deterministic variant seed', () => {
  const ev: SysOpEvent = { kind: 'USER_JOINED', userId: 3, handle: 'Mortis', atMs: AT };
  const [a] = decide(trig([ev]), EMPTY);
  assert.deepEqual(a, {
    kind: 'Greet',
    userId: 3,
    handle: 'Mortis',
    variant: variantSeed('Mortis', AT),
  });
  assert.equal(variantSeed('Mortis', AT), variantSeed('mortis', AT));
  assert.notEqual(variantSeed('Mortis', AT), variantSeed('Mortis', AT + 60_000));
});

test('PAGE_SYSOP yields one response for the pager', () => {
  const ev: SysOpEvent = { kind: 'PAGE_SYSOP', handle: 'Mortis', message: 'help', atMs: AT };
  assert.deepEqual(decide(trig([ev]), EMPTY), [
    { kind: 'RespondToPage', handle: 'Mortis', variant: variantSeed('Mortis', AT) },
  ]);
});

test('a listed word in a post moderates it; a clean post is invisible', () => {
  const snap: WorldSnapshot = {
    words: ['bruh'],
    content: [
      { kind: 'post', id: 5, authorId: 3, authorHandle: 'm', boardName: 'General', subject: 'Hi', body: 'BRUH moment' },
      { kind: 'post', id: 6, authorId: 3, authorHandle: 'm', boardName: 'General', subject: 'Hi', body: 'class dismissed' },
    ],
    runs: [],
  };
  const ev = (postId: number): SysOpEvent => ({ kind: 'POST_CREATED', userId: 3, boardId: 1, postId, atMs: AT });
  assert.deepEqual(decide(trig([ev(5)]), snap), [
    { kind: 'Moderate', target: 'post', id: 5, word: 'bruh', authorId: 3, authorHandle: 'm', boardName: 'General' },
  ]);
  assert.deepEqual(decide(trig([ev(6)]), snap), []);
  assert.deepEqual(decide(trig([ev(99)]), snap), [], 'missing content: nothing to judge');
});

test('replies are moderated by reply id, subject-less', () => {
  const snap: WorldSnapshot = {
    words: ['yeet'],
    content: [{ kind: 'reply', id: 9, authorId: 4, authorHandle: 'z', boardName: 'Tech Graveyard', subject: '', body: 'yeet' }],
    runs: [],
  };
  const ev: SysOpEvent = { kind: 'REPLY_CREATED', userId: 4, boardId: 2, postId: 1, replyId: 9, atMs: AT };
  const [a] = decide(trig([ev]), snap);
  assert.equal(a?.kind, 'Moderate');
  assert.equal(a?.kind === 'Moderate' && a.target, 'reply');
});

// A first escape that also clears a higher bar earns the higher title; the
// first-escape title then arrives with the caller's next escape, so no
// honor is lost.
test('title thresholds: first escape, 300, 500, three escapes', () => {
  const cases: [Partial<RunSnap>, string | null][] = [
    [{ score: 10, escapesThrough: 1 }, 'Provisional Survivor, Form 1-A'],
    [{ score: 300, escapesThrough: 2 }, 'Associate Grave Auditor'],
    [{ score: 299, escapesThrough: 2, titlesHeld: ['Provisional Survivor, Form 1-A'] }, null],
    [{ score: 500, escapesThrough: 2 }, 'Chief Warden of the Dead Modem'],
    [{ score: 50, escapesThrough: 3 }, 'Tenured Revenant'],
    [{ score: 900, outcome: 'DIED', escapesThrough: 0 }, null],
  ];
  for (const [over, want] of cases) {
    const snap: WorldSnapshot = { ...EMPTY, runs: [run(over)] };
    const award = decide(trig([finished(1)]), snap).find((a) => a.kind === 'AwardTitle');
    assert.equal(award?.kind === 'AwardTitle' ? award.title : null, want, JSON.stringify(over));
  }
});

test('titles: at most one per run, no re-award, next best when held', () => {
  const both = run({ score: 500, escapesThrough: 3 });
  const [first, ...rest] = decide(trig([finished(1)]), { ...EMPTY, runs: [both] });
  assert.equal(first?.kind === 'AwardTitle' && first.title, 'Chief Warden of the Dead Modem');
  assert.equal(rest.length, 0);

  const held = run({ score: 500, escapesThrough: 3, titlesHeld: ['Chief Warden of the Dead Modem'] });
  const second = decide(trig([finished(1)]), { ...EMPTY, runs: [held] });
  assert.equal(second[0]?.kind === 'AwardTitle' && second[0].title, 'Associate Grave Auditor');

  const all = run({
    score: 500,
    escapesThrough: 9,
    titlesHeld: [
      'Chief Warden of the Dead Modem',
      'Associate Grave Auditor',
      'Tenured Revenant',
      'Provisional Survivor, Form 1-A',
    ],
  });
  assert.deepEqual(decide(trig([finished(1)]), { ...EMPTY, runs: [all] }), []);
});

test('one run earns one title even if its event arrives twice', () => {
  const r = run({ score: 500, escapesThrough: 3 });
  const twice = decide(trig([finished(1), finished(1)]), { ...EMPTY, runs: [r] });
  assert.equal(twice.filter((a) => a.kind === 'AwardTitle').length, 1);
  const done = decide(trig([finished(1)]), { ...EMPTY, runs: [{ ...r, titled: true }] });
  assert.equal(done.filter((a) => a.kind === 'AwardTitle').length, 0);
});

test('two runs by one caller in a pass never award the same title twice', () => {
  const snap: WorldSnapshot = {
    ...EMPTY,
    runs: [run({ runId: 1, escapesThrough: 1 }), run({ runId: 2, escapesThrough: 2 })],
  };
  const titles = decide(trig([finished(1), finished(2)]), snap).filter((a) => a.kind === 'AwardTitle');
  assert.equal(titles.length, 1);
});

test('runs on a Saturday UTC are tagged for the tournament, others are not', () => {
  assert.equal(inTournamentWindow(SAT), true);
  assert.equal(inTournamentWindow(Date.UTC(2026, 11, 5, 0, 0)), true);
  assert.equal(inTournamentWindow(Date.UTC(2026, 11, 5, 23, 59, 59)), true);
  assert.equal(inTournamentWindow(Date.UTC(2026, 11, 6, 0, 0)), false);
  assert.equal(inTournamentWindow(Date.UTC(2026, 11, 4, 23, 59, 59)), false);
  assert.equal(inTournamentWindow(Number.NaN), false);
  const tagged = decide(trig([finished(1)]), { ...EMPTY, runs: [run({ createdUtc: SAT, score: 0, outcome: 'DIED' })] });
  assert.deepEqual(tagged, [{ kind: 'TagTournament', runId: 1 }]);
  assert.deepEqual(decide(trig([finished(1)]), { ...EMPTY, runs: [run({ outcome: 'DIED' })] }), []);
});

test('day rollover posts the bulletin last', () => {
  const ev: SysOpEvent = { kind: 'USER_JOINED', userId: 3, handle: 'Mortis', atMs: AT };
  const out = decide(trig([ev], '2026-12-02'), EMPTY);
  assert.deepEqual(out.map((a) => a.kind), ['Greet', 'PostBulletin']);
  assert.deepEqual(out[1], { kind: 'PostBulletin', dateKey: '2026-12-02' });
});

test('decide is pure: repeated calls agree and inputs are not mutated', () => {
  const t = trig([{ kind: 'USER_JOINED', userId: 3, handle: 'Mortis', atMs: AT }, finished(1)], '2026-12-02');
  const s: WorldSnapshot = { ...EMPTY, runs: [run({ createdUtc: SAT })] };
  const before = JSON.stringify([t, s]);
  assert.deepEqual(decide(t, s), decide(t, s));
  assert.equal(JSON.stringify([t, s]), before);
});
