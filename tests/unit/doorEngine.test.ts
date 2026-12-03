// Door-game commands + engine (door-game tasks 4-5; REQ-2.1, REQ-2.2, REQ-4.1).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDoorCommand } from '../../src/door/commands.js';
import {
  finalize,
  initialState,
  renderRoom,
  step,
  turnsBonus,
  type RunState,
} from '../../src/door/engine.js';

function play(lines: string[], seed = 1993) {
  let state = initialState(seed);
  const outputs: string[][] = [];
  for (const l of lines) {
    const r = step(state, l);
    state = r.state;
    outputs.push(r.output);
  }
  return { state, outputs };
}

test('parser: letters, words, case-insensitive aliases', () => {
  assert.deepEqual(parseDoorCommand('n'), { kind: 'move', dir: 'N' });
  assert.deepEqual(parseDoorCommand('  WeSt '), { kind: 'move', dir: 'W' });
  assert.deepEqual(parseDoorCommand('go south'), { kind: 'move', dir: 'S' });
  assert.deepEqual(parseDoorCommand('I'), { kind: 'inv' });
  assert.deepEqual(parseDoorCommand('inventory'), { kind: 'inv' });
  assert.deepEqual(parseDoorCommand('l'), { kind: 'look' });
  assert.deepEqual(parseDoorCommand('q'), { kind: 'quit' });
  assert.deepEqual(parseDoorCommand('SCORE'), { kind: 'score' });
  assert.deepEqual(parseDoorCommand('scores'), { kind: 'scores' });
  assert.deepEqual(parseDoorCommand('help'), { kind: 'help' });
  assert.deepEqual(parseDoorCommand('Take Bone Whistle'), { kind: 'take', item: 'bone whistle' });
  assert.deepEqual(parseDoorCommand('get modem'), { kind: 'take', item: 'modem' });
});

test('parser: junk and prototype names are unknown', () => {
  assert.deepEqual(parseDoorCommand(''), { kind: 'unknown', raw: '' });
  assert.equal(parseDoorCommand('xyzzy').kind, 'unknown');
  assert.equal(parseDoorCommand('constructor').kind, 'unknown');
  assert.equal(parseDoorCommand('__proto__').kind, 'unknown');
  assert.equal(parseDoorCommand('n n').kind, 'unknown');
  assert.equal(parseDoorCommand('\x1b[31mN\x1b[0m').kind, 'move');
});

test('initialState: entry room, empty pack, zero score', () => {
  const s = initialState(1993);
  assert.deepEqual(s, {
    seed: 1993,
    roomId: 0,
    turns: 0,
    inventory: [],
    score: 0,
    status: 'playing',
  });
  const room = renderRoom(s);
  assert.equal(room[0], 'The Descent');
  assert.ok(room.includes('Exits: south, east.'));
});

test('step is deterministic and does not mutate its input', () => {
  const s = initialState(1993);
  const frozen = JSON.stringify(s);
  const a = step(s, 's');
  const b = step(s, 's');
  assert.deepEqual(a, b);
  assert.equal(JSON.stringify(s), frozen);
});

test('moves through exits; missing exit is refused without a turn', () => {
  const wall = step(initialState(1993), 'n');
  assert.deepEqual(wall.output, ['The wall is unimpressed.']);
  assert.equal(wall.tookTurn, false);
  assert.equal(wall.state.turns, 0);
  const ok = step(initialState(1993), 'south');
  assert.equal(ok.tookTurn, true);
  assert.equal(ok.state.roomId, 4);
  assert.equal(ok.state.turns, 1);
  assert.equal(ok.output[0], 'Hall of Busy Signals');
});

test('unknown command: in-world line, no turn, state unchanged', () => {
  const s = initialState(1993);
  const r = step(s, 'dance');
  assert.equal(r.tookTurn, false);
  assert.deepEqual(r.state, s);
  assert.ok(r.output.length > 0);
});

test('take awards points; wrong item or room gets a refusal with no turn', () => {
  // Seed 1993: modem (80) is in room 4, one move south of the entry.
  const { state, outputs } = play(['s', 'take modem']);
  assert.equal(state.score, 80);
  assert.deepEqual(state.inventory, ['modem']);
  assert.equal(state.turns, 2);
  assert.ok((outputs[1] ?? []).join(' ').includes('+80'));
  const again = step(state, 'take modem');
  assert.equal(again.tookTurn, false);
  assert.equal(again.state.score, 80);
  assert.equal(step(initialState(1993), 'take modem').tookTurn, false);
  assert.equal(step(initialState(1993), 'take').output[0], 'Take what?');
});

