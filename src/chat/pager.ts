// /page: summon the SysOp (party-line task 7; REQ-3.2, REQ-4.1).
// A 5-per-60s sliding window per handle, in memory, dying with the
// process — no lockout is ever persisted. The clock is injectable so
// the window can be tested with fake timers.
import type { DatabaseSync } from 'node:sqlite';
import { appendLog } from '../data/sysopLog.js';
import { emit } from '../events.js';
import { fmtBbsDate, fmtBbsTime } from '../util/render.js';

export const PAGE_LIMIT = 5;
export const PAGE_WINDOW_MS = 60_000;

export type PageOutcome = 'paged' | 'empty' | 'limited';

export interface PageClock {
  now: () => number;
}

/**
 * Sliding-window limiter. Only granted pages consume the window; a
 * declined page never extends the caller's own lockout.
 */
export class PageRateLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly limit: number = PAGE_LIMIT,
    private readonly windowMs: number = PAGE_WINDOW_MS,
    private readonly clock: PageClock = { now: () => Date.now() },
  ) {}

  /** May this handle page right now? Grants and records on success. */
  allow(key: string): boolean {
    const now = this.clock.now();
    const k = key.toLowerCase();
    const list = (this.hits.get(k) ?? []).filter((t) => now - t < this.windowMs);
    if (list.length >= this.limit) {
      this.hits.set(k, list);
      return false;
    }
    list.push(now);
    this.hits.set(k, list);
    return true;
  }

  /** Test hook: window state for a key. */
  used(key: string): number {
    const now = this.clock.now();
    return (this.hits.get(key.toLowerCase()) ?? []).filter(
      (t) => now - t < this.windowMs,
    ).length;
  }
}

export interface PagerDeps {
  limiter?: PageRateLimiter;
  db?: DatabaseSync;
  clock?: PageClock;
}

/**
 * Handle one /page. Empty message: no log, no event, usage note
 * (REQ-3.2). Over the window: dry decline, nothing recorded.
 * Otherwise: SysOp-log append (BBS timestamp), PAGE_SYSOP event.
 */
export function pageSysop(handle: string, message: string, deps: PagerDeps = {}): PageOutcome {
  const trimmed = message.trim();
  if (trimmed.length === 0) return 'empty';
  const limiter = deps.limiter ?? new PageRateLimiter();
  if (!limiter.allow(handle)) return 'limited';

  const now = (deps.clock ?? { now: () => Date.now() }).now();
  const stamp = `${fmtBbsDate(now)} ${fmtBbsTime(now)}`;
  appendLog('PAGE', `${handle} paged: ${trimmed} (${stamp})`, deps.db);
  emit('PAGE_SYSOP', { handle, message: trimmed });
  return 'paged';
}

export const PAGE_ACK =
  'Page received. The SysOp has been disturbed. He does not mind. Much.';

/**
 * Bind /page to one session: the limiter is created once here and
 * lives and dies with the session (no DB). Hand the result to
 * SlashEnv.page.
 */
export function makeSessionPage(
  handle: string,
  deps: PagerDeps = {},
): (message: string) => PageOutcome {
  const limiter = deps.limiter ?? new PageRateLimiter(PAGE_LIMIT, PAGE_WINDOW_MS, deps.clock);
  return (message) => pageSysop(handle, message, { ...deps, limiter });
}
