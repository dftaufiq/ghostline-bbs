// Small informational screens: login info (L) and the caller log (G).
import { C, hr } from '../util/ansi.js';
import { recentLog } from '../data/sysopLog.js';
import { getDb } from '../data/db.js';
import { countPostsForUser } from '../data/boards.js';
import { fmtBbsDate, fmtBbsTime } from '../util/render.js';
import type { Screen, ScreenCtx } from './screen.js';
import { parseLine } from './parser.js';
import type { Session } from '../types.js';

function backGate(input: string, ctx: ScreenCtx): boolean {
  const result = parseLine(input, 'login-info');
  if (result.kind === 'command' && (result.name === 'MENU' || result.name === 'Q' || result.name === 'QUIT')) {
    ctx.go('menu');
    return true;
  }
  return false;
}

export const loginInfoScreen: Screen = {
  id: 'login-info',
  render(session: Session) {
    const joined = fmtBbsDate(session.connectedAt);
    const posts = countPostsForUser(getDb(), session.userId);
    return [
      hr('='),
      `${C.bright}LOGIN INFO${C.reset}`,
      hr('='),
      `Handle       ${session.handle}`,
      `Since        ${joined} (this call)`,
      `Posts        ${posts}`,
      `Billing      ${C.dim}the board forgives you${C.reset}`,
      '',
      `${C.dim}Press Enter or MENU to return.${C.reset} `,
    ].join('\n');
  },
  help() {
    return ['Enter or MENU returns to the main menu.'];
  },
  onLine(input, ctx) {
    if (backGate(input, ctx)) return;
    ctx.go('menu');
  },
};

export const callerLogScreen: Screen = {
  id: 'caller-log',
  render() {
    const lines = recentLog(8);
    const body =
      lines.length === 0
        ? ['The logbook is blank. Even I find that unsettling.']
        : lines.map(
            (l) =>
              `${C.dim}${fmtBbsDate(l.ts_utc)} ${fmtBbsTime(l.ts_utc)}${C.reset} ${l.detail}`,
          );
    return [
      hr('='),
      `${C.bright}CALLER LOG${C.reset}`,
      hr('='),
      ...body,
      '',
      `${C.dim}Press Enter or MENU to return.${C.reset} `,
    ].join('\n');
  },
  help() {
    return ['Enter or MENU returns to the main menu.'];
  },
  onLine(input, ctx) {
    if (backGate(input, ctx)) return;
    ctx.go('menu');
  },
};
