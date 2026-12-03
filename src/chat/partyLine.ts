// The party line: exactly one shared channel, in-memory presence,
// per-subscriber try/catch fan-out, the SysOp as permanent virtual
// presence (party-line task 1; REQ-1.1, REQ-2.1, REQ-5.1).
import { appendLog } from '../data/sysopLog.js';
import { emit } from '../events.js';
import { C } from '../util/ansi.js';
import { minuteOf, pickAnnouncement } from './announcements.js';
import type { ChatPusher, Handle } from './types.js';

const SYSOP_TAG = `${C.magenta}The SysOp${C.reset}`;

interface Entry {
  handle: Handle;
  pusher: ChatPusher;
}

export interface PartyLineOptions {
  /** Clock injection so announcement selection is deterministic in tests. */
  now?: () => number;
}

/**
 * One channel, every on-line caller a subscriber. Delivery failure of
 * one subscriber never affects the others (REQ-1.1: a failing socket
 * loses that one message only).
 */
export class PartyLine {
  private readonly entries = new Map<string, Entry>();
  private readonly now: () => number;

  constructor(opts: PartyLineOptions = {}) {
    this.now = opts.now ?? (() => Date.now());
  }

  /** Caller joins (or a reconnect re-seats them). Idempotent by handle. */
  join(handle: Handle, pusher: ChatPusher): 'joined' | 'reseated' {
    const key = handle.toLowerCase();
    const existing = this.entries.get(key);
    if (existing !== undefined) {
      // Same handle, new wire (resume). No second announcement; the
      // caller never left as far as the line is concerned.
      existing.pusher = pusher;
      return 'reseated';
    }
    this.entries.set(key, { handle, pusher });
    appendLog('CHAT_JOIN', `${handle} joined the party line.`);
    emit('CHAT_JOINED', { handle });
    this.sysopLine(this.pick('join', handle));
    if (this.entries.size === 1) {
      // Alone with the SysOp. He says so, once (REQ-1.1).
      this.sysopLine(this.pick('quiet', handle));
    }
    return 'joined';
  }

  /** A line of chat from one caller, delivered to everyone on the line. */
  broadcast(fromHandle: Handle, text: string): void {
    this.broadcastLine(`${fromHandle} ${text}`);
  }

  /** Deliver one fully composed line (emotes) to everyone on the line. */
  broadcastLine(line: string): void {
    for (const entry of this.entries.values()) {
      try {
        entry.pusher.push(line);
      } catch {
        // That caller's wire is bad. The line does not care (REQ-1.1).
      }
    }
  }

  /** The SysOp says something on the line, attributed (REQ-4.1). */
  sysopSay(text: string): void {
    this.sysopLine(text);
  }

  /** The SysOp himself: never stored, always listed (REQ-2.1). */
  static readonly SYSOP_ROW = `${C.magenta}The SysOp${C.reset} — listening in (he always is)`;

  /**
   * /who rendering: every on-line handle, one per line, alphabetical,
   * with a count and the SysOp's permanent row (party-line task 5;
   * REQ-2.1). Reads live presence, so it is accurate the moment a
   * join or leave has happened.
   */
  whoLines(): string[] {
    const handles = this.presence();
    const lines = [`On the line (${handles.length + 1}, counting me):`];
    for (const h of handles) lines.push(`  ${h}`);
    lines.push(`  ${PartyLine.SYSOP_ROW}`);
    return lines;
  }

  /** Presence list, sorted alphabetically, SysOp excluded (he is
   * rendered as a constant extra row in /who, never stored). */
  presence(): Handle[] {
    return [...this.entries.values()]
      .map((e) => e.handle)
      .sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
  }

  get size(): number {
    return this.entries.size;
  }

  /**
   * The wire behind a pusher died. Removes the subscriber only if that
   * pusher is still the seated one — a takeover/resume installs a new
   * pusher and the old socket's cleanup must not unseat it (task 10).
   */
  drop(pusher: ChatPusher, reason: string): boolean {
    for (const [key, entry] of this.entries) {
      if (entry.pusher === pusher) {
        this.remove(key, entry, reason);
        return true;
      }
    }
    return false;
  }

  /** Explicit leave by handle (Q, BYE). No-op if not on the line. */
  leaveHandle(handle: Handle, reason: string): boolean {
    const key = handle.toLowerCase();
    const entry = this.entries.get(key);
    if (entry === undefined) return false;
    this.remove(key, entry, reason);
    return true;
  }

  private remove(key: string, entry: Entry, reason: string): void {
    this.entries.delete(key);
    appendLog('CHAT_LEAVE', `${entry.handle} left the party line (${reason}).`);
    emit('CHAT_LEFT', { handle: entry.handle, reason });
    this.sysopLine(this.pick('leave', entry.handle));
  }

  private pick(kind: 'join' | 'leave' | 'quiet', handle: Handle): string {
    return pickAnnouncement(kind, handle, minuteOf(this.now()));
  }

  private sysopLine(text: string): void {
    const line = `${SYSOP_TAG} ${C.dim}|${C.reset} ${text}`;
    for (const entry of this.entries.values()) {
      try {
        entry.pusher.push(line);
      } catch {
        // One dead wire must never still the whole line (REQ-1.1).
      }
    }
  }
}

// Singleton: the server, the screens, and the connection cleanup all
// talk to the one channel. Tests construct their own instances.
let theLine: PartyLine | null = null;

export function getPartyLine(): PartyLine {
  if (theLine === null) theLine = new PartyLine();
  return theLine;
}

/** Test/diagnostic hook: forget the singleton. */
export function resetPartyLine(): void {
  theLine = null;
}
