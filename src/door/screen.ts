// DoorScreen: the impure shell around the pure engine (REQ-1.1, 4.1,
// 5.1, 6.1, 7.1). It renders StepResult lines, owns the in-progress run
// (held on the session, never in the database), and on run end persists
// the outcome through the data layer and announces it on the event bus.
import type { Session } from '../types.js';
import type { Screen, ScreenCtx } from '../session/screen.js';
import { banner, C, hr } from '../util/ansi.js';
import { normalizeLine } from '../session/parser.js';
import { wrapLine } from '../util/render.js';
import { getDb } from '../data/db.js';
import { insertRun, type DoorOutcome } from '../data/doorRuns.js';
import { emit } from '../events.js';
import { finalize, initialState, renderRoom, step, type RunState } from './engine.js';
import { leaderboardText } from './leaderboard.js';
import { DEFAULT_TOURNAMENT_SEED } from './world.js';

export const DOOR_PROMPT = `${C.dim}crypt>${C.reset} `;
export const FLICKER = 'The crypt flickers. Something broke on my end.';

interface Held {
  id: string;
  state: RunState;
}

// Runs live and die with the session object; doorRunId on the session
// names the run. A doorRunId with no matching run is stale (REQ-7.1).
const runs = new WeakMap<Session, Held>();
let runCounter = 0;

export function tournamentSeed(): number {
  const raw = Number(process.env.GHOSTLINE_TOURNAMENT_SEED ?? DEFAULT_TOURNAMENT_SEED);
  return Number.isFinite(raw) ? Math.trunc(raw) : DEFAULT_TOURNAMENT_SEED;
}

/** The caller's live run, or null. A stale doorRunId is cleared here. */
export function currentRun(session: Session): Held | null {
  const held = runs.get(session);
  if (held !== undefined && held.id === session.moduleContext.doorRunId) return held;
  if (held !== undefined) runs.delete(session);
  session.moduleContext.doorRunId = null;
  return null;
}

function clearRun(session: Session): void {
  runs.delete(session);
  session.moduleContext.doorRunId = null;
}

/** Wrap every line to 79 columns so nothing exceeds 80. */
function fit(lines: readonly string[]): string[] {
  const out: string[] = [];
  for (const line of lines) out.push(...wrapLine(line, 79));
  return out;
}

/**
 * Write prose (wrapped to 79 columns) between optional preformatted blocks.
 * `head` and `tail` lines (banners, tables) are written unchanged so column
 * alignment and escape sequences survive.
 */
function say(
  ctx: ScreenCtx,
  lines: readonly string[],
  prompt: string | null = DOOR_PROMPT,
  raw: { head?: readonly string[]; tail?: readonly string[] } = {},
): void {
  const all = [...(raw.head ?? []), ...fit(lines), ...(raw.tail ?? [])];
  ctx.io.write(`\n${all.join('\n')}\n${prompt === null ? '' : `\n${prompt}`}`);
}

const INTRO = [
  'Welcome to the basement. I would say make yourself at home, but I live here.',
  'Collect baud-rate artifacts. Bring at least 4 to the surface hatch.',
  'Faster is better. The Phantom Carrier is faster still.',
  'Type START to descend, SCORES for the ledger, Q to go back up.',
];

const START_WORDS = new Set(['START', 'Y', 'YES', 'D', 'DESCEND', 'GO']);

function renderTitle(): string {
  return [banner('door-title'), hr(), ...fit(INTRO), hr(), DOOR_PROMPT].join('\n');
}

function beginRun(ctx: ScreenCtx): void {
  const state = initialState(tournamentSeed());
  const id = `run-${++runCounter}`;
  runs.set(ctx.session, { id, state });
  ctx.session.moduleContext.doorRunId = id;
  say(ctx, ['You descend. The door behind you says NO CARRIER.', '', ...renderRoom(state)]);
}

