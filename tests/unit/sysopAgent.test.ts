// Agent loop (sysop-agent task 7; REQ-1.1, REQ-4.1). Driven with tickNow(),
// an injected clock, and mock interval timers: no real waiting.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../src/data/db.js';
import { createUser } from '../../src/data/users.js';
import * as q from '../../src/data/boards.js';
import { insertRun } from '../../src/data/doorRuns.js';
import { getMeta, LAST_BULLETIN_KEY } from '../../src/data/sysopMeta.js';
import { recentLog } from '../../src/data/sysopLog.js';
import { emit } from '../../src/events.js';
import {
  RATTLE_LINE,
  SysOpAgent,
  agentEnvOptions,
  bulletinHourFromEnv,
  tickMsFromEnv,
  type AgentOptions,
} from '../../src/sysop/agent.js';

const THU = Date.UTC(2026, 11, 3, 12, 0); // Thursday 12:00 UTC
const SAT = Date.UTC(2026, 11, 5, 12, 0);

function setup(opts: Partial<AgentOptions> & { online?: string[]; failFor?: string } = {}) {
  const db = openDatabase(':memory:');
  const clock = { t: THU };
  const sent: { handle: string; text: string }[] = [];
  const said: string[] = [];
  const online = (opts.online ?? []).map((h) => h.toLowerCase());
  const agent = new SysOpAgent({
    db,
    now: () => clock.t,
    line: { sysopSay: (t) => said.push(t), presence: () => [] },
    registry: {
      deliver: (handle, text) => {
        if (opts.failFor !== undefined && handle === opts.failFor) throw new Error('wire exploded');
        if (!online.includes(handle.toLowerCase())) return false;
        sent.push({ handle, text });
        return true;
      },
    },
    ...opts,
  });
  const general = q.listBoards(db).find((b) => b.name === 'General');
  assert.ok(general !== undefined);
  const user = (handle: string) => {
    const u = createUser(db, handle, 'pw');
    assert.ok(u !== null);
    return u;
  };
  const kinds = () => recentLog(200, db).map((l) => l.kind).reverse();
  const logCount = () => (db.prepare('SELECT COUNT(*) AS n FROM sysop_log').get() as { n: number }).n;
  const quiet = (fn: () => void) => {
    const orig = console.error;
    console.error = () => undefined;
    try {
      fn();
    } finally {
      console.error = orig;
    }
  };
  return { db, agent, clock, sent, said, user, general, kinds, logCount, quiet };
}

test('env parsing: tick default 10s, floor 1s; hour default 2; NOW only for "1"', () => {
  assert.equal(tickMsFromEnv({}), 10_000);
  assert.equal(tickMsFromEnv({ SYSOP_TICK_MS: '250' }), 1_000);
  assert.equal(tickMsFromEnv({ SYSOP_TICK_MS: '2500' }), 2_500);
  assert.equal(tickMsFromEnv({ SYSOP_TICK_MS: 'soon' }), 10_000);
  assert.equal(tickMsFromEnv({ SYSOP_TICK_MS: '' }), 10_000);
  assert.equal(bulletinHourFromEnv({}), 2);
  assert.equal(bulletinHourFromEnv({ SYSOP_BULLETIN_UTC_HOUR: '23' }), 23);
  assert.equal(bulletinHourFromEnv({ SYSOP_BULLETIN_UTC_HOUR: '24' }), 2);
  assert.equal(bulletinHourFromEnv({ SYSOP_BULLETIN_UTC_HOUR: '-1' }), 2);
  assert.equal(bulletinHourFromEnv({ SYSOP_BULLETIN_UTC_HOUR: '1.5' }), 2);
  assert.equal(agentEnvOptions({ SYSOP_BULLETIN_NOW: '1' }).bulletinNow, true);
  assert.equal(agentEnvOptions({ SYSOP_BULLETIN_NOW: 'yes' }).bulletinNow, false);
  assert.equal(agentEnvOptions({}).bulletinNow, false);
});

test('an empty bus and no bulletin due: the tick writes nothing to the log', () => {
  const s = setup();
  s.agent.tickNow(); // first tick initialises bookkeeping, not the log
  const before = s.logCount();
  for (let i = 0; i < 5; i++) s.agent.tickNow();
  assert.equal(s.logCount(), before);
});

