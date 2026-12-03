// Pending notices (sysop-agent task 8; REQ-2.1, REQ-3.1).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../src/data/db.js';
import { createUser } from '../../src/data/users.js';
import * as q from '../../src/data/boards.js';
import { enqueueNotice } from '../../src/data/pendingNotices.js';
import { deliverPendingNotices } from '../../src/sysop/pending.js';
import { SysOpTools } from '../../src/sysop/tools.js';

function setup() {
  const db = openDatabase(':memory:');
  const a = createUser(db, 'alpha', 'pw');
  const b = createUser(db, 'bravo', 'pw');
  assert.ok(a !== null && b !== null);
  const written: string[] = [];
  return { db, a: a.id, b: b.id, written, write: (t: string) => { written.push(t); } };
}

const delivered = (db: ReturnType<typeof setup>['db']) =>
  (db.prepare('SELECT COUNT(*) AS n FROM sysop_pending_notices WHERE delivered_utc IS NOT NULL').get() as { n: number }).n;

test('notices queued while away are delivered once, oldest first, at the next login', () => {
  const s = setup();
  enqueueNotice(s.db, s.a, 'first', 1);
  enqueueNotice(s.db, s.a, 'second', 2);
  assert.equal(deliverPendingNotices(s.db, s.a, s.write, () => 99), 2);
  assert.deepEqual(s.written, ['\nfirst\n\n', '\nsecond\n\n']);
  assert.equal(delivered(s.db), 2);
  assert.equal(deliverPendingNotices(s.db, s.a, s.write), 0, 'never twice');
  assert.equal(s.written.length, 2);
  const row = s.db.prepare('SELECT delivered_utc FROM sysop_pending_notices WHERE id = 1').get() as { delivered_utc: number };
  assert.equal(row.delivered_utc, 99);
});

test('another caller never receives them', () => {
  const s = setup();
  enqueueNotice(s.db, s.a, 'for alpha', 1);
  assert.equal(deliverPendingNotices(s.db, s.b, s.write), 0);
  assert.deepEqual(s.written, []);
  assert.equal(delivered(s.db), 0);
});

test('a failed write puts the notice back and stops; the next login delivers it', () => {
  const s = setup();
  enqueueNotice(s.db, s.a, 'one', 1);
  enqueueNotice(s.db, s.a, 'two', 2);
  let calls = 0;
  const flaky = (t: string): void => {
    calls += 1;
    if (calls === 1) throw new Error('wire down');
    s.written.push(t);
  };
  assert.equal(deliverPendingNotices(s.db, s.a, flaky), 0);
  assert.equal(delivered(s.db), 0, 'both still queued');
  assert.equal(deliverPendingNotices(s.db, s.a, flaky), 2);
  assert.deepEqual(s.written, ['\none\n\n', '\ntwo\n\n']);
});

test('a broken queue never throws into the login flow', () => {
  const s = setup();
  s.db.exec('DROP TABLE sysop_pending_notices');
  const orig = console.error;
  console.error = () => undefined;
  try {
    assert.equal(deliverPendingNotices(s.db, s.a, s.write), 0);
  } finally {
    console.error = orig;
  }
});

test('end to end: an offline greeting and a moderation notice arrive at login, once', () => {
  const s = setup();
  const tools = new SysOpTools({
    db: s.db,
    line: { sysopSay: () => undefined, presence: () => [] },
    registry: { deliver: () => false },
    now: () => 5,
  });
  const board = q.listBoards(s.db)[0];
  assert.ok(board !== undefined);
  const pid = q.insertPost(s.db, board.id, s.a, 'hi', 'bruh');
  tools.execute({ kind: 'Greet', userId: s.a, handle: 'alpha', variant: 0 });
  tools.execute({
    kind: 'Moderate', target: 'post', id: pid, word: 'bruh', authorId: s.a, authorHandle: 'alpha', boardName: board.name,
  });
  assert.equal(deliverPendingNotices(s.db, s.a, s.write), 2);
  assert.ok(s.written[0]?.includes('alpha'));
  assert.ok(s.written[1]?.includes('removed'));
  assert.equal(deliverPendingNotices(s.db, s.a, s.write), 0);
});
