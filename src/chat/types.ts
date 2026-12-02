// Chat-module-local types. Public API types live in ../types.js; these
// are the party line's own shapes (not part of the shared surface).

/** A caller's handle, as displayed (case preserved). */
export type Handle = string;

/** How the channel reaches one on-line caller: writes to their
 * terminal whatever screen they're on. The pusher object doubles as
 * subscriber identity (a reconnect installs a new one; the old
 * socket's cleanup must not remove the new subscriber). */
export interface ChatPusher {
  push(text: string): void;
}
