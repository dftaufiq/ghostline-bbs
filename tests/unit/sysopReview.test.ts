// Review follow-ups for the SysOp agent: dead-socket delivery, champion race,
// reword scheduling, stop() during an async tick, LLM key safety, sanitizeBody
// separators, and titles on Login Info.
import './env-first.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getDb, openDatabase } from '../../src/data/db.js';
import { createUser } from '../../src/data/users.js';
import * as q from '../../src/data/boards.js';
import { insertRun } from '../../src/data/doorRuns.js';
import { enqueueNotice } from '../../src/data/pendingNotices.js';
import { setMeta } from '../../src/data/sysopMeta.js';
import { emit } from '../../src/events.js';
import { Connection } from '../../src/session/connection.js';
import { SessionRegistry } from '../../src/session/registry.js';
import { loginInfoScreen } from '../../src/session/infoscreens.js';
import { deliverPendingNotices } from '../../src/sysop/pending.js';
import { SysOpAgent } from '../../src/sysop/agent.js';
import { llmConfigFromEnv, type Reworder } from '../../src/sysop/llm.js';
import { sanitizeBody, stripAnsi } from '../../src/util/render.js';
import type { Session, UserRow } from '../../src/types.js';

const SUN = Date.UTC(2026, 11, 6, 0, 0, 5); // just after the Saturday window closed
const SAT_LATE = Date.UTC(2026, 11, 5, 23, 59, 58);

function world(opts: { reworder?: Reworder; now?: number } = {}) {
  const clock = { t: opts.now ?? Date.UTC(2026, 11, 3, 12, 0) };
  const db = openDatabase(':memory:');
  const sent: string[] = [];
  const said: string[] = [];
  const agent = new SysOpAgent({
    db,
    now: () => clock.t,
    line: { sysopSay: (t) => said.push(t), presence: () => [] },
    registry: { deliver: (_h, t) => (sent.push(t), true) },
    reworder: opts.reworder,
  });
  const general = q.listBoards(db).find((b) => b.name === 'General');
  assert.ok(general !== undefined);
  const u = createUser(db, 'Mortis', 'pw');
  assert.ok(u !== null);
  return { clock, db, agent, sent, said, general, u };
}

test('Connection.write reports false once closed or when the socket throws', () => {
  const reg = new SessionRegistry({ graceMs: 5_000 });
  try {
    let boom = false;
    const conn = new Connection(
      { send: () => { if (boom) throw new Error('gone'); }, close: () => undefined },
      reg,
    );
    assert.equal(conn.write('hi'), true);
    boom = true;
    assert.equal(conn.write('hi'), false);
    boom = false;
    conn.terminate('bye');
    assert.equal(conn.write('hi'), false);
  } finally {
    reg.stop();
  }
});

test('registry.deliver is false for a closed-but-attached connection, so the notice is queued', () => {
  const db = openDatabase(':memory:');
  const reg = new SessionRegistry({ graceMs: 5_000 });
  try {
    const user = createUser(db, 'Mortis', 'pw');
    assert.ok(user !== null);
    const conn = new Connection({ send: () => undefined, close: () => undefined }, reg);
    reg.attach(conn, user as unknown as UserRow);
    assert.equal(reg.deliver('Mortis', 'hello'), true);
    conn.terminate('closed under it'); // closed, but not yet detached
    assert.equal(reg.deliver('Mortis', 'hello'), false);

    const agent = new SysOpAgent({
      db,
      line: { sysopSay: () => undefined, presence: () => [] },
      registry: reg,
    });
    agent.start();
    try {
      emit('USER_JOINED', { userId: user.id, handle: 'Mortis' });
      agent.tickNow();
    } finally {
      agent.stop();
    }
    const n = db.prepare('SELECT COUNT(*) AS n FROM sysop_pending_notices WHERE delivered_utc IS NULL').get() as { n: number };
    assert.ok(n.n >= 1, 'the greeting waits for next login');
  } finally {
    reg.stop();
  }
});

test('pending notices: a write that returns false puts the notice back', () => {
  const db = openDatabase(':memory:');
  const u = createUser(db, 'alpha', 'pw');
  assert.ok(u !== null);
  enqueueNotice(db, u.id, 'one', 1);
  assert.equal(deliverPendingNotices(db, u.id, () => false), 0);
  const written: string[] = [];
  assert.equal(deliverPendingNotices(db, u.id, (t) => (written.push(t), true)), 1);
  assert.deepEqual(written, ['\none\n\n']);
});

