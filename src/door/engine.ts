// Door-game engine (pure, total). No I/O, no clock, no Math.random.
// step(state, command) is a pure function of its arguments (REQ-2.2).
import { parseDoorCommand, type DoorCommand } from './commands.js';
import { carrierAt, carrierHint, MAX_TURNS } from './carrier.js';
import {
  ARTIFACTS,
  BONUS_PER_TURN,
  EXIT_ROOM,
  ENTRY_ROOM,
  GATE_MIN_ARTIFACTS,
  MAX_BONUS,
  artifactById,
  buildWorld,
  type Artifact,
  type Dir,
  type ItemId,
  type World,
} from './world.js';

export type RunStatus = 'playing' | 'dead' | 'escaped' | 'quit';

export interface RunState {
  seed: number;
  roomId: number;
  turns: number;
  inventory: ItemId[];
  score: number;
  status: RunStatus;
}

export type StepEvent = 'PICKUP' | 'DEATH' | 'ESCAPE';

export interface StepResult {
  state: RunState;
  output: string[];
  tookTurn: boolean;
  event?: StepEvent;
}

export interface RunOutcome {
  score: number;
  turns: number;
  artifacts: number;
  status: RunStatus;
}

const DIR_NAMES: Record<Dir, string> = { N: 'north', S: 'south', E: 'east', W: 'west' };
const DIR_ORDER: readonly Dir[] = ['N', 'S', 'E', 'W'];

const worldCache = new Map<number, World>();
/** Pure memoization of buildWorld; bounded so arbitrary seeds cannot leak. */
function worldFor(seed: number): World {
  let w = worldCache.get(seed);
  if (w === undefined) {
    if (worldCache.size >= 16) worldCache.clear();
    w = buildWorld(seed);
    worldCache.set(seed, w);
  }
  return w;
}

export function initialState(seed: number): RunState {
  return {
    seed: Number.isFinite(seed) ? Math.trunc(seed) : 0,
    roomId: ENTRY_ROOM,
    turns: 0,
    inventory: [],
    score: 0,
    status: 'playing',
  };
}

export function turnsBonus(turns: number): number {
  return Math.max(0, MAX_BONUS - BONUS_PER_TURN * turns);
}

function inventoryPoints(inventory: readonly ItemId[]): number {
  let sum = 0;
  for (const id of inventory) sum += artifactById(id)?.points ?? 0;
  return sum;
}

/** Score = artifact values + turns bonus (escape only). Death and quit score 0. */
export function finalize(state: RunState): RunOutcome {
  const base = inventoryPoints(state.inventory);
  let score: number;
  switch (state.status) {
    case 'escaped':
      score = base + turnsBonus(state.turns);
      break;
    case 'playing':
      score = base;
      break;
    default:
      score = 0;
  }
  return { score, turns: state.turns, artifacts: state.inventory.length, status: state.status };
}

/** Items lying in a room (not yet taken). */
export function itemsInRoom(world: World, state: RunState, roomId: number): Artifact[] {
  return ARTIFACTS.filter(
    (a) => world.placement[a.id] === roomId && !state.inventory.includes(a.id),
  );
}

/** Room name, description, exits, contents and carrier hint, all <= 80 cols. */
export function renderRoom(state: RunState): string[] {
  const world = worldFor(state.seed);
  const room = world.rooms[state.roomId];
  if (room === undefined) return ['The crypt is dark.'];
  const lines = [room.name, room.description];
  const exits = DIR_ORDER.filter((d) => room.exits[d] !== undefined).map((d) => DIR_NAMES[d]);
  lines.push(`Exits: ${exits.join(', ')}.`);
  for (const a of itemsInRoom(world, state, room.id)) {
    lines.push(`You see the ${a.baud} baud ${a.name} here. (${a.points} pts)`);
  }
  if (state.roomId === EXIT_ROOM) {
    lines.push(`The hatch needs ${GATE_MIN_ARTIFACTS} artifacts to open.`);
  }
  if (carrierHint(world.schedule, world.adjacency, state.turns, state.roomId)) {
    lines.push('Faint line noise crackles from the next room over.');
  }
  return lines;
}

function refuse(state: RunState, line: string): StepResult {
  return { state, output: [line], tookTurn: false };
}

function matchItem(query: string): Artifact | undefined {
  const q = query.trim().toLowerCase();
  if (q.length === 0) return undefined;
  return ARTIFACTS.find((a) => {
    const name = a.name.toLowerCase();
    return (
      q === a.id ||
      q === name ||
      q === a.baud ||
      q === `${a.baud} baud ${name}` ||
      name.split(' ').includes(q)
    );
  });
}

