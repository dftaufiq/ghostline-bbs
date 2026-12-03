// Session registry: disconnect retention with a grace window, and the
// sweep that finally closes a session (terminal-session tasks 10/11,
// REQ-4.1). Keyed by lowercased handle; one live connection per handle.
//
// The registry never touches sockets beyond the minimal surface below,
// so tests can drive it with fakes and an injected clock.
import type { Session, SessionLifecycle, UserRow } from '../types.js';
import { appendLog } from '../data/sysopLog.js';
import { emit } from '../events.js';

/** What the registry needs from a connection that holds a session. */
export interface SessionSocket {
  /** False when the text could not reach the wire (closed or erroring socket). */
  write(text: string): boolean | void;
  /** Force the wire closed (takeover by a newer connection). */
  terminate(reason: string): void;
}

export interface RegistryOptions {
  /** Grace window after a disconnect. Default 60s, env GRACE_MS, min 5s. */
  graceMs?: number;
  /** Sweep cadence; defaults to min(graceMs, 5s). */
  sweepMs?: number;
  /** Clock injection for tests. */
  now?: () => number;
  /** Party-line / door cleanup on expiry (interface only for now). */
  lifecycle?: SessionLifecycle;
}

interface Entry {
  session: Session;
  /** Live holder of this session; null while inside the grace window. */
  conn: SessionSocket | null;
  /** Only meaningful while conn === null. */
  expiresAt: number;
}

const CONNECTED = Number.MAX_SAFE_INTEGER;

/** 60s default, GRACE_MS override, never below the 5s test floor. */
export function graceFromEnv(): number {
  const raw = Number(process.env.GRACE_MS ?? 60_000);
  if (!Number.isFinite(raw)) return 60_000;
  return Math.max(5_000, Math.min(raw, 600_000));
}

function freshSession(user: UserRow, now: number): Session {
  return {
    userId: user.id,
    handle: user.handle,
    screen: 'menu',
    connectedAt: now,
    moduleContext: {
      boardId: null,
      boardPage: 1,
      postId: null,
      replyPage: 1,
      draft: null,
      partyLine: false,
      doorRunId: null,
    },
  };
}

export class SessionRegistry {
  private readonly entries = new Map<string, Entry>();
  private readonly holders = new Map<SessionSocket, string>();
  private readonly graceMs: number;
  private readonly now: () => number;
  private readonly lifecycle: SessionLifecycle | null;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(opts: RegistryOptions = {}) {
    this.graceMs = opts.graceMs ?? graceFromEnv();
    this.now = opts.now ?? (() => Date.now());
    this.lifecycle = opts.lifecycle ?? null;
    const sweepMs =
      opts.sweepMs ??
      Math.max(250, Math.min(Math.ceil(this.graceMs / 4), 5_000));
    this.timer = setInterval(() => this.sweep(), sweepMs);
    this.timer.unref?.();
  }

  /**
   * Retire a retained session past its grace window. Shared by the sweep
   * and by `attach`, so expiry is enforced by the clock at lookup time —
   * never only by the sweep's cadence (REQ-4.1).
   */
  private expire(key: string, entry: Entry): void {
    this.entries.delete(key);
    const { session } = entry;
    appendLog(
      'LOGOFF',
      `${session.handle} did not come back inside the grace window. The line has cooled.`,
    );
    emit('USER_LEFT', { userId: session.userId, handle: session.handle });
    emit('LOGOFF', { userId: session.userId, handle: session.handle });
    try {
      this.lifecycle?.onSessionEnd(session);
    } catch {
      // A cleanup hook's failure must never take the sweep down.
    }
  }

  /**
   * Attach a freshly authenticated connection to a session for `user`.
   * If an unexpired session exists for the handle (still connected, or
   * inside the grace window), it is resumed and the old socket, if live,
   * is closed. An entry whose grace window has already passed is retired
   * here and now — never handed back — so a later login is always fresh.
   */
  attach(
    conn: SessionSocket,
    user: UserRow,
  ): { session: Session; mode: 'fresh' | 'resumed' } {
    const key = user.handle.toLowerCase();
    const existing = this.entries.get(key);
    if (existing !== undefined) {
      if (existing.conn === null && existing.expiresAt <= this.now()) {
        this.expire(key, existing);
      } else {
        if (existing.conn !== null && existing.conn !== conn) {
          try {
            existing.conn.terminate(
              'A newer call has claimed this handle. This line goes quiet.',
            );
          } catch {
            // Already gone; nothing to take over.
          }
          this.holders.delete(existing.conn);
        }
        existing.conn = conn;
        existing.expiresAt = CONNECTED;
        this.holders.set(conn, key);
        return { session: existing.session, mode: 'resumed' };
      }
    }
    const session = freshSession(user, this.now());
    this.entries.set(key, { session, conn, expiresAt: CONNECTED });
    this.holders.set(conn, key);
    return { session, mode: 'fresh' };
  }

  /** The live session for a handle, if one is attached to a connection. */
  activeFor(handle: string): Session | null {
    const entry = this.entries.get(handle.toLowerCase());
    if (entry === undefined || entry.conn === null) return null;
    return entry.session;
  }

  /**
   * The retained session for a handle, if one exists and the grace
   * window has not passed. Caller re-authenticates before resuming.
   */
  pendingFor(handle: string): Session | null {
    const entry = this.entries.get(handle.toLowerCase());
    if (entry === undefined) return null;
    if (entry.conn !== null) return entry.session; // takeover path
    if (entry.expiresAt <= this.now()) return null;
    return entry.session;
  }

  /**
   * Write one block of text to a caller's terminal if they are on the
   * wire right now. False when they are away (or the write fails), so
   * the sender can queue the words for next login.
   */
  deliver(handle: string, text: string): boolean {
    const entry = this.entries.get(handle.toLowerCase());
    if (entry === undefined || entry.conn === null) return false;
    try {
      return entry.conn.write(`\n${text}\n\n`) !== false;
    } catch {
      return false;
    }
  }

  /** A socket went away. Start (or restart) the grace window. */
  detach(conn: SessionSocket): void {
    const key = this.holders.get(conn);
    if (key === undefined) return;
    this.holders.delete(conn);
    const entry = this.entries.get(key);
    if (entry === undefined || entry.conn !== conn) return;
    entry.conn = null;
    entry.expiresAt = this.now() + this.graceMs;
  }

  /** End every retained session past its grace window. */
  sweep(): void {
    const now = this.now();
    for (const [key, entry] of this.entries) {
      if (entry.conn !== null) continue;
      if (entry.expiresAt > now) continue;
      this.expire(key, entry);
    }
  }

  /** How many sessions the registry is holding (for tests/diagnostics). */
  get size(): number {
    return this.entries.size;
  }

  stop(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