test('start() ticks on the interval, drains the bus, and stop() unsubscribes', () => {
  mock.timers.enable({ apis: ['setInterval'] });
  const s = setup({ online: ['Mortis'], tickMs: 1_000 });
  try {
    s.agent.start();
    const u = s.user('Mortis');
    emit('USER_JOINED', { userId: u.id, handle: 'Mortis' });
    assert.equal(s.agent.pending, 1);
    assert.equal(s.sent.length, 0, 'nothing happens between ticks');
    mock.timers.tick(1_000);
    assert.equal(s.sent.length, 1);
    assert.equal(s.agent.pending, 0);
    assert.ok(s.kinds().includes('GREET'));
    s.agent.stop();
    emit('USER_JOINED', { userId: u.id, handle: 'Mortis' });
    assert.equal(s.agent.pending, 0, 'unsubscribed after stop');
    mock.timers.tick(5_000);
    assert.equal(s.sent.length, 1);
  } finally {
    s.agent.stop();
    mock.timers.reset();
  }
});

test('tick interval is never below one second', () => {
  mock.timers.enable({ apis: ['setInterval'] });
  const s = setup({ online: ['Mortis'], tickMs: 10 });
  try {
    s.agent.start();
    const u = s.user('Mortis');
    emit('USER_JOINED', { userId: u.id, handle: 'Mortis' });
    mock.timers.tick(500);
    assert.equal(s.sent.length, 0);
    mock.timers.tick(500);
    assert.equal(s.sent.length, 1);
  } finally {
    s.agent.stop();
    mock.timers.reset();
  }
});

test('a violation is removed, the author told, MODERATE logged; clean posts are invisible', () => {
  const s = setup({ online: ['Mortis'] });
  s.agent.start();
  try {
    const u = s.user('Mortis');
    const bad = q.insertPost(s.db, s.general.id, u.id, 'Hello', 'well, BRUH');
    const good = q.insertPost(s.db, s.general.id, u.id, 'Class notes', 'a classy post');
    emit('POST_CREATED', { userId: u.id, boardId: s.general.id, postId: bad });
    emit('POST_CREATED', { userId: u.id, boardId: s.general.id, postId: good });
    const rid = q.insertReply(s.db, good, u.id, 'yeet');
    emit('REPLY_CREATED', { userId: u.id, boardId: s.general.id, postId: good, replyId: rid });
    const logBefore = s.kinds().filter((k) => k === 'MODERATE').length;
    s.agent.tickNow();
    assert.equal(q.getPost(s.db, bad), null);
    assert.ok(q.getPost(s.db, good) !== null);
    assert.equal(q.countReplies(s.db, good), 0);
    assert.equal(s.kinds().filter((k) => k === 'MODERATE').length - logBefore, 2);
    assert.equal(s.sent.length, 2);
  } finally {
    s.agent.stop();
  }
});

test('the SysOp is never moderated by his own list', () => {
  const s = setup();
  s.agent.start();
  try {
    const sysop = s.db.prepare("SELECT id FROM users WHERE handle = 'The SysOp'").get() as { id: number };
    const pid = q.insertPost(s.db, s.general.id, sysop.id, 'bruh', 'bruh');
    emit('POST_CREATED', { userId: sysop.id, boardId: s.general.id, postId: pid });
    s.agent.tickNow();
    assert.ok(q.getPost(s.db, pid) !== null);
  } finally {
    s.agent.stop();
  }
});

