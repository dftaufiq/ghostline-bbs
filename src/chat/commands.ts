// Slash-command parsing (party-line task 3; REQ-3.1, 3.2, 3.3).
// Pure, total, never throws: fast-check target (task 4).//
// The union (per design):
//   {kind:'who'}                  — /who, no args needed
//   {kind:'me', action}           — /me <action>; action '' when absent
//   {kind:'page', message}        — /page <message>; message '' when absent
//   {kind:'unknown', raw}         — any other /word (including '/' alone)
//   {kind:'plain', text}          — not a slash line at all

import { PAGE_ACK, type PageOutcome } from './pager.js';

export type SlashCommand =
  | { kind: 'who' }
  | { kind: 'me'; action: string }
  | { kind: 'page'; message: string }
  | { kind: 'unknown'; raw: string }
  | { kind: 'plain'; text: string };

/** Strip C0/C1 controls and ANSI escapes; keep the text speakable. */
function cleanControls(input: string): string {
  if (typeof input !== 'string') return '';
  return input
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/[\x00-\x1f\x7f]/g, ' ')
    .trimEnd();
}

/**
 * Parse one chat line. Total on every possible string: plain text
 * passes through untouched (apart from control-character cleanup),
 * `/word` lines are classified, `/WHO` works like `/who` (REQ-3.1).
 */
export function parseSlash(input: string): SlashCommand {
  const line = cleanControls(input).trim();
  if (line.length === 0) return { kind: 'plain', text: '' };
  if (!line.startsWith('/')) return { kind: 'plain', text: line };

  const body = line.slice(1);
  const space = body.indexOf(' ');
  const word = (space === -1 ? body : body.slice(0, space)).toLowerCase();
  const rest = space === -1 ? '' : body.slice(space + 1).trim();

  switch (word) {
    case 'who':
      return { kind: 'who' };
    case 'me':
      return { kind: 'me', action: rest };
    case 'page':
      return { kind: 'page', message: rest };
    default:
      return { kind: 'unknown', raw: line.slice(0, 200) };
  }
}

// ---------------------------------------------------------------------------
// Impure executor: maps the parsed union to actions. Every action is
// individually guarded — a failure inside one action costs that caller
// an in-world note, never the line (REQ-3.3, REQ-5.1).

/** What the executor needs from the session and the channel. */
export interface SlashEnv {
  /** The acting caller's handle. */
  handle: string;
  /** Write to the author only (usage notes, /who output, declines). */
  reply(text: string): void;
  /** Broadcast a fully composed line to everyone on the line. */
  broadcast(text: string): void;
  /** Rendered /who rows (live presence + the SysOp row). */
  whoLines(): string[];
  /**
   * Page the SysOp: rate-limited, logged, and evented (task 7).
   */
  page(message: string): PageOutcome;
}

const IN_WORLD_BREAK =
  'The line hisses. Something broke on my end. I\'ll look into it.';

const ME_USAGE = '/me needs an action. Example: /me drifts through the wall.';

function guard(env: SlashEnv, fn: () => void): void {
  try {
    fn();
  } catch {
    // In-world failure; the channel does not crash (REQ-5.1). The
    // author at least learns the line hissed.
    try {
      env.reply(IN_WORLD_BREAK);
    } catch {
      // Not even the reply wire works. Nothing more can be done.
    }
  }
}

/**
 * Execute one parsed slash command. Never throws; `plain` lines are
 * not slash commands and are returned as unhandled.
 */
export function executeSlash(cmd: SlashCommand, env: SlashEnv): 'handled' | 'plain' {
  switch (cmd.kind) {
    case 'plain':
      return 'plain';
    case 'who':
      guard(env, () => {
        const rows = env.whoLines();
        env.reply(rows.join('\n'));
      });
      return 'handled';
    case 'me':
      if (cmd.action.length === 0) {
        // Usage note to the author only; nothing is broadcast (REQ-3.1).
        guard(env, () => env.reply(ME_USAGE));
        return 'handled';
      }
      guard(env, () => {
        env.broadcast(`* ${env.handle} ${cmd.action}`);
      });
      return 'handled';
    case 'page':
      guard(env, () => {
        const outcome = env.page(cmd.message);
        switch (outcome) {
          case 'empty':
            env.reply('/page needs a message. Example: /page the lights flicker on level 3.');
            break;
          case 'limited':
            env.reply('I heard you the first five times. The line needs a minute. So do I.');
            break;
          case 'paged':
            env.reply(PAGE_ACK);
            break;
        }
      });
      return 'handled';
    case 'unknown':
      // Task 11: author-only reply listing the valid commands.
      guard(env, () => {
        env.reply(UNKNOWN_SLASH_NOTE);
      });
      return 'handled';
  }
}

export const UNKNOWN_SLASH_NOTE =
  "I don't know that one. The line takes /who, /me, and /page.";
