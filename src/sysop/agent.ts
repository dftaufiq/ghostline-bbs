// The SysOp agent loop (sysop-agent task 7; REQ-1.1, REQ-4.1). One
// setInterval, one event queue drained per tick, decisions by the pure
// rule engine, actions by the tools. The tick body never throws: any
// failure becomes an in-world log line and the loop keeps going.
import type { Db } from '../data/db.js';
import { appendLog } from '../data/sysopLog.js';
import { getMeta, LAST_BULLETIN_KEY, setMeta } from '../data/sysopMeta.js';
import { off, on } from '../events.js';
import type { Events } from '../types.js';
import { bbsDate } from './compose.js';
import { decide } from './rules.js';
import { championForWindow } from './snapshot.js';
import { PASSTHROUGH, type Reworder } from './llm.js';
import { buildSnapshot } from './snapshot.js';
import { lastClosedWindowKey, openWindowKey } from './tournament.js';
import { SysOpTools, type DeliveryLike, type LineLike } from './tools.js';
import type { SysOpAction, SysOpEvent, Triggers } from './types.js';

export const DEFAULT_TICK_MS = 10_000;
export const MIN_TICK_MS = 1_000;
export const DEFAULT_BULLETIN_HOUR_UTC = 2;
/** The agent never holds more than this many undrained events. */
const MAX_QUEUE = 5_000;
/** Total time one async tick may spend waiting on the reworder. */
export const REWORD_BUDGET_MS = 10_000;
const DAY_MS = 86_400_000;
const TOURNAMENT_OPENED_KEY = 'tournament_opened';
const TOURNAMENT_CROWNED_KEY = 'tournament_crowned';

export const RATTLE_LINE = "Something rattled in the walls. I'll look into it.";

/** SYSOP_TICK_MS: default 10s, never below 1s, garbage means default. */
export function tickMsFromEnv(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.SYSOP_TICK_MS;
  if (raw === undefined || raw.trim() === '') return DEFAULT_TICK_MS;
  const n = Number(raw);
  if (!Number.isFinite(n)) return DEFAULT_TICK_MS;
  return Math.max(MIN_TICK_MS, Math.floor(n));
}

/** SYSOP_BULLETIN_UTC_HOUR: whole hour 0-23, default 2. */
export function bulletinHourFromEnv(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.SYSOP_BULLETIN_UTC_HOUR;
  if (raw === undefined || raw.trim() === '') return DEFAULT_BULLETIN_HOUR_UTC;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 && n <= 23 ? n : DEFAULT_BULLETIN_HOUR_UTC;
}

export interface AgentOptions {
  db: Db;
  line: LineLike;
  registry: DeliveryLike;
  now?: () => number;
  tickMs?: number;
  bulletinHourUtc?: number;
  /** SYSOP_BULLETIN_NOW=1: post yesterday's bulletin on the first tick. */
  bulletinNow?: boolean;
  /** LLM mode (task 11). Omitted or disabled: fully deterministic, no network. */
  reworder?: Reworder;
}

/** Options read from the environment (the server's entry point). */
export function agentEnvOptions(
  env: NodeJS.ProcessEnv = process.env,
): Pick<AgentOptions, 'tickMs' | 'bulletinHourUtc' | 'bulletinNow'> {
  return {
    tickMs: tickMsFromEnv(env),
    bulletinHourUtc: bulletinHourFromEnv(env),
    bulletinNow: env.SYSOP_BULLETIN_NOW === '1',
  };
}