test('a finished escape awards a title; a Saturday run is tagged for the tournament', () => {
  const s = setup({ online: ['Mortis'] });
  s.clock.t = SAT;
  s.agent.start();
  try {
    const u = s.user('Mortis');
    const run = insertRun(s.db, {
      userId: u.id, seed: 1, score: 320, turns: 9, artifacts: 4, outcome: 'ESCAPED', createdUtc: SAT,
    });
    emit('RUN_FINISHED', { userId: u.id, handle: 'Mortis', score: 320, turns: 9, outcome: 'ESCAPED', runId: run.runId });
    s.agent.tickNow();
    const title = s.db.prepare('SELECT title FROM users WHERE id = ?').get(u.id) as { title: string };
    assert.equal(title.title, 'Associate Grave Auditor');
    const tag = s.db.prepare('SELECT tournament FROM door_runs WHERE id = ?').get(run.runId) as { tournament: number };
    assert.equal(tag.tournament, 1);
    assert.ok(s.kinds().includes('TITLE') && s.kinds().includes('TOURNAMENT'));

    // A second tick with the same run id re-queued by a duplicate event must not re-award.
    emit('RUN_FINISHED', { userId: u.id, handle: 'Mortis', score: 320, turns: 9, outcome: 'ESCAPED', runId: run.runId });
    s.agent.tickNow();
    assert.equal(s.kinds().filter((k) => k === 'TITLE').length, 1);
    assert.equal(s.sent.filter((m) => m.text.includes('BY ORDER OF THE SYSOP')).length, 1);
  } finally {
    s.agent.stop();
  }
});

test('a page is answered on the same tick', () => {
  const s = setup({ online: ['Mortis'] });
  s.agent.start();
  try {
    emit('PAGE_SYSOP', { handle: 'Mortis', message: 'anyone home?' });
    s.agent.tickNow();
    assert.equal(s.sent.length, 1);
    assert.ok(s.kinds().includes('PAGE_ANSWER'));
  } finally {
    s.agent.stop();
  }
});

test('SYSOP_BULLETIN_NOW posts yesterday once, in General, and survives a restart without duplicating', () => {
  const s = setup({ bulletinNow: true });
  s.agent.start();
  try {
    const bulletins = () =>
      q.postHeaders(s.db, s.general.id, 0, 50).filter((h) => h.subject.startsWith('Bulletin for'));
    assert.equal(bulletins().length, 1);
    assert.equal(bulletins()[0]?.subject, 'Bulletin for 12/02/26');
    assert.equal(bulletins()[0]?.author, 'The SysOp');
    assert.equal(getMeta(s.db, LAST_BULLETIN_KEY), '2026-12-02');
    s.agent.tickNow();
    assert.equal(bulletins().length, 1, 'only once per agent');
    s.agent.stop();

    const again = new SysOpAgent({
      db: s.db, now: () => s.clock.t, bulletinNow: true,
      line: { sysopSay: () => undefined, presence: () => [] },
      registry: { deliver: () => false },
    });
    again.start();
    again.stop();
    assert.equal(bulletins().length, 1, 'a restart with NOW still set does not repost');
  } finally {
    s.agent.stop();
  }
});

test('nightly rule: a fresh board waits; after the bulletin hour the previous day is posted once', () => {
  const s = setup({ bulletinHourUtc: 2 });
  const posted = () => q.postHeaders(s.db, s.general.id, 0, 50).filter((h) => h.subject.startsWith('Bulletin for'));
  s.clock.t = Date.UTC(2026, 11, 3, 1, 0); // before the hour: fresh board starts its books
  s.agent.tickNow();
  assert.equal(posted().length, 0);
  assert.equal(getMeta(s.db, LAST_BULLETIN_KEY), '2026-12-01');

  s.clock.t = Date.UTC(2026, 11, 3, 1, 59);
  s.agent.tickNow();
  assert.equal(posted().length, 0, 'not yet');

  s.clock.t = Date.UTC(2026, 11, 3, 2, 0);
  s.agent.tickNow();
  assert.equal(posted().length, 1);
  assert.equal(posted()[0]?.subject, 'Bulletin for 12/02/26');
  s.agent.tickNow();
  assert.equal(posted().length, 1, 'once per day');

  s.clock.t = Date.UTC(2026, 11, 4, 2, 0);
  s.agent.tickNow();
  assert.equal(posted().length, 2);
  assert.equal(getMeta(s.db, LAST_BULLETIN_KEY), '2026-12-03');
});

