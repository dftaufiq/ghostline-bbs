// Leaderboard PBT (door-game task 11; REQ-5.1): for arbitrary run sets,
// the board is strictly ordered by (score desc, id asc), loses no rows,
// and is derived entirely from storage.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { openDatabase } from '../../src/data/db.js';
import { createUser } from '../../src/data/users.js';
import { insertRun } from '../../src/data/doorRuns.js';
import { leaderboardText, renderRows, topRuns } from '../../src/door/leaderboard.js';

const runSet = fc.array(
  fc.record({
    who: fc.integer({ min: 0, max: 3 }),
    score: fc.integer({ min: 0, max: 700 }),
    died: fc.boolean(),
  }),
  { maxLength: 40 },
);

function seeded(runs: { who: number; score: number; died: boolean }[]) {
  const db = openDatabase(':memory:');
  const ids = ['ann', 'bob', 'cy', 'dee'].map((h) => {
    const u = createUser(db, h, 'pw');
    assert.ok(u !== null);
    return u.id;
  });
  const inserted = runs.map((r) =>
    insertRun(db, {
      userId: ids[r.who] as number,
      seed: 1993,
      score: r.died ? 0 : r.score,
      turns: 5,
      artifacts: 1,
      outcome: r.died ? 'DIED' : 'ESCAPED',
    }).runId,
  );
  return { db, inserted };
}

test('ranking is strictly (score desc, id asc) and loses no rows', () => {
  fc.assert(
    fc.property(runSet, (runs) => {
      const { db, inserted } = seeded(runs);
      const all = topRuns(db, 1000);
      assert.deepEqual([...all.map((r) => r.id)].sort((a, b) => a - b), [...inserted].sort((a, b) => a - b));
      for (let i = 1; i < all.length; i++) {
        const a = all[i - 1];
        const b = all[i];
        assert.ok(a !== undefined && b !== undefined);
        assert.ok(a.score > b.score || (a.score === b.score && a.id < b.id));
      }
      const top = topRuns(db, 10);
      assert.deepEqual(top, all.slice(0, 10));
    }),
    { numRuns: 60 },
  );
});

test('rendered board is derived from storage, one row per line, within 80 columns', () => {
  fc.assert(
    fc.property(runSet, (runs) => {
      const { db } = seeded(runs);
      const text = leaderboardText(db);
      assert.equal(text, leaderboardText(db));
      for (const line of text.split('\n')) assert.ok(line.length <= 80, line);
      const rows = topRuns(db, 10);
      if (rows.length > 0) assert.equal(renderRows(rows).length, rows.length + 1);
    }),
    { numRuns: 40 },
  );
});