function dateKeyOf(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export class SysOpAgent {
  private readonly db: Db;
  private readonly tools: SysOpTools;
  private readonly now: () => number;
  private readonly tickMs: number;
  private readonly bulletinHour: number;
  private bulletinNow: boolean;
  private readonly reworder: Reworder;
  private asyncBusy = false;
  /** Set by stop(): an in-flight async tick must not touch the database after it. */
  private stopped = false;

  private queue: SysOpEvent[] = [];
  private timer: ReturnType<typeof setInterval> | null = null;
  /** Bulletin days that failed once and get one more try next tick. */
  private retry: string | null = null;
  private readonly attempts = new Map<string, number>();
  /** Bulletin days given up on (until restart). */
  private readonly gaveUp = new Set<string>();

  constructor(opts: AgentOptions) {
    this.db = opts.db;
    this.now = opts.now ?? (() => Date.now());
    this.tickMs = Math.max(MIN_TICK_MS, opts.tickMs ?? DEFAULT_TICK_MS);
    this.bulletinHour = opts.bulletinHourUtc ?? DEFAULT_BULLETIN_HOUR_UTC;
    this.bulletinNow = opts.bulletinNow ?? false;
    this.reworder = opts.reworder ?? PASSTHROUGH;
    this.tools = new SysOpTools({
      db: opts.db,
      line: opts.line,
      registry: opts.registry,
      now: this.now,
    });
  }

  // Bus subscriptions: one handler per kind, removed again on stop().
  private readonly onJoined = (p: Events['USER_JOINED']): void =>
    this.enqueue({ kind: 'USER_JOINED', userId: p.userId, handle: p.handle, atMs: this.now() });
  private readonly onPost = (p: Events['POST_CREATED']): void =>
    this.enqueue({ kind: 'POST_CREATED', ...p, atMs: this.now() });
  private readonly onReply = (p: Events['REPLY_CREATED']): void =>
    this.enqueue({ kind: 'REPLY_CREATED', ...p, atMs: this.now() });
  private readonly onPage = (p: Events['PAGE_SYSOP']): void =>
    this.enqueue({ kind: 'PAGE_SYSOP', handle: p.handle, message: p.message, atMs: this.now() });
  private readonly onRun = (p: Events['RUN_FINISHED']): void =>
    this.enqueue({ kind: 'RUN_FINISHED', ...p, atMs: this.now() });

  private enqueue(ev: SysOpEvent): void {
    this.queue.push(ev);
    if (this.queue.length > MAX_QUEUE) this.queue.splice(0, this.queue.length - MAX_QUEUE);
  }

  /** Subscribe to the bus, take a first tick now, then tick on the interval. */
  start(): void {
    if (this.timer !== null) return;
    this.stopped = false;
    on('USER_JOINED', this.onJoined);
    on('POST_CREATED', this.onPost);
    on('REPLY_CREATED', this.onReply);
    on('PAGE_SYSOP', this.onPage);
    on('RUN_FINISHED', this.onRun);
    this.timer = setInterval(() => this.scheduledTick(), this.tickMs);
    this.timer.unref?.();
    this.scheduledTick();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
    off('USER_JOINED', this.onJoined);
    off('POST_CREATED', this.onPost);
    off('REPLY_CREATED', this.onReply);
    off('PAGE_SYSOP', this.onPage);
    off('RUN_FINISHED', this.onRun);
  }

  /** Events waiting for the next tick (diagnostics and tests). */
  get pending(): number {
    return this.queue.length;
  }

  /** The interval's tick: async only when LLM mode is on, so the default path stays synchronous. */
  private scheduledTick(): void {
    if (this.reworder.enabled) void this.tickAsync();
    else this.tickNow();
  }

  /**
   * One deterministic tick, synchronously: drain, snapshot, decide,
   * execute. Never throws. An empty queue with nothing due does nothing
   * and writes nothing. Tests drive the loop with this.
   */
  tickNow(): void {
    for (const action of this.plan()) this.run(action);
  }

  /**
   * The same tick with LLM mode: greetings, bulletin prose, and page
   * responses are offered to the reworder first (5s ceiling, no retry).
   * Whatever it returns or fails to return, the action still runs.
   */
  async tickAsync(): Promise<void> {
    if (this.asyncBusy) return; // the previous tick is still talking; events wait their turn
    this.asyncBusy = true;
    try {
      // Actions that are never reworded (moderation, titles, tournament)
      // run first, in their original order, so a slow endpoint cannot hold
      // them back. Rewording then shares one budget per tick.
      const plan = this.plan();
      const plain = plan.filter((a) => this.tools.rewordable(a) === null);
      const wordy = plan.filter((a) => this.tools.rewordable(a) !== null);
      for (const action of plain) {
        if (this.stopped) break;
        this.run(action);
      }
      const deadline = Date.now() + REWORD_BUDGET_MS;
      for (const action of wordy) {
        if (this.stopped) break;
        let reworded: string | undefined;
        try {
          const r = Date.now() < deadline ? this.tools.rewordable(action) : null;
          if (r !== null) {
            const out = await this.reworder.reword(r.text, r.kind);
            if (out !== r.text) reworded = out;
          }
        } catch {
          reworded = undefined;
        }
        if (this.stopped) break; // stop() landed while the reworder was talking
        this.run(action, reworded);
      }
    } catch (err) {
      this.rattle(err);
    } finally {
      this.asyncBusy = false;
    }
  }

  /** Drain the queue and decide this tick's actions. Never throws. */
  private plan(): SysOpAction[] {
    try {
      const events = this.queue;
      this.queue = [];
      const triggers: Triggers = {
        events,
        dayRollover: this.dueBulletin(),
        ...this.dueTournament(),
      };
      const dayRollover = triggers.dayRollover;
      if (
        events.length === 0 &&
        dayRollover === null &&
        triggers.tournamentOpen == null &&
        triggers.tournamentClose == null
      ) {
        return [];
      }
      let actions: SysOpAction[];
      try {
        actions = decide(triggers, buildSnapshot(this.db, events));
      } catch (err) {
        this.rattle(err);
        // The bulletin is still owed; the rest of this drain is lost.
        actions = dayRollover === null ? [] : [{ kind: 'PostBulletin', dateKey: dayRollover }];
      }
      return actions;
    } catch (err) {
      this.rattle(err);
      return [];
    }
  }

  private run(action: SysOpAction, reworded?: string): void {
    try {
      // Crown from the ledger as it stands now, after this tick's TagTournament
      // actions have run, so a run drained in the same tick still counts.
      if (action.kind === 'CrownChampion') {
        action = { ...action, champion: championForWindow(this.db, action.windowKey) };
      }
      this.tools.execute(action, reworded);
      if (action.kind === 'PostBulletin') {
        this.retry = null;
        this.attempts.delete(action.dateKey);
      }
    } catch (err) {
      this.rattle(err);
      if (action.kind === 'PostBulletin') this.bulletinFailed(action.dateKey);
    }
  }

  /** One more try next tick; after the second failure, give up with a line. */
  private bulletinFailed(dateKey: string): void {
    const n = (this.attempts.get(dateKey) ?? 0) + 1;
    this.attempts.set(dateKey, n);
    if (n < 2) {
      this.retry = dateKey;
      return;
    }
    this.retry = null;
    this.gaveUp.add(dateKey);
    appendLog(
      'BULLETIN',
      `The bulletin for ${bbsDate(dateKey)} would not post. I will not chase it any further tonight.`,
      this.db,
    );
  }

  /** In-world line for the log; the technical detail goes to the console only. */
  private rattle(err: unknown): void {
    console.error('[sysop-agent] tick failure:', err);
    try {
      appendLog('SYSTEM', RATTLE_LINE, this.db);
    } catch {
      // The log is already swallowing its own failures; nothing more to do.
    }
  }

  /**
   * Tournament announcements owed this tick. Each window is opened once
   * and crowned once; the mark is written before the announcement, so a
   * failure costs one announcement and never loops. A fresh database
   * starts its books at the last closed window instead of crowning history.
   */
  private dueTournament(): Pick<Triggers, 'tournamentOpen' | 'tournamentClose'> {
    const now = this.now();
    const out: Pick<Triggers, 'tournamentOpen' | 'tournamentClose'> = {};

    const openKey = openWindowKey(now);
    if (openKey !== null && getMeta(this.db, TOURNAMENT_OPENED_KEY) !== openKey) {
      setMeta(this.db, TOURNAMENT_OPENED_KEY, openKey);
      out.tournamentOpen = openKey;
    }

    const closed = lastClosedWindowKey(now);
    if (closed !== null) {
      const crowned = getMeta(this.db, TOURNAMENT_CROWNED_KEY);
      if (crowned === null) {
        setMeta(this.db, TOURNAMENT_CROWNED_KEY, closed);
      } else if (crowned < closed) {
        setMeta(this.db, TOURNAMENT_CROWNED_KEY, closed);
        out.tournamentClose = { windowKey: closed, champion: championForWindow(this.db, closed) };
      }
    }
    return out;
  }

  /**
   * Which day's bulletin is owed this tick, if any. The first fast tick
   * after the bulletin hour owes the previous UTC day. On a database that
   * has never had a bulletin the bookkeeping starts at the day currently
   * due, so a fresh board does not summarize history it never saw.
   * SYSOP_BULLETIN_NOW forces yesterday once, unless it is already posted.
   */
  private dueBulletin(): string | null {
    if (this.retry !== null) return this.retry;
    const now = this.now();
    const yesterday = dateKeyOf(now - DAY_MS);
    const last = getMeta(this.db, LAST_BULLETIN_KEY);

    if (this.bulletinNow) {
      this.bulletinNow = false;
      if (last !== yesterday && !this.gaveUp.has(yesterday)) return yesterday;
    }

    const hour = new Date(now).getUTCHours();
    const due = hour >= this.bulletinHour ? yesterday : dateKeyOf(now - 2 * DAY_MS);
    if (last === null) {
      setMeta(this.db, LAST_BULLETIN_KEY, due);
      return null;
    }
    if (last < due && !this.gaveUp.has(due)) return due;
    return null;
  }
}
