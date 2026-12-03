// Titles and tournaments (sysop-agent task 9; REQ-5.1).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../src/data/db.js';
import { createUser } from '../../src/data/users.js';
import * as q from '../../src/data/boards.js';
import { insertRun } from '../../src/data/doorRuns.js';
import { loadDayData } from '../../src/data/dayData.js';
import { recentLog } from '../../src/data/sysopLog.js';
import { championForWindow } from '../../src/sysop/snapshot.js';
import { SysOpAgent } from '../../src/sysop/agent.js';
import { SysOpTools } from '../../src/sysop/tools.js';
import { decide } from '../../src/sysop/rules.js';
import { SIGNOFF, composeBulletinBody, composeChampionLines, composeCrowningPost } from '../../src/sysop/compose.js';
import { championOf, lastClosedWindowKey, openWindowKey } from '../../src/sysop/tournament.js';
import type { ChampionSnap } from '../../src/sysop/types.js';

const SAT = Date.UTC(2026, 11, 5, 9, 0); // Saturday 2026-12-05
const SUN = Date.UTC(2026, 11, 6, 9, 0);
const FRI = Date.UTC(2026, 11, 4, 9, 0);

const c = (runId: number, score: number): ChampionSnap => ({ runId, userId: runId, handle: `h${runId}`, score });

test('window: open all of Saturday UTC and closed otherwise', () => {
  assert.equal(openWindowKey(Date.UTC(2026, 11, 5, 0, 0, 0)), '2026-12-05');
  assert.equal(openWindowKey(Date.UTC(2026, 11, 5, 23, 59, 59)), '2026-12-05');
  assert.equal(openWindowKey(Date.UTC(2026, 11, 6, 0, 0, 0)), null);
  assert.equal(openWindowKey(Date.UTC(2026, 11, 4, 23, 59, 59)), null);
  assert.equal(openWindowKey(Number.NaN), null);
});

test('last closed window: the Saturday before today, never today', () => {
  assert.equal(lastClosedWindowKey(SAT), '2026-11-28');
  assert.equal(lastClosedWindowKey(SUN), '2026-12-05');
  assert.equal(lastClosedWindowKey(Date.UTC(2026, 11, 6, 0, 0, 0)), '2026-12-05');
  assert.equal(lastClosedWindowKey(Date.UTC(2026, 11, 11, 23, 0)), '2026-12-05');
  assert.equal(lastClosedWindowKey(Date.UTC(2026, 11, 12, 0, 0)), '2026-12-05');
  assert.equal(lastClosedWindowKey(Number.NaN), null);
});

test('champion: score descending, ties go to the earliest run id', () => {
  assert.equal(championOf([]), null);
  assert.deepEqual(championOf([c(4, 300)]), c(4, 300));
  assert.deepEqual(championOf([c(1, 100), c(2, 450), c(3, 200)]), c(2, 450));
  assert.deepEqual(championOf([c(9, 450), c(3, 450), c(5, 450)]), c(3, 450));
  assert.deepEqual(championOf([c(3, 450), c(9, 450)]), c(3, 450), 'order of input does not matter');
});

test('rules: open and close announcements come after events and before the bulletin', () => {
  const out = decide(
    {
      events: [],
      dayRollover: '2026-12-04',
      tournamentOpen: '2026-12-05',
      tournamentClose: { windowKey: '2026-11-28', champion: c(1, 10) },
    },
    { words: [], content: [], runs: [] },
  );
  assert.deepEqual(out.map((a) => a.kind), ['OpenTournament', 'CrownChampion', 'PostBulletin']);
});

function world() {
  const db = openDatabase(':memory:');
  const a = createUser(db, 'alpha', 'pw');
  const b = createUser(db, 'bravo', 'pw');
  assert.ok(a !== null && b !== null);
  const general = q.listBoards(db).find((x) => x.name === 'General');
  assert.ok(general !== undefined);
  const said: string[] = [];
  const clock = { t: SAT };
  const line = { sysopSay: (t: string) => said.push(t), presence: () => [] };
  const registry = { deliver: () => false };
  return { db, a: a.id, b: b.id, general, said, clock, line, registry };
}

const runAt = (w: ReturnType<typeof world>, userId: number, score: number, at: number, tag = true) => {
  const r = insertRun(w.db, { userId, seed: 1, score, turns: 5, artifacts: 4, outcome: 'ESCAPED', createdUtc: at });
  if (tag) w.db.prepare('UPDATE door_runs SET tournament = 1 WHERE id = ?').run(r.runId);
  return r.runId;
};

test('championForWindow: only tagged runs inside the day count; ties to the earliest id', () => {
  const w = world();
  runAt(w, w.a, 900, Date.UTC(2026, 11, 4, 23, 0)); // Friday, tagged by mistake: outside
  runAt(w, w.a, 800, SAT, false); // untagged
  const first = runAt(w, w.a, 400, SAT);
  runAt(w, w.b, 400, SAT + 1000);
  const got = championForWindow(w.db, '2026-12-05');
  assert.equal(got?.runId, first);
  assert.equal(got?.handle, 'alpha');
  assert.equal(championForWindow(w.db, '2026-11-28'), null);
  assert.equal(championForWindow(w.db, 'garbage'), null);
});

