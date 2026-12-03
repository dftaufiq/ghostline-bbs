// Door-game data layer (door-game task 1; REQ-4.1, REQ-5.1).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../src/data/db.js';
import { createUser } from '../../src/data/users.js';
import { insertRun, personalBest, topRuns } from '../../src/data/doorRuns.js';

function setup() {
  const db = openDatabase(':memory:');
  const a = createUser(db, 'nightowl', 'pw');
  const b = createUser(db, 'zerocool', 'pw');
  assert.ok(a !== null && b !== null);
  return { db, a: a.id, b: b.id };
}

const base = { seed: 1993, turns: 10, artifacts: 4 } as const;

test('schema: tables, index, and user_version 3 exist', () => {
  const { db } = setup();
  const names = (
    db.prepare("SELECT name FROM sqlite_master WHERE type IN ('table','index')").all() as {
      name: string;
    }[]
  ).map((r) => r.name);
  for (const n of ['door_runs', 'user_best', 'idx_door_runs_board']) {
    assert.ok(names.includes(n), n);
  }
  const v = db.prepare('PRAGMA user_version').get() as { user_version: number };
  assert.equal(v.user_version, 3);
});

test('first escape creates the best; a lower escape leaves it intact', () => {
  const { db, a } = setup();
  const r1 = insertRun(db, { ...base, userId: a, score: 400, outcome: 'ESCAPED' });
  assert.equal(r1.previousBest, null);
  assert.equal(r1.newBest, 400);
  assert.equal(r1.improved, true);
  const r2 = insertRun(db, { ...base, userId: a, score: 300, outcome: 'ESCAPED' });
  assert.equal(r2.previousBest, 400);
  assert.equal(r2.newBest, 400);
  assert.equal(r2.improved, false);
  assert.deepEqual({ ...personalBest(db, a) }, { user_id: a, best_score: 400, run_id: r1.runId });
});

test('a higher escape replaces the best and records the run id', () => {
  const { db, a } = setup();
  insertRun(db, { ...base, userId: a, score: 300, outcome: 'ESCAPED' });
  const r = insertRun(db, { ...base, userId: a, score: 450, outcome: 'ESCAPED' });
  assert.equal(r.previousBest, 300);
  assert.equal(r.improved, true);
  assert.equal(personalBest(db, a)?.run_id, r.runId);
});

test('a death is logged but never touches user_best', () => {
  const { db, a } = setup();
  insertRun(db, { ...base, userId: a, score: 0, artifacts: 1, outcome: 'DIED' });
  assert.equal(personalBest(db, a), null);
  assert.equal(topRuns(db, 10).length, 1);
});

test('topRuns: score desc, ties by lower run id, with handles; limit applies', () => {
  const { db, a, b } = setup();
  const r1 = insertRun(db, { ...base, userId: a, score: 300, outcome: 'ESCAPED' });
  const r2 = insertRun(db, { ...base, userId: b, score: 500, outcome: 'ESCAPED' });
  const r3 = insertRun(db, { ...base, userId: b, score: 300, outcome: 'ESCAPED' });
  const rows = topRuns(db, 10);
  assert.deepEqual(
    rows.map((r) => r.id),
    [r2.runId, r1.runId, r3.runId],
  );
  assert.equal(rows[0]?.handle, 'zerocool');
  assert.equal(topRuns(db, 2).length, 2);
});

test('insertRun rolls back fully when the user does not exist', () => {
  const { db, a } = setup();
  assert.throws(() => insertRun(db, { ...base, userId: 9999, score: 1, outcome: 'ESCAPED' }));
  assert.equal(topRuns(db, 10).length, 0);
  // The connection is still usable (no dangling transaction).
  insertRun(db, { ...base, userId: a, score: 1, outcome: 'ESCAPED' });
  assert.equal(topRuns(db, 10).length, 1);
});
