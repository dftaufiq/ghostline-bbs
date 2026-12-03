// World + carrier schedule (door-game tasks 2-3; REQ-2.2, REQ-3.1, REQ-4.1).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ARTIFACTS,
  ENTRY_ROOM,
  EXIT_ROOM,
  buildWorld,
  mulberry32,
} from '../../src/door/world.js';
import { MAX_TURNS, carrierAt, carrierHint } from '../../src/door/carrier.js';
import { initialState, renderRoom, step } from '../../src/door/engine.js';

test('mulberry32 is deterministic and in [0,1)', () => {
  const a = mulberry32(42);
  const b = mulberry32(42);
  for (let i = 0; i < 100; i++) {
    const x = a();
    assert.equal(x, b());
    assert.ok(x >= 0 && x < 1);
  }
  assert.notEqual(mulberry32(1)(), mulberry32(2)());
});

test('buildWorld: same seed gives a deep-equal world', () => {
  assert.deepEqual(buildWorld(1993), buildWorld(1993));
  assert.deepEqual(buildWorld(7), buildWorld(7));
});

test('different seeds change artifact placement', () => {
  const seen = new Set<string>();
  for (let s = 0; s < 20; s++) seen.add(JSON.stringify(buildWorld(s).placement));
  assert.ok(seen.size > 1);
});

test('seed 1993 shape is pinned', () => {
  const w = buildWorld(1993);
  assert.equal(w.rooms.length, 12);
  assert.equal(ARTIFACTS.length, 6);
  assert.deepEqual(
    ARTIFACTS.map((a) => a.points),
    [30, 50, 80, 100, 120, 150],
  );
  assert.deepEqual(w.placement, {
    whistle: 3,
    handset: 6,
    modem: 4,
    coil: 10,
    card: 9,
    relic: 2,
  });
  assert.equal(w.schedule.length, MAX_TURNS);
  assert.ok(MAX_TURNS < 99);
  assert.equal(w.schedule[0], 11);
});

test('map invariants: symmetric exits, connected, artifacts apart from entry/exit', () => {
  for (const seed of [0, 1, 1993, 424242]) {
    const w = buildWorld(seed);
    const opposite = { N: 'S', S: 'N', E: 'W', W: 'E' } as const;
    for (const room of w.rooms) {
      for (const [dir, to] of Object.entries(room.exits) as [keyof typeof opposite, number][]) {
        assert.equal(w.rooms[to]?.exits[opposite[dir]], room.id);
      }
      for (const line of [room.name, room.description]) assert.ok(line.length <= 76);
    }
    const reached = new Set([ENTRY_ROOM]);
    for (const id of reached) for (const n of w.adjacency[id] ?? []) reached.add(n);
    assert.equal(reached.size, 12);
    const rooms = Object.values(w.placement);
    assert.equal(new Set(rooms).size, 6);
    assert.ok(!rooms.includes(ENTRY_ROOM) && !rooms.includes(EXIT_ROOM));
  }
});

test('carrier schedule: deterministic, valid rooms, steps along exits, starts away from entry', () => {
  for (const seed of [0, 5, 1993, 99999]) {
    const a = buildWorld(seed).schedule;
    assert.deepEqual(a, buildWorld(seed).schedule);
    const w = buildWorld(seed);
    assert.notEqual(a[0], ENTRY_ROOM);
    for (let t = 0; t < a.length; t++) {
      const room = a[t] as number;
      assert.ok(room >= 0 && room < 12);
      if (t > 0) {
        const prev = a[t - 1] as number;
        assert.ok(prev === room || (w.adjacency[prev] ?? []).includes(room));
      }
    }
  }
});

test('carrierAt clamps out-of-range turns', () => {
  const s = buildWorld(1993).schedule;
  assert.equal(carrierAt(s, -5), s[0]);
  assert.equal(carrierAt(s, 10_000), s[s.length - 1]);
  assert.equal(carrierAt(s, Number.NaN), s[0]);
});

test('adjacent rooms hint deterministically', () => {
  const w = buildWorld(1993);
  for (let t = 0; t < MAX_TURNS; t++) {
    const c = carrierAt(w.schedule, t);
    for (const room of w.rooms) {
      const expected = (w.adjacency[room.id] ?? []).includes(c);
      assert.equal(carrierHint(w.schedule, w.adjacency, t, room.id), expected);
      assert.equal(carrierHint(w.schedule, w.adjacency, t, room.id), expected);
    }
  }
});

test('hint line appears in the rendered room when the carrier is next door', () => {
  const w = buildWorld(1993);
  const s = initialState(1993);
  for (let t = 0; t < 5; t++) {
    const state = { ...s, turns: t };
    const lines = renderRoom(state);
    const hinted = lines.some((l) => l.includes('line noise'));
    assert.equal(hinted, carrierHint(w.schedule, w.adjacency, t, state.roomId));
  }
});

test('carrier encounter ends the run with a death and score 0', () => {
  // Seed 1993: carrier is at room 7 after turn 2, 3 after turn 3. Put the
  // player in room 3 with one turn left to spend and walk into it.
  const w = buildWorld(1993);
  let t = -1;
  for (let i = 0; i < MAX_TURNS - 1; i++) {
    const c = w.schedule[i + 1] as number;
    if (c !== EXIT_ROOM && (w.adjacency[w.schedule[i + 1] as number] ?? []).length > 0) {
      t = i;
      break;
    }
  }
  assert.ok(t >= 0);
  const target = w.schedule[t + 1] as number;
  // LOOK costs a turn and the carrier arrives in the player's room.
  const state = { ...initialState(1993), turns: t, roomId: target };
  const r = step(state, 'look');
  assert.equal(r.state.status, 'dead');
  assert.equal(r.event, 'DEATH');
  assert.ok(r.output.join('\n').includes('Carrier'));
});