test('tools: opening says one short line on the party line and logs TOURNAMENT', () => {
  const w = world();
  const tools = new SysOpTools({ db: w.db, line: w.line, registry: w.registry, now: () => SAT });
  tools.execute({ kind: 'OpenTournament', windowKey: '2026-12-05' });
  assert.equal(w.said.length, 1);
  assert.ok(w.said[0]!.length <= 68);
  assert.equal(recentLog(1, w.db)[0]?.kind, 'TOURNAMENT');
});

test('tools: crowning announces the champion and posts a crowning addendum in General', () => {
  const w = world();
  const tools = new SysOpTools({ db: w.db, line: w.line, registry: w.registry, now: () => SUN });
  const before = q.countPosts(w.db, w.general.id);
  tools.execute({ kind: 'CrownChampion', windowKey: '2026-12-05', champion: { runId: 3, userId: w.a, handle: 'alpha', score: 480 } });
  assert.equal(w.said.length, 2);
  assert.ok(w.said.every((l) => l.length <= 68));
  assert.ok(w.said.join(' ').includes('alpha') && w.said.join(' ').includes('480'));
  assert.equal(q.countPosts(w.db, w.general.id), before + 1);
  const hdr = q.postHeaders(w.db, w.general.id, 0, 5)[0];
  assert.equal(hdr?.author, 'The SysOp');
  assert.equal(hdr?.subject, 'Tournament results for 12/05/26');
  const body = q.getPost(w.db, hdr!.id)?.body ?? '';
  assert.ok(body.includes('█') && body.includes(' 12/05/26 ') && body.endsWith(SIGNOFF));
  for (const l of body.split('\n')) assert.ok([...l].length <= 80);
  assert.equal(recentLog(1, w.db)[0]?.kind, 'TOURNAMENT');
});

test('tools: a window nobody entered is announced, with no addendum post', () => {
  const w = world();
  const tools = new SysOpTools({ db: w.db, line: w.line, registry: w.registry, now: () => SUN });
  const before = q.countPosts(w.db, w.general.id);
  tools.execute({ kind: 'CrownChampion', windowKey: '2026-12-05', champion: null });
  assert.equal(w.said.length, 1);
  assert.equal(q.countPosts(w.db, w.general.id), before);
});

test('agent: opens on Saturday once, crowns on Sunday once, then stays quiet', () => {
  const w = world();
  const agent = new SysOpAgent({ db: w.db, now: () => w.clock.t, line: w.line, registry: w.registry });
  agent.tickNow();
  agent.tickNow();
  assert.equal(w.said.length, 1, 'opened exactly once');
  assert.ok(w.said[0]!.includes('tournament'));

  runAt(w, w.a, 300, SAT + 1000);
  const win = runAt(w, w.b, 450, SAT + 2000);
  w.clock.t = SUN;
  agent.tickNow();
  agent.tickNow();
  assert.equal(w.said.length, 3, 'two champion lines, once');
  assert.ok(w.said[1]!.includes('bravo'));
  const crowning = q.postHeaders(w.db, w.general.id, 0, 10).filter((h) => h.subject.startsWith('Tournament results'));
  assert.equal(crowning.length, 1);
  assert.equal(championForWindow(w.db, '2026-12-05')?.runId, win);

  w.clock.t = SUN + 86_400_000;
  agent.tickNow();
  assert.equal(w.said.length, 3);
});

test('agent: a fresh board does not crown or open history on a weekday', () => {
  const w = world();
  w.clock.t = FRI;
  const agent = new SysOpAgent({ db: w.db, now: () => w.clock.t, line: w.line, registry: w.registry });
  agent.tickNow();
  assert.equal(w.said.length, 0);
  assert.equal(q.postHeaders(w.db, w.general.id, 0, 10).filter((h) => h.subject.startsWith('Tournament')).length, 0);
});

test('the bulletin names the tournament on the day before, and the champion on the day after', () => {
  const w = world();
  runAt(w, w.a, 300, SAT + 1000);
  runAt(w, w.b, 450, SAT + 2000);
  const friday = loadDayData(w.db, '2026-12-04');
  assert.equal(friday.tournamentToday, true);
  assert.equal(friday.tournamentResult, undefined);
  assert.ok(composeBulletinBody(friday).includes('Today is Saturday'));

  const saturday = loadDayData(w.db, '2026-12-05');
  assert.deepEqual(saturday.tournamentResult, { handle: 'bravo', score: 450 });
  assert.equal(saturday.tournamentToday, undefined);
  assert.ok(composeBulletinBody(saturday).includes('bravo on top at 450 points'));

  const empty = loadDayData(w.db, '2026-11-28');
  assert.equal(empty.tournamentResult, null);
  assert.ok(composeBulletinBody(empty).includes('without a single entrant'));

  assert.equal(loadDayData(w.db, '2026-12-02').tournamentToday, undefined);
});

test('champion and crowning text stay in bounds for hostile names', () => {
  const lines = composeChampionLines(`\x1b[31m${'W'.repeat(80)}`, Number.NaN).split('\n');
  for (const l of lines) assert.ok(l.length <= 68, l);
  const post = composeCrowningPost('2026-12-05', { handle: 'W'.repeat(90), score: -3 });
  for (const l of post.split('\n')) assert.ok([...l].length <= 80);
});
