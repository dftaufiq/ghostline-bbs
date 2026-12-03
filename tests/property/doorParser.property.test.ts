// Door command parser PBT (door-game task 7; REQ-7.1).
// Arbitrary strings never throw and always yield a valid union member.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { parseDoorCommand, type DoorCommand } from '../../src/door/commands.js';

const KINDS = new Set(['move', 'look', 'take', 'inv', 'score', 'scores', 'help', 'quit', 'unknown']);

function isDoorCommand(v: DoorCommand): boolean {
  if (typeof v !== 'object' || v === null || !KINDS.has(v.kind)) return false;
  switch (v.kind) {
    case 'move':
      return ['N', 'S', 'E', 'W'].includes(v.dir);
    case 'take':
      return typeof v.item === 'string';
    case 'unknown':
      return typeof v.raw === 'string';
    default:
      return true;
  }
}

test('parseDoorCommand never throws on arbitrary strings, always a valid member', () => {
  fc.assert(
    fc.property(fc.string({ maxLength: 4096 }), (input: string) => {
      assert.ok(isDoorCommand(parseDoorCommand(input)));
      return true;
    }),
  );
});

test('parseDoorCommand never throws on very long input', () => {
  fc.assert(
    fc.property(fc.string({ minLength: 0, maxLength: 100_000 }), (input: string) => {
      assert.ok(isDoorCommand(parseDoorCommand(input)));
      return true;
    }),
    { numRuns: 25 },
  );
});

test('parseDoorCommand is case-insensitive on known verbs', () => {
  const verbs = ['n', 'north', 'look', 'inv', 'score', 'scores', 'help', 'quit', 'i', 'q'];
  fc.assert(
    fc.property(fc.constantFrom(...verbs), fc.array(fc.constantFrom(true, false), { minLength: 12, maxLength: 12 }), (verb: string, flips: boolean[]) => {
      const mixed = [...verb].map((c, i) => (flips[i] === true ? c.toUpperCase() : c)).join('');
      assert.deepEqual(parseDoorCommand(mixed), parseDoorCommand(verb));
      return true;
    }),
  );
});

test('parseDoorCommand is deterministic', () => {
  fc.assert(
    fc.property(fc.string({ maxLength: 512 }), (input: string) => {
      assert.deepEqual(parseDoorCommand(input), parseDoorCommand(input));
      return true;
    }),
  );
});
