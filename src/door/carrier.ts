// Phantom Carrier schedule (pure). The whole walk is precomputed per seed;
// nothing here is random at step time (REQ-3.1, design: Determinism).

/** Adjacency list: adjacency[roomId] = neighboring room ids. */
export type Adjacency = readonly (readonly number[])[];

/** Schedule length. Below the 99-turn cap, so a stalled run dies. */
export const MAX_TURNS = 60;

/**
 * Build the carrier's room-per-turn list. Index t is the carrier's room
 * after t player turns. It starts at least 4 steps from the entry room and
 * each turn either lingers or moves to a neighbor.
 */
export function buildCarrierSchedule(
  adjacency: Adjacency,
  entryRoom: number,
  rng: () => number,
): number[] {
  const dist = distancesFrom(adjacency, entryRoom);
  const far: number[] = [];
  dist.forEach((d, room) => {
    if (d >= 4) far.push(room);
  });
  const candidates = far.length > 0 ? far : adjacency.map((_, i) => i).filter((i) => i !== entryRoom);
  let room = candidates[Math.floor(rng() * candidates.length)] ?? 0;
  const schedule: number[] = [room];
  while (schedule.length < MAX_TURNS) {
    const next = adjacency[room] ?? [];
    if (next.length > 0 && rng() < 0.75) {
      room = next[Math.floor(rng() * next.length)] ?? room;
    }
    schedule.push(room);
  }
  return schedule;
}

/** Carrier's room after `turns` player turns (clamped to the schedule). */
export function carrierAt(schedule: readonly number[], turns: number): number {
  const t = Math.max(0, Math.min(Math.trunc(turns) || 0, schedule.length - 1));
  return schedule[t] ?? -1;
}

/**
 * Faint-line-noise hint: true when the carrier (at this turn count) is in a
 * room adjacent to `roomId`. Deterministic in (schedule, adjacency, turns, room).
 */
export function carrierHint(
  schedule: readonly number[],
  adjacency: Adjacency,
  turns: number,
  roomId: number,
): boolean {
  const c = carrierAt(schedule, turns);
  return (adjacency[roomId] ?? []).includes(c);
}

function distancesFrom(adjacency: Adjacency, start: number): number[] {
  const dist = adjacency.map(() => Infinity);
  dist[start] = 0;
  const queue = [start];
  for (let i = 0; i < queue.length; i++) {
    const cur = queue[i] as number;
    for (const n of adjacency[cur] ?? []) {
      if (dist[n] === Infinity) {
        dist[n] = (dist[cur] as number) + 1;
        queue.push(n);
      }
    }
  }
  return dist;
}
