// Door-game command parser (pure, total). PBT target (REQ-2.1, REQ-7.1).
import { normalizeLine } from '../session/parser.js';
import type { Dir } from './world.js';

export type DoorCommand =
  | { kind: 'move'; dir: Dir }
  | { kind: 'look' }
  | { kind: 'take'; item: string }
  | { kind: 'inv' }
  | { kind: 'score' }
  | { kind: 'scores' }
  | { kind: 'help' }
  | { kind: 'quit' }
  | { kind: 'unknown'; raw: string };

const MOVES: Record<string, Dir> = {
  N: 'N', NORTH: 'N',
  S: 'S', SOUTH: 'S',
  E: 'E', EAST: 'E',
  W: 'W', WEST: 'W',
};

const SIMPLE: Record<string, DoorCommand> = {
  L: { kind: 'look' },
  LOOK: { kind: 'look' },
  I: { kind: 'inv' },
  INV: { kind: 'inv' },
  INVENTORY: { kind: 'inv' },
  SCORE: { kind: 'score' },
  SCORES: { kind: 'scores' },
  HELP: { kind: 'help' },
  H: { kind: 'help' },
  '?': { kind: 'help' },
  Q: { kind: 'quit' },
  QUIT: { kind: 'quit' },
};

/** Never throws; always returns a member of DoorCommand. */
export function parseDoorCommand(input: string): DoorCommand {
  const line = normalizeLine(input);
  if (line.length === 0) return { kind: 'unknown', raw: '' };
  const parts = line.split(/\s+/);
  const head = (parts[0] ?? '').toUpperCase();
  const rest = parts.slice(1).join(' ');
  if (parts.length === 1) {
    const move = MOVES[head];
    if (move !== undefined && Object.hasOwn(MOVES, head)) return { kind: 'move', dir: move };
    if (Object.hasOwn(SIMPLE, head)) return { ...(SIMPLE[head] as DoorCommand) };
  }
  if (head === 'TAKE' || head === 'GET' || head === 'T') {
    return { kind: 'take', item: rest.toLowerCase() };
  }
  if ((head === 'GO' || head === 'WALK') && parts.length === 2) {
    const move = Object.hasOwn(MOVES, (parts[1] ?? '').toUpperCase())
      ? MOVES[(parts[1] ?? '').toUpperCase()]
      : undefined;
    if (move !== undefined) return { kind: 'move', dir: move };
  }
  return { kind: 'unknown', raw: line };
}