/** Abandon the run in-world and go back to the menu (REQ-7.1). */
function recover(ctx: ScreenCtx): void {
  clearRun(ctx.session);
  ctx.io.write(`\n${FLICKER}\n`);
  ctx.go('menu');
}

/** Persist a finished run; renders the end card and congratulation. */
function finishRun(ctx: ScreenCtx, state: RunState): void {
  const { session } = ctx;
  const outcome = finalize(state);
  const kind: DoorOutcome = state.status === 'escaped' ? 'ESCAPED' : 'DIED';
  const res = insertRun(getDb(), {
    userId: session.userId,
    seed: state.seed,
    score: outcome.score,
    turns: outcome.turns,
    artifacts: outcome.artifacts,
    outcome: kind,
  });
  clearRun(session);
  const lines: string[] = [];
  if (kind === 'ESCAPED') {
    lines.push(`Final score: ${outcome.score}. Turns: ${outcome.turns}. Artifacts: ${outcome.artifacts}.`);
    if (res.improved && res.previousBest !== null) {
      lines.push(`A new personal best. Old: ${res.previousBest}. New: ${res.newBest}. I am almost impressed.`);
    } else if (res.improved) {
      lines.push(`Your first recorded escape. Best: ${res.newBest}. Do not let it go to your head.`);
    } else {
      lines.push(`Your best stands at ${res.previousBest}. This one does not count against it.`);
    }
  } else {
    lines.push('The run is logged as a death. Your best score is untouched.');
  }
  lines.push('', 'The ledger:');
  say(ctx, lines, null, {
    head: [banner(kind === 'ESCAPED' ? 'door-escape' : 'door-death'), hr()],
    tail: leaderboardText().split('\n'),
  });
  emit('RUN_FINISHED', {
    userId: session.userId,
    handle: session.handle,
    score: outcome.score,
    turns: outcome.turns,
    outcome: kind,
    runId: res.runId,
  });
  ctx.go('menu');
}

function playLine(held: Held, input: string, ctx: ScreenCtx): void {
  const result = step(held.state, input);
  held.state = result.state;
  const head = normalizeLine(input).toUpperCase();
  if (head === 'SCORES') {
    say(ctx, [], DOOR_PROMPT, { tail: leaderboardText().split('\n') });
    return;
  }
  const status = result.state.status;
  if (status === 'quit') {
    clearRun(ctx.session);
    say(ctx, result.output, null);
    ctx.go('menu');
    return;
  }
  if (status === 'escaped' || status === 'dead') {
    say(ctx, result.output, null);
    try {
      finishRun(ctx, result.state);
    } catch {
      recover(ctx);
    }
    return;
  }
  say(ctx, result.output);
}

export const doorScreen: Screen = {
  id: 'door',
  render(session) {
    const held = currentRun(session);
    if (held === null) return renderTitle();
    return [...fit(renderRoom(held.state)), '', DOOR_PROMPT].join('\n');
  },
  help() {
    return [
      'N S E W move, LOOK, TAKE <item>, INV, SCORE, SCORES, QUIT.',
      'MENU leaves the crypt but keeps your run for a while.',
    ];
  },
  onLine(input, ctx) {
    try {
      const held = currentRun(ctx.session);
      if (held !== null) {
        playLine(held, input, ctx);
        return;
      }
      const head = normalizeLine(input).toUpperCase();
      if (head === 'Q' || head === 'QUIT') {
        ctx.go('menu');
      } else if (head === 'SCORES') {
        say(ctx, [], DOOR_PROMPT, { tail: leaderboardText().split('\n') });
      } else if (START_WORDS.has(head)) {
        beginRun(ctx);
      } else {
        say(ctx, ['Type START to descend, SCORES for the ledger, or Q.']);
      }
    } catch {
      try {
        recover(ctx);
      } catch {
        // Nothing left to lean on; the router's guard has the last word.
      }
    }
  },
};