test('item matching: baud, full name, or one word of the name', () => {
  for (const q of ['modem', '2400', 'modem of last rites', 'rites', '2400 baud modem of last rites']) {
    assert.equal(play(['s', `take ${q}`]).state.score, 80, q);
  }
});

test('inv and score list items with values and the running score', () => {
  const { outputs } = play(['s', 'take modem', 'inv', 'score']);
  assert.ok((outputs[2] ?? []).some((l) => l.includes('2400 baud Modem of Last Rites (80 pts)')));
  assert.ok((outputs[3] ?? [])[0]?.startsWith('Score: 80'));
  assert.equal(step(initialState(1993), 'i').output[0], 'You carry nothing. Light packer.');
});

test('help lists the documented commands', () => {
  const text = step(initialState(1993), 'help').output.join('\n');
  for (const w of ['LOOK', 'TAKE', 'INV', 'SCORE', 'QUIT']) assert.ok(text.includes(w), w);
});

test('look costs a turn and re-renders the room', () => {
  const r = step(initialState(1993), 'look');
  assert.equal(r.tookTurn, true);
  assert.equal(r.output[0], 'The Descent');
});

test('quit ends the run unrecorded with score 0 in finalize', () => {
  const r = step(initialState(1993), 'quit');
  assert.equal(r.state.status, 'quit');
  assert.equal(finalize(r.state).score, 0);
  const after = step(r.state, 'n');
  assert.deepEqual(after.output, ['This run is over.']);
});

test('gate: a bare sprint cannot win', () => {
  const { state, outputs } = play(['s', 's', 'e', 'e', 'e']);
  assert.equal(state.roomId, 10);
  assert.equal(state.status, 'playing');
  assert.ok((outputs[4] ?? [])[0]?.includes('hatch will not budge'));
});

test('scripted winning run on seed 1993 escapes with 495', () => {
  const script = ['s', 'take modem', 's', 'e', 'take card', 'n', 'e', 'take handset', 's', 'take coil', 'e'];
  const { state, outputs } = play(script);
  assert.equal(state.status, 'escaped');
  assert.equal(state.turns, 11);
  const out = finalize(state);
  assert.deepEqual(out, { score: 350 + 145, turns: 11, artifacts: 4, status: 'escaped' });
  assert.ok((outputs.at(-1) ?? []).join(' ').includes('Final: 495'));
});

test('stepping an escaped run adds nothing', () => {
  const { state } = play(['s', 'take modem', 's', 'e', 'take card', 'n', 'e', 'take handset', 's', 'take coil', 'e']);
  const r = step(state, 'take relic');
  assert.deepEqual(r.state, state);
});

test('turns bonus boundaries: 0, 40, 60+ turns', () => {
  assert.equal(turnsBonus(0), 200);
  assert.equal(turnsBonus(1), 195);
  assert.equal(turnsBonus(39), 5);
  assert.equal(turnsBonus(40), 0);
  assert.equal(turnsBonus(60), 0);
  assert.equal(turnsBonus(500), 0);
});

test('finalize: escape adds bonus, death is 0, playing is artifacts only', () => {
  const base: RunState = {
    seed: 1993,
    roomId: 11,
    turns: 20,
    inventory: ['whistle', 'handset', 'modem', 'coil'],
    score: 260,
    status: 'escaped',
  };
  assert.equal(finalize(base).score, 260 + 100);
  assert.equal(finalize({ ...base, status: 'dead' }).score, 0);
  assert.equal(finalize({ ...base, status: 'quit' }).score, 0);
  assert.equal(finalize({ ...base, status: 'playing' }).score, 260);
  assert.equal(finalize({ ...base, turns: 59 }).score, 260);
});

test('a stalled run dies at the turn cap', () => {
  let s = initialState(1993);
  // Shuffle between two rooms; either the carrier or the cap kills the run.
  for (let i = 0; i < 100 && s.status === 'playing'; i++) {
    s = step(s, i % 2 === 0 ? 's' : 'n').state;
  }
  assert.equal(s.status, 'dead');
  assert.ok(s.turns <= 60);
});

test('huge and hostile lines are handled in-world', () => {
  const r = step(initialState(1993), 'x'.repeat(1_000_000));
  assert.equal(r.tookTurn, false);
  assert.ok(r.output.every((l) => l.length <= 80));
});

test('an internal engine failure ends the run (REQ-7.1) instead of looping', async () => {
  const { step, initialState } = await import('../../src/door/engine.js');
  const s = initialState(1993);
  const r = step(s, null as never);
  assert.equal(r.state.status, 'quit');
  assert.match(r.output.join(' '), /flickers/);
});
