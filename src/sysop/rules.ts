// The SysOp's rule engine (sysop-agent task 3; REQ-1.1, REQ-2.1, REQ-3.1,
// REQ-5.1). Pure: (Triggers, WorldSnapshot) -> SysOpAction[]. No clock, no
// database, no randomness. Same inputs, same actions, always.
import { hash32 } from '../chat/announcements.js';
import { findContentViolation } from './matcher.js';
import { inTournamentWindow } from './tournament.js';
import type {
  ChampionSnap,
  ContentSnap,
  RunSnap,
  SysOpAction,
  SysOpEvent,
  Triggers,
  WorldSnapshot,
} from './types.js';

export { inTournamentWindow, TOURNAMENT_WEEKDAY_UTC } from './tournament.js';

/** users.title holds every title held, joined with this separator. */
export const TITLE_SEPARATOR = ' / ';

/** sysop_meta key recording that a run has already earned its title. */
export function titledKey(runId: number): string {
  return `titled_run:${runId}`;
}

export interface TitleRule {
  title: string;
  citation: string;
  earned(run: RunSnap): boolean;
}

/**
 * Title rules, most prestigious first. Only escapes count: the dead
 * collect no honors. A run earns at most one new title, the first rule
 * here that it satisfies and the caller does not already hold.
 */
export const TITLE_RULES: readonly TitleRule[] = [
  {
    title: 'Chief Warden of the Dead Modem',
    citation: 'for escaping the Crypt with 500 points or more, a feat of the first rank',
    earned: (r) => r.outcome === 'ESCAPED' && r.score >= 500,
  },
  {
    title: 'Associate Grave Auditor',
    citation: 'for escaping the Crypt with 300 points or more, duly audited',
    earned: (r) => r.outcome === 'ESCAPED' && r.score >= 300,
  },
  {
    title: 'Tenured Revenant',
    citation: 'for three escapes from the Crypt, which is how tenure is earned here',
    earned: (r) => r.outcome === 'ESCAPED' && r.escapesThrough >= 3,
  },
  {
    title: 'Provisional Survivor, Form 1-A',
    citation: 'for a first escape from the Crypt, pending review by nobody',
    earned: (r) => r.outcome === 'ESCAPED' && r.escapesThrough >= 1,
  },
];

function minuteOfMs(ms: number): number {
  return Number.isFinite(ms) ? Math.floor(Math.abs(ms) / 60_000) : 0;
}

/**
 * Unreduced variant seed: hash(handle) + minute, same scheme as the
 * party-line announcements. compose.ts reduces it modulo the pool size.
 */
export function variantSeed(handle: string, atMs: number): number {
  return hash32(handle.toLowerCase()) + minuteOfMs(atMs);
}

function findContent(
  snap: WorldSnapshot,
  kind: ContentSnap['kind'],
  id: number,
): ContentSnap | undefined {
  return snap.content.find((c) => c.kind === kind && c.id === id);
}

function moderate(
  kind: ContentSnap['kind'],
  id: number,
  snap: WorldSnapshot,
): SysOpAction | null {
  const c = findContent(snap, kind, id);
  if (c === undefined) return null;
  const hit = findContentViolation(c.subject, c.body, snap.words);
  if (hit === null) return null;
  return {
    kind: 'Moderate',
    target: kind,
    id,
    word: hit.word,
    authorId: c.authorId,
    authorHandle: c.authorHandle,
    boardName: c.boardName,
  };
}

function runActions(
  ev: Extract<SysOpEvent, { kind: 'RUN_FINISHED' }>,
  snap: WorldSnapshot,
  awarded: Map<number, Set<string>>,
  titledRuns: Set<number>,
): SysOpAction[] {
  const run = snap.runs.find((r) => r.runId === ev.runId);
  if (run === undefined) return [];
  const out: SysOpAction[] = [];
  if (inTournamentWindow(run.createdUtc)) {
    out.push({ kind: 'TagTournament', runId: run.runId });
  }
  // One run, one title at most, however many times its event arrives.
  if (run.titled || titledRuns.has(run.runId)) return out;
  const held = awarded.get(run.userId) ?? new Set<string>();
  for (const t of run.titlesHeld) held.add(t);
  const rule = TITLE_RULES.find((r) => !held.has(r.title) && r.earned(run));
  if (rule !== undefined) {
    held.add(rule.title);
    titledRuns.add(run.runId);
    awarded.set(run.userId, held);
    out.push({
      kind: 'AwardTitle',
      userId: run.userId,
      handle: run.handle,
      runId: run.runId,
      title: rule.title,
      citation: rule.citation,
    });
  }
  return out;
}

/** Fresh plain object with exactly the four champion fields, never the input reference. */
function copyChampion(c: ChampionSnap | null): ChampionSnap | null {
  if (c == null) return null;
  return { runId: c.runId, userId: c.userId, handle: c.handle, score: c.score };
}

/**
 * Map drained events (in order) and the day-rollover flag to actions.
 * Clean posts yield nothing. Titles awarded earlier in the same pass
 * count as held, so one caller never gets the same title twice.
 */
export function decide(triggers: Triggers, snapshot: WorldSnapshot): SysOpAction[] {
  const out: SysOpAction[] = [];
  const awarded = new Map<number, Set<string>>();
  const titledRuns = new Set<number>();
  for (const ev of triggers.events) {
    switch (ev.kind) {
      case 'USER_JOINED':
        out.push({
          kind: 'Greet',
          userId: ev.userId,
          handle: ev.handle,
          variant: variantSeed(ev.handle, ev.atMs),
        });
        break;
      case 'POST_CREATED': {
        const a = moderate('post', ev.postId, snapshot);
        if (a !== null) out.push(a);
        break;
      }
      case 'REPLY_CREATED': {
        const a = moderate('reply', ev.replyId, snapshot);
        if (a !== null) out.push(a);
        break;
      }
      case 'PAGE_SYSOP':
        out.push({
          kind: 'RespondToPage',
          handle: ev.handle,
          variant: variantSeed(ev.handle, ev.atMs),
        });
        break;
      case 'RUN_FINISHED':
        out.push(...runActions(ev, snapshot, awarded, titledRuns));
        break;
    }
  }
  if (typeof triggers.tournamentOpen === 'string') {
    out.push({ kind: 'OpenTournament', windowKey: triggers.tournamentOpen });
  }
  if (triggers.tournamentClose != null) {
    out.push({
      kind: 'CrownChampion',
      windowKey: triggers.tournamentClose.windowKey,
      champion: copyChampion(triggers.tournamentClose.champion),
    });
  }
  if (triggers.dayRollover !== null) {
    out.push({ kind: 'PostBulletin', dateKey: triggers.dayRollover });
  }
  return out;
}