test('a bulletin built from the day carries its posts, callers, and scores', () => {
  const s = setup({ bulletinNow: true });
  const day = Date.UTC(2026, 11, 2, 10);
  const u = s.user('Mortis');
  s.db.prepare('UPDATE users SET created_utc = ? WHERE id = ?').run(day, u.id);
  s.db.prepare(
    'INSERT INTO posts (board_id, user_id, subject, body, created_utc) VALUES (?, ?, ?, ?, ?)',
  ).run(s.general.id, u.id, 'yesterday', 'a clean post', day);
  insertRun(s.db, { userId: u.id, seed: 1, score: 410, turns: 5, artifacts: 4, outcome: 'ESCAPED', createdUtc: day });
  s.agent.tickNow();
  const hdr = q.postHeaders(s.db, s.general.id, 0, 50).find((h) => h.subject.startsWith('Bulletin for'));
  assert.ok(hdr !== undefined);
  const body = q.getPost(s.db, hdr.id)?.body ?? '';
  assert.ok(body.includes('Posts: 1 message. General 1.'));
  assert.ok(body.includes('New callers: 1.'));
  assert.ok(body.includes('1. Mortis 410'));
  assert.ok(body.includes('█'));
});

test('an action that throws is logged in-world and the rest of the tick still runs', () => {
  const s = setup({ online: ['Good'], failFor: 'Bad' });
  const bad = s.user('Bad');
  const good = s.user('Good');
  s.agent.start();
  try {
    emit('USER_JOINED', { userId: bad.id, handle: 'Bad' });
    emit('USER_JOINED', { userId: good.id, handle: 'Good' });
    s.quiet(() => s.agent.tickNow());
    assert.equal(s.sent.length, 1);
    assert.equal(s.sent[0]?.handle, 'Good');
    const lines = recentLog(50, s.db).map((l) => l.detail);
    assert.ok(lines.includes(RATTLE_LINE));
    assert.ok(!lines.some((l) => /exploded|Error|at \w+\.|stack/i.test(l)), 'no technical text in the log');
  } finally {
    s.agent.stop();
  }
});

test('a tick-level failure logs the rattle line, never throws, and the loop keeps ticking', () => {
  mock.timers.enable({ apis: ['setInterval'] });
  const s = setup({ online: ['Mortis'], tickMs: 1_000 });
  try {
    s.agent.start();
    const u = s.user('Mortis');
    const pid = q.insertPost(s.db, s.general.id, u.id, 'a', 'b');
    s.db.exec('ALTER TABLE posts RENAME TO posts_away');
    emit('POST_CREATED', { userId: u.id, boardId: s.general.id, postId: pid });
    s.quiet(() => mock.timers.tick(1_000)); // must not throw
    assert.ok(recentLog(20, s.db).some((l) => l.detail === RATTLE_LINE));

    s.db.exec('ALTER TABLE posts_away RENAME TO posts');
    emit('USER_JOINED', { userId: u.id, handle: 'Mortis' });
    mock.timers.tick(1_000);
    assert.equal(s.sent.length, 1, 'the loop recovered and greeted on the next tick');
  } finally {
    s.agent.stop();
    mock.timers.reset();
  }
});

test('a failed bulletin is retried once on the next tick, then given up with a line', () => {
  const s = setup({ bulletinNow: true });
  s.db.prepare("UPDATE boards SET name = 'Lobby' WHERE name = 'General'").run();
  s.quiet(() => s.agent.tickNow());
  assert.equal(s.kinds().filter((k) => k === 'BULLETIN').length, 0);
  s.quiet(() => s.agent.tickNow()); // the one retry, fails again
  const gaveUp = recentLog(20, s.db).filter((l) => l.kind === 'BULLETIN');
  assert.equal(gaveUp.length, 1);
  assert.ok(gaveUp[0]?.detail.includes('12/02/26'));
  const rattles = () => recentLog(100, s.db).filter((l) => l.detail === RATTLE_LINE).length;
  const r = rattles();
  s.quiet(() => s.agent.tickNow());
  s.quiet(() => s.agent.tickNow());
  assert.equal(rattles(), r, 'the board does not retry forever');
});

test('a bulletin that fails once and then succeeds posts exactly once', () => {
  const s = setup({ bulletinNow: true });
  s.db.prepare("UPDATE boards SET name = 'Lobby' WHERE name = 'General'").run();
  s.quiet(() => s.agent.tickNow());
  s.db.prepare("UPDATE boards SET name = 'General' WHERE name = 'Lobby'").run();
  s.agent.tickNow();
  s.agent.tickNow();
  const posted = q.postHeaders(s.db, s.general.id, 0, 50).filter((h) => h.subject.startsWith('Bulletin for'));
  assert.equal(posted.length, 1);
});
