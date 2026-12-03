// The main menu. Hotkeys act without Enter; line commands also work.
import { banner, C, hr } from '../util/ansi.js';
import type { Screen, ScreenCtx } from './screen.js';
import { UNKNOWN_CMD } from './screen.js';
import { parseLine } from './parser.js';
import { leaderboardText } from '../door/leaderboard.js';
import { getPartyLine } from '../chat/partyLine.js';

/** Live party-line presence, plus a nudge for callers not yet on it. */
export function whoText(): string {
  const rows = getPartyLine().whoLines();
  rows.push('Press C to join them.');
  return rows.join('\n');
}

function options(): string {
  return [
    `${C.bright}${C.cyan}[M]${C.reset} Messages       Read and leave word on the boards`,
    `${C.bright}${C.cyan}[C]${C.reset} Chat           Join the party line`,
    `${C.bright}${C.cyan}[D]${C.reset} Door Games     The Crypt of the Dead Modem`,
    `${C.bright}${C.cyan}[F]${C.reset} Files          Public-domain texts, 90s style`,
    `${C.bright}${C.cyan}[L]${C.reset} Login Info     Your stats on this board`,
    `${C.bright}${C.cyan}[G]${C.reset} SysOp Log      Everything the SysOp has been up to`,
    `${C.bright}${C.cyan}[H]${C.reset} Help           What all these letters do`,
    `${C.bright}${C.cyan}[B]${C.reset} Bye            Log off (the line remembers you)`,
  ].join('\n');
}

export const menuScreen: Screen = {
  id: 'menu',
  render(session) {
    return [
      banner('banner'),
      hr(),
      `Good to see the line hold, ${C.bright}${session.handle}${C.reset}.`,
      hr(),
      options(),
      hr(),
      `${C.dim}Your choice, caller (single key, or a word + Enter):${C.reset} `,
    ].join('\n');
  },
  help() {
    return [
      'Hotkeys: M messages, C chat, D door, F files, L login info,',
      'G SysOp log, H help, B bye. You can also type the word and Enter.',
      'SCORES shows the door-game leaderboard.',
    ];
  },
  onLine(input, ctx: ScreenCtx) {
    const result = parseLine(input, 'menu');
    if (result.kind === 'empty') return;
    const name = result.kind === 'command' ? result.name : '';
    switch (name) {
      case 'BOARDS':
        ctx.go('board-list');
        return;
      case 'CHAT':
        ctx.go('chat');
        return;
      case 'DOOR':
        ctx.go('door');
        return;
      case 'SCORES':
        ctx.io.write(`\n${leaderboardText()}\n\n`);
        ctx.refresh();
        return;
      case 'FILES':
        ctx.go('files');
        return;
      case 'WHO':
        ctx.io.write(`\n${whoText()}\n\n`);
        ctx.refresh();
        return;
      case 'INFO':
        ctx.go('login-info');
        return;
      case 'LOG':
        ctx.go('caller-log');
        return;
      default:
        ctx.io.write(`\n${UNKNOWN_CMD}\n\n`);
        ctx.refresh();
        return;
    }
  },
};
