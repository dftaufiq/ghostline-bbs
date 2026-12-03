// Pure command parser. No I/O, no throws: total on every possible string.
// Property-based test target (tech.md, REQ-3.1).
import type { ParseResult, ScreenId } from '../types.js';

/** Commands reachable by name on each screen. HELP and BYE are global. */
const GLOBAL = new Set(['HELP', 'BYE', 'MENU']);

const SCREEN_COMMANDS: Record<ScreenId, Set<string>> = {
  menu: new Set(['BOARDS', 'CHAT', 'DOOR', 'FILES', 'INFO', 'LOG', 'WHO', 'SCORES']),
  'login-info': new Set(),
  'caller-log': new Set(),
  'board-list': new Set(['BOARDS', 'Q', 'QUIT']),
  'board-index': new Set(['BOARDS', 'Q', 'QUIT', 'POST', 'NEXT', 'N', 'PREV', 'P']),
  'thread-view': new Set(['BOARDS', 'Q', 'QUIT', 'REPLY', 'R', 'NEXT', 'N', 'PREV', 'P']),
  'compose-post': new Set(['ABORT', 'SEND']),
  'compose-reply': new Set(['ABORT', 'SEND']),
  // Chat lines are talk, not commands; the router hands them to ChatScreen.
  chat: new Set(['Q']),
  // The door game reads its own commands (Q, SCORES, moves); only the globals are routed.
  door: new Set(),
  files: new Set(['Q', 'QUIT']),
  // The ceremony is not interactive; only the globals are routed.
  'file-ceremony': new Set(),
};

function commandsFor(screenId: ScreenId): Set<string> {
  const set = new Set<string>(GLOBAL);
  for (const c of SCREEN_COMMANDS[screenId]) set.add(c);
  return set;
}

/**
 * Normalize arbitrary input: strip control characters (keeping spaces and
 * the printable range), collapse whitespace, cap length defensively.
 * Always returns a string.
 */
export function normalizeLine(input: string): string {
  if (typeof input !== 'string') return '';
  // Strip C0 controls and DEL, plus ANSI escape sequences.
  const stripped = input
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '');
  // Tab, newline and CR survive the strip above; flatten them to spaces.
  return stripped.replace(/[\t\n\r]/g, ' ').trim().slice(0, 256);
}

/**
 * Parse one line of input in the context of a screen.
 * Never throws; always returns a ParseResult.
 */
export function parseLine(input: string, screenId: ScreenId): ParseResult {
  const line = normalizeLine(input);
  if (line.length === 0) return { kind: 'empty' };
  const firstSpace = line.indexOf(' ');
  const head = (firstSpace === -1 ? line : line.slice(0, firstSpace)).toUpperCase();
  const args = firstSpace === -1 ? '' : line.slice(firstSpace + 1).trim();
  const commands = commandsFor(screenId);
  if (commands.has(head)) {
    return { kind: 'command', name: head, args };
  }
  return { kind: 'unknown', raw: line };
}

/**
 * Is this single character a menu hotkey on this screen?
 * Pure; false for anything that is not exactly one menu key.
 */
const MENU_KEYS = new Set(['M', 'C', 'D', 'F', 'H', 'L', 'G', 'B']);

export function isHotkey(char: string, screenId: ScreenId): boolean {
  if (typeof char !== 'string' || char.length !== 1) return false;
  if (screenId !== 'menu') return false;
  return MENU_KEYS.has(char.toUpperCase());
}
