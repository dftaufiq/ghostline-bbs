// ANSI art loading with plain-text fallback (REQ-1.1: missing banner
// must never crash or render a broken screen).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { appendLog } from '../data/sysopLog.js';

const cache = new Map<string, string>();

export const C = {
  dim: '\x1b[2m',
  bright: '\x1b[1m',
  cyan: '\x1b[36m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  magenta: '\x1b[35m',
  red: '\x1b[31m',
  reset: '\x1b[0m',
};

const FALLBACKS: Record<string, string> = {
  banner: `${C.cyan}G H O S T L I N E   B B S${C.reset}
${C.dim}the board that refused to die${C.reset}`,
  boards: `${C.cyan}M E S S A G E   B O A R D S${C.reset}`,
  files: `${C.green}F I L E   A R E A${C.reset}\n${C.dim}public domain, 1993 style. no uploads. no refunds.${C.reset}`,
  'door-title': `${C.magenta}C R Y P T   O F   T H E   D E A D   M O D E M${C.reset}`,
  'door-escape': `${C.yellow}D A Y L I G H T .   Y O U   E S C A P E D .${C.reset}`,
  'door-death': `${C.red}N O   C A R R I E R .   Y O U   D I E D .${C.reset}`,
};

export function banner(name: string): string {
  const cached = cache.get(name);
  if (cached !== undefined) return cached;
  let art: string;
  try {
    art = readFileSync(join('public', 'ansi', `${name}.ans`), 'utf8');
  } catch {
    // No art in the rack. We improvise; that's what 1993 taught us.
    art = FALLBACKS[name] ?? `${C.cyan}${name.toUpperCase()}${C.reset}`;
    try {
      appendLog('SYSTEM', `The ${name} banner went missing from the art rack.`);
    } catch {
      // Nothing to lean on. The plain header will do.
    }
  }
  cache.set(name, art);
  return art;
}

export function hr(char = '-', width = 79): string {
  return C.dim + char.repeat(width) + C.reset;
}
