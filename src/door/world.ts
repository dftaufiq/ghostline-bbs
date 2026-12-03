// Crypt of the Dead Modem: the world (pure). A fixed 12-room map on a 4x3
// grid; the seed varies artifact placement and the carrier schedule.
import { buildCarrierSchedule, type Adjacency } from './carrier.js';

export type Dir = 'N' | 'S' | 'E' | 'W';
export type ItemId = 'whistle' | 'handset' | 'modem' | 'coil' | 'card' | 'relic';

export interface Artifact {
  id: ItemId;
  baud: string;
  name: string;
  points: number;
}

/** Baud-rate artifacts and their point values (REQ-4.1). */
export const ARTIFACTS: readonly Artifact[] = [
  { id: 'whistle', baud: '300', name: 'Bone Whistle', points: 30 },
  { id: 'handset', baud: '1200', name: 'Dusty Handset', points: 50 },
  { id: 'modem', baud: '2400', name: 'Modem of Last Rites', points: 80 },
  { id: 'coil', baud: '9600', name: 'Copper Coil', points: 100 },
  { id: 'card', baud: '14.4k', name: 'Ghost Card', points: 120 },
  { id: 'relic', baud: '28.8k', name: 'Relic of the Carrier', points: 150 },
];

export const ENTRY_ROOM = 0;
export const EXIT_ROOM = 11;
/** Artifacts needed before the exit gate opens (REQ-4.1). */
export const GATE_MIN_ARTIFACTS = 4;
export const DEFAULT_TOURNAMENT_SEED = 1993;
export const MAX_BONUS = 200;
export const BONUS_PER_TURN = 5;

export interface Room {
  id: number;
  name: string;
  description: string;
  exits: Partial<Record<Dir, number>>;
}

export interface World {
  seed: number;
  rooms: readonly Room[];
  adjacency: Adjacency;
  /** artifactRoom[itemId] = room id where it starts. */
  placement: Readonly<Record<ItemId, number>>;
  /** Carrier room after t turns. */
  schedule: readonly number[];
}

const COLS = 4;

// Room table; ids are row * 4 + col. Descriptions stay under 76 columns.
const ROOM_TEXT: readonly [string, string][] = [
  ['The Descent', 'Wet stone steps end at a door marked NO CARRIER.'],
  ['Cable Vault', 'Dead phone cable hangs in loops from the ceiling.'],
  ['The Dial Tone Hall', 'A flat hum fills the air. Nobody is dialing.'],
  ['Ossuary of Parity', 'Bones stacked in rows of eight, one always missing.'],
  ['Hall of Busy Signals', 'Every door here answers with a short, rude beep.'],
  ['Static Chapel', 'A pulpit of burnt capacitors. The hymnal is all noise.'],
  ['The Handshake Gallery', 'Statues of hands, frozen mid-negotiation.'],
  ['Crypt of Lost Packets', 'Small stone boxes. All of them are empty.'],
  ['The Switchboard', 'A wall of unplugged jacks. Someone has been busy.'],
  ['Pit of Timeouts', 'You wait here a long time. Then longer.'],
  ['Antechamber', 'The air smells like warm plastic and old ozone.'],
  ['The Surface Hatch', 'A rusted hatch. Daylight, allegedly, is on the other side.'],
];

// Grid links (a, b). Missing on purpose: 1-5 and 6-7.
const LINKS: readonly [number, number][] = [
  [0, 1], [1, 2], [2, 3],
  [4, 5], [5, 6],
  [8, 9], [9, 10], [10, 11],
  [0, 4], [2, 6], [3, 7],
  [4, 8], [5, 9], [6, 10], [7, 11],
];

function buildRooms(): Room[] {
  const rooms: Room[] = ROOM_TEXT.map(([name, description], id) => ({
    id,
    name,
    description,
    exits: {},
  }));
  for (const [a, b] of LINKS) {
    const ra = rooms[a] as Room;
    const rb = rooms[b] as Room;
    if (b - a === 1) {
      ra.exits.E = b;
      rb.exits.W = a;
    } else if (b - a === COLS) {
      ra.exits.S = b;
      rb.exits.N = a;
    }
  }
  return rooms;
}

const ROOMS: readonly Room[] = buildRooms();
const ADJACENCY: Adjacency = ROOMS.map((r) => Object.values(r.exits) as number[]);

/** mulberry32: tiny deterministic PRNG, uint32 seed, floats in [0, 1). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Seed from the environment at the process edge; the engine never calls this. */
export function tournamentSeed(): number {
  const n = Number(process.env.GHOSTLINE_TOURNAMENT_SEED);
  return Number.isInteger(n) && n >= 0 ? n : DEFAULT_TOURNAMENT_SEED;
}

/** Pure: same seed, deep-equal world. */
export function buildWorld(seed: number): World {
  const s = Number.isFinite(seed) ? Math.trunc(seed) : DEFAULT_TOURNAMENT_SEED;
  const rng = mulberry32(s);
  // Artifacts go in distinct rooms, never the entry or the exit.
  const pool: number[] = [];
  for (let i = 0; i < ROOMS.length; i++) {
    if (i !== ENTRY_ROOM && i !== EXIT_ROOM) pool.push(i);
  }
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [pool[i], pool[j]] = [pool[j] as number, pool[i] as number];
  }
  const placement = {} as Record<ItemId, number>;
  ARTIFACTS.forEach((a, i) => {
    placement[a.id] = pool[i] as number;
  });
  const schedule = buildCarrierSchedule(ADJACENCY, ENTRY_ROOM, rng);
  return { seed: s, rooms: ROOMS, adjacency: ADJACENCY, placement, schedule };
}

export function artifactById(id: string): Artifact | undefined {
  return ARTIFACTS.find((a) => a.id === id);
}