/** Advance the world one turn after a successful action; may kill the run. */
function advance(next: RunState, world: World, output: string[], event?: StepEvent): StepResult {
  const turns = next.turns + 1;
  let state: RunState = { ...next, turns };
  if (carrierAt(world.schedule, turns) === state.roomId) {
    state = { ...state, status: 'dead' };
    return {
      state,
      output: [
        ...output,
        'HISSSS. Screech. The Phantom Carrier is in the room with you.',
        'Well. That is the call dropped. Score: 0.',
      ],
      tookTurn: true,
      event: 'DEATH',
    };
  }
  if (turns >= MAX_TURNS) {
    state = { ...state, status: 'dead' };
    return {
      state,
      output: [
        ...output,
        'You dawdled. The Carrier found you. It had all night.',
        'Score: 0.',
      ],
      tookTurn: true,
      event: 'DEATH',
    };
  }
  return { state, output, tookTurn: true, ...(event === undefined ? {} : { event }) };
}

function stepCommand(state: RunState, cmd: DoorCommand, world: World): StepResult {
  switch (cmd.kind) {
    case 'quit':
      return {
        state: { ...state, status: 'quit' },
        output: ['You climb back up. I will keep the lights off. Nobody is counting.'],
        tookTurn: false,
      };
    case 'help':
      return {
        state,
        output: [
          'N S E W   move (or NORTH, SOUTH, EAST, WEST)',
          'LOOK      look around (costs a turn)',
          'TAKE <x>  pick up an artifact',
          'INV       list what you carry   SCORE  running score',
          'SCORES    the leaderboard       QUIT   leave the crypt',
        ],
        tookTurn: false,
      };
    case 'score':
      return {
        state,
        output: [`Score: ${state.score}. Turns: ${state.turns}.`],
        tookTurn: false,
      };
    case 'inv': {
      if (state.inventory.length === 0) {
        return { state, output: ['You carry nothing. Light packer.', `Score: ${state.score}`], tookTurn: false };
      }
      const lines = state.inventory.map((id) => {
        const a = artifactById(id);
        return a === undefined ? id : `${a.baud} baud ${a.name} (${a.points} pts)`;
      });
      return { state, output: [...lines, `Score: ${state.score}`], tookTurn: false };
    }
    case 'scores':
      // The shell renders the leaderboard from storage; the engine has no I/O.
      return { state, output: [], tookTurn: false };
    case 'unknown':
      return refuse(state, 'The crypt does not understand that. Type HELP.');
    case 'look':
      return advance(state, world, renderRoom(state));
    case 'move': {
      const room = world.rooms[state.roomId];
      const target = room?.exits[cmd.dir];
      if (target === undefined) return refuse(state, 'The wall is unimpressed.');
      if (target === EXIT_ROOM && state.inventory.length < GATE_MIN_ARTIFACTS) {
        return refuse(
          state,
          `The hatch will not budge. It wants ${GATE_MIN_ARTIFACTS} artifacts. You have ${state.inventory.length}.`,
        );
      }
      const moved: RunState = { ...state, roomId: target };
      if (target === EXIT_ROOM) {
        const turns = state.turns + 1;
        const escaped: RunState = { ...moved, turns, status: 'escaped' };
        const out = finalize(escaped);
        return {
          state: escaped,
          output: [
            'The hatch grinds open. Daylight. I had forgotten daylight.',
            `Artifacts: ${inventoryPoints(escaped.inventory)}  Turns bonus: ${turnsBonus(turns)}  Final: ${out.score}`,
          ],
          tookTurn: true,
          event: 'ESCAPE',
        };
      }
      return advance(moved, world, renderRoom(moved));
    }
    case 'take': {
      if (cmd.item.length === 0) return refuse(state, 'Take what?');
      const art = matchItem(cmd.item);
      if (
        art === undefined ||
        world.placement[art.id] !== state.roomId ||
        state.inventory.includes(art.id)
      ) {
        return refuse(state, 'Nothing like that here. Not even a ghost of one.');
      }
      const next: RunState = {
        ...state,
        inventory: [...state.inventory, art.id],
        score: state.score + art.points,
      };
      return advance(
        next,
        world,
        [`Taken: ${art.baud} baud ${art.name}. +${art.points}. It is warm. I would not ask.`, `Score: ${next.score}`],
        'PICKUP',
      );
    }
  }
}

/**
 * One step of the game. Accepts a raw line or an already parsed command.
 * Total: never throws, never mutates its input.
 */
export function step(state: RunState, command: DoorCommand | string): StepResult {
  try {
    if (state.status !== 'playing') {
      return refuse(state, 'This run is over.');
    }
    const cmd = typeof command === 'string' ? parseDoorCommand(command) : command;
    return stepCommand(state, cmd, worldFor(state.seed));
  } catch {
    // REQ-7.1: an unrecoverable run ends in-world. 'quit' abandons the run
    // without persisting it; the screen then returns to the menu.
    return {
      state: { ...state, status: 'quit' },
      output: ['The crypt flickers. Something broke on my end.'],
      tookTurn: false,
    };
  }
}