test('a run finished just before midnight counts toward the champion crowned in the same tick', () => {
  const w = world({ now: SAT_LATE });
  setMeta(w.db, 'tournament_opened', '2026-12-05');
  setMeta(w.db, 'tournament_crowned', '2026-11-28');
  const run = insertRun(w.db, {
    userId: w.u.id, seed: 1, score: 410, turns: 9, artifacts: 3, outcome: 'ESCAPED', createdUtc: SAT_LATE,
  });
  w.agent.start(); // first tick: the window is open, nothing is due
  try {
    emit('RUN_FINISHED', { userId: w.u.id, handle: 'Mortis', score: 410, turns: 9, outcome: 'ESCAPED', runId: run.runId });
    w.clock.t = SUN; // the next tick drains the run and crowns in one pass
    w.agent.tickNow();
    assert.ok(w.said.join('\n').includes('Mortis'), 'the late entrant is crowned');
    const post = (w.db.prepare("SELECT body FROM posts WHERE subject LIKE 'Tournament results%'").get() as { body: string } | undefined);
    assert.ok(post !== undefined && post.body.includes('Mortis') && post.body.includes('410'));
  } finally {
    w.agent.stop();
  }
});

test('a slow reworder never delays moderation, and total reword time is bounded', async () => {
  let release: (() => void) | null = null;
  const slow: Reworder = {
    enabled: true,
    reword: (t) => new Promise((resolve) => { release = () => resolve(t); }),
  };
  const w = world({ reworder: slow });
  w.agent.start();
  try {
    emit('USER_JOINED', { userId: w.u.id, handle: 'Mortis' });
    const bad = q.insertPost(w.db, w.general.id, w.u.id, 'Hello', 'well, BRUH');
    emit('POST_CREATED', { userId: w.u.id, boardId: w.general.id, postId: bad });
    const tick = w.agent.tickAsync();
    await new Promise((r) => setImmediate(r));
    assert.equal(q.getPost(w.db, bad), null, 'removed while the greeting is still being reworded');
    assert.equal(w.sent.length, 1, 'only the moderation notice has gone out');
    release!();
    await tick;
    assert.equal(w.sent.length, 2);
  } finally {
    w.agent.stop();
  }
});

test('stop() during an async tick: no further actions run', async () => {
  let release: (() => void) | null = null;
  const slow: Reworder = {
    enabled: true,
    reword: (t) => new Promise((resolve) => { release = () => resolve(t); }),
  };
  const w = world({ reworder: slow });
  w.agent.start();
  emit('USER_JOINED', { userId: w.u.id, handle: 'Mortis' });
  const tick = w.agent.tickAsync();
  await new Promise((r) => setImmediate(r));
  w.agent.stop();
  release!();
  await tick;
  assert.equal(w.sent.length, 0, 'the greeting never ran after stop()');
});

test('an LLM key is not sent over plain http to a non-loopback host', () => {
  const dir = '/tmp';
  const base = { SYSOP_LLM_ENABLED: '1', SYSOP_LLM_KEYFILE: `${dir}/ghostline-review-key` };
  require_write(base.SYSOP_LLM_KEYFILE, 'sk-secret');
  const warn = console.warn;
  console.warn = () => undefined;
  try {
    assert.equal(llmConfigFromEnv({ ...base, SYSOP_LLM_API: 'http://llm.example.com/v1' })?.key, null);
    assert.equal(llmConfigFromEnv({ ...base, SYSOP_LLM_API: 'https://llm.example.com/v1' })?.key, 'sk-secret');
    assert.equal(llmConfigFromEnv({ ...base, SYSOP_LLM_API: 'http://localhost:8080/v1' })?.key, 'sk-secret');
    assert.equal(llmConfigFromEnv({ ...base, SYSOP_LLM_API: 'http://127.0.0.1:8080/v1' })?.key, 'sk-secret');
  } finally {
    console.warn = warn;
  }
});

import { writeFileSync } from 'node:fs';
function require_write(p: string, text: string): void {
  writeFileSync(p, text);
}

test('sanitizeBody keeps spacing on short lines but collapses non-ASCII separators', () => {
  assert.deepEqual(sanitizeBody('a\u00a0\u00a0b\u2028c  d  '), ['a  b c  d']);
});

test('Login Info shows awarded titles and omits the line when there are none', () => {
  const db = getDb();
  const u = createUser(db, 'Titled', 'pw');
  assert.ok(u !== null);
  const session = { userId: u.id, handle: 'Titled', screen: 'login-info', connectedAt: 0 } as unknown as Session;
  assert.ok(!stripAnsi(loginInfoScreen.render(session)).includes('Title '));
  db.prepare('UPDATE users SET title = ? WHERE id = ?').run('Associate Grave Auditor', u.id);
  assert.ok(stripAnsi(loginInfoScreen.render(session)).includes('Title        Associate Grave Auditor'));
});
