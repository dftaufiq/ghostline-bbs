// Door engine PBT (door-game task 6; REQ-4.1, REQ-7.1).
// Score monotonicity over command folds, never-throw with a state invariant
// on arbitrary strings, and finalize bonus bounds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import {
  finalize,
  initialState,
  step,
  turnsBonus,
  type RunState,
} from '../../src/door/engine.js';
import { ARTIFACTS, EXIT_ROOM, GATE_MIN_ARTIFACTS, MAX_BONUS, artifactById } from '../../src/door/world.js';
import { MAX_TURNS } from '../../src/door/carrier.js';

/** Valid command alphabet: every verb the game knows, plus junk. */
const word = fc.constantFrom(
  'n', 's', 'e', 'w', 'north', 'look', 'inv', 'score', 'scores', 'help', 'xyzzy', '',
  ...ARTIFACTS.map((a) => `take ${a.id}`),
  ...ARTIFACTS.map((a) => `take ${a.baud}`),
);
const script = fc.array(word, { minLength: 0, maxLength: 80 });
const seeds = fc.constantFrom(0, 1, 7, 1993, 424242);

function invariant(s: RunState): void {
  assert.ok(['playing', 'dead', 'escaped', 'quit'].includes(s.status));
  assert.ok(Number.isInteger(s.roomId) && s.roomId >= 0 && s.roomId < 12);
  assert.ok(Number.isInteger(s.turns) && s.turns >= 0 && s.turns <= MAX_TURNS);
  assert.equal(new Set(s.inventory).size, s.inventory.length);
  const sum = s.inventory.reduce((n, id) => n + (artifactById(id)?.points ?? 0), 0);
  assert.equal(s.score, sum);
  if (s.status === 'escaped') {
    assert.equal(s.roomId, EXIT_ROOM);
    assert.ok(s.inventory.length >= GATE_MIN_ARTIFACTS);
  }
}

test('score never decreases across any command fold', () => {
  fc.assert(
    fc.property(seeds, script, (seed: number, cmds: string[]) => {
      let state = initialState(seed);
      for (const c of cmds) {
        const next = step(state, c).state;
        assert.ok(next.score >= state.score);
        assert.ok(finalize(next).score >= 0);
        if (next.status === 'playing') {
          assert.ok(finalize(next).score >= next.score);
        }
        state = next;
      }
      return true;
    }),
  );
});

test('step never throws on arbitrary strings and keeps the state valid', () => {
  fc.assert(
    fc.property(seeds, fc.array(fc.string({ maxLength: 512 }), { maxLength: 40 }), (seed: number, lines: string[]) => {
      let state = initialState(seed);
      for (const line of lines) {
        const r = step(state, line);
        assert.ok(Array.isArray(r.output));
        assert.equal(typeof r.tookTurn, 'boolean');
        invariant(r.state);
        if (!r.tookTurn) assert.deepEqual(r.state.turns, state.turns);
        state = r.state;
      }
      return true;
    }),
  );
});

test('step is total on one huge line', () => {
  fc.assert(
    fc.property(fc.string({ minLength: 0, maxLength: 100_000 }), (line: string) => {
      invariant(step(initialState(1993), line).state);
      return true;
    }),
    { numRuns: 25 },
  );
});

test('step is a pure function of (state, command)', () => {
  fc.assert(
    fc.property(seeds, script, (seed: number, cmds: string[]) => {
      let state = initialState(seed);
      for (const c of cmds) {
        const snap = JSON.stringify(state);
        const a = step(state, c);
        const b = step(state, c);
        assert.deepEqual(a, b);
        assert.equal(JSON.stringify(state), snap);
        state = a.state;
      }
      return true;
    }),
  );
});

test('finalize bonus is bounded: 0 <= bonus <= 200, only on escape', () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 0, max: 200 }),
      fc.integer({ min: 0, max: 63 }),
      fc.constantFrom<RunState['status']>('playing', 'dead', 'escaped', 'quit'),
      (turns: number, mask: number, status: RunState['status']) => {
        const inventory = ARTIFACTS.filter((_, i) => (mask >> i) & 1).map((a) => a.id);
        const base = inventory.reduce((n, id) => n + (artifactById(id)?.points ?? 0), 0);
        const out = finalize({ seed: 1, roomId: 11, turns, inventory, score: base, status });
        const bonus = turnsBonus(turns);
        assert.ok(bonus >= 0 && bonus <= MAX_BONUS);
        if (status === 'escaped') assert.equal(out.score, base + bonus);
        else if (status === 'playing') assert.equal(out.score, base);
        else assert.equal(out.score, 0);
        assert.equal(out.artifacts, inventory.length);
        return true;
      },
    ),
  );
});
