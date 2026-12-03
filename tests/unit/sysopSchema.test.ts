// SysOp agent schema, word-list seed, and soft-delete filtering
// (sysop-agent task 1; REQ-3.1, REQ-5.1).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../../src/data/db.js';
import { runMigrations } from '../../src/data/migrate.js';
import { seedDatabase } from '../../src/data/seed.js';
import { createUser } from '../../src/data/users.js';
import * as q from '../../src/data/boards.js';
import { insertRun } from '../../src/data/doorRuns.js';

function setup() {
  const db = openDatabase(':memory:');
  const u = createUser(db, 'nightowl', 'pw');
  assert.ok(u !== null);
  const board = q.listBoards(db)[0];
  assert.ok(board !== undefined);
  return { db, userId: u.id, boardId: board.id };
}

test('schema: new tables exist and the word list is seeded', () => {
  const { db } = setup();
  const names = (
    db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]
  ).map((r) => r.name);
  for (const n of ['word_list', 'sysop_pending_notices', 'sysop_meta']) {
    assert.ok(names.includes(n), n);
  }
  const n = db.prepare('SELECT COUNT(*) AS n FROM word_list').get() as { n: number };
  assert.ok(n.n >= 10);
});

test('word list is extendable by plain SQL and words stay unique', () => {
  const { db } = setup();
  db.prepare('INSERT INTO word_list (word) VALUES (?)').run('gnarly');
  assert.throws(() => db.prepare('INSERT INTO word_list (word) VALUES (?)').run('gnarly'));
});

test('door_runs.tournament defaults to 0', () => {
  const { db, userId } = setup();
  const r = insertRun(db, { userId, seed: 1, score: 10, turns: 3, artifacts: 0, outcome: 'DIED' });
  const row = db.prepare('SELECT tournament FROM door_runs WHERE id = ?').get(r.runId) as {
    tournament: number;
  };
  assert.equal(row.tournament, 0);
});

test('soft-deleted posts and replies vanish from every board read', () => {
  const { db, userId, boardId } = setup();
  const before = q.countPosts(db, boardId);
  const keep = q.insertPost(db, boardId, userId, 'keep', 'fine');
  const gone = q.insertPost(db, boardId, userId, 'gone', 'bad');
  const rKeep = q.insertReply(db, keep, userId, 'ok');
  const rGone = q.insertReply(db, keep, userId, 'bad reply');
  assert.equal(q.countPosts(db, boardId), before + 2);

  db.prepare('UPDATE posts SET deleted_utc = ? WHERE id = ?').run(1, gone);
  db.prepare('UPDATE replies SET deleted_utc = ? WHERE id = ?').run(1, rGone);

  assert.equal(q.countPosts(db, boardId), before + 1);
  assert.equal(q.boardStats(db, boardId).postCount, before + 1);
  assert.equal(q.getPost(db, gone), null);
  assert.ok(q.getPost(db, keep) !== null);
  assert.ok(!q.postHeaders(db, boardId, 0, 100).some((h) => h.id === gone));
  assert.equal(q.postHeaders(db, boardId, 0, 100).find((h) => h.id === keep)?.replies, 1);
  assert.equal(q.countReplies(db, keep), 1);
  assert.deepEqual(
    q.fetchReplies(db, keep, 0, 10).map((r) => r.id),
    [rKeep],
  );
  assert.equal(q.countPostsForUser(db, userId), 1);
});

test('upgrading a version-3 database keeps its rows and adds the new columns', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  runMigrations(db, 3);
  seedDatabase(db);
  const u = createUser(db, 'oldtimer', 'pw');
  assert.ok(u !== null);
  const board = q.listBoards(db)[0];
  assert.ok(board !== undefined);
  const pid = q.insertPost(db, board.id, u.id, 'before', 'the upgrade');
  const run = insertRun(db, { userId: u.id, seed: 1, score: 5, turns: 1, artifacts: 0, outcome: 'DIED' });

  runMigrations(db, 4);
  runMigrations(db, 4); // idempotent: nothing left to run

  const v = db.prepare('PRAGMA user_version').get() as { user_version: number };
  assert.equal(v.user_version, 4);
  assert.ok(q.getPost(db, pid) !== null);
  const row = db.prepare('SELECT tournament FROM door_runs WHERE id = ?').get(run.runId) as {
    tournament: number;
  };
  assert.equal(row.tournament, 0);
});
