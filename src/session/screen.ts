// Screen contract: everything the router dispatches to implements this.
// Screens render strings and answer lines; they never touch sockets.
import type { ScreenId, Session } from '../types.js';
import type { ChatPusher } from '../chat/types.js';

export interface ScreenIo {
  write(text: string): void;
  /** End the session with an in-world reason. */
  close(reason: string): void;
  /**
   * How the party line reaches this caller's terminal on any screen.
   * One stable object per connection: it is the subscriber identity.
   */
  pusher?: ChatPusher;
}

export interface ScreenCtx {
  session: Session;
  io: ScreenIo;
  /** Switch to a screen and re-render it. */
  go(screen: ScreenId): void;
  /** Re-render the current screen. */
  refresh(): void;
}

export interface Screen {
  id: ScreenId;
  /** Full text of the screen, ANSI included. */
  render(session: Session): string;
  /** Handle one line of input. Must not throw; router double-guards. */
  onLine(input: string, ctx: ScreenCtx): void;
  /**
   * Optional: runs after every render of this screen (entry, refresh,
   * resume). Must be idempotent and must not throw.
   */
  onEnter?(ctx: ScreenCtx): void;
  /** One-line help listing for this screen. */
  help(): string[];
}

export const IN_WORLD_ERROR =
  "The line hisses. Something broke on my end. I'll look into it.";

export const UNKNOWN_CMD =
  "I don't know that one. Try HELP, or just poke around.";
