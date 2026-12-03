// Small informational screens: login info (L) and the SysOp log (G, or LOG).
import { C, hr } from '../util/ansi.js';
import { recentLog } from '../data/sysopLog.js';
import { getDb } from '../data/db.js';
import { countPostsForUser } from '../data/boards.js';
import { fmtBbsDate } from '../util/render.js';
import type { Screen, ScreenCtx } from './screen.js';
import { IN_WORLD_ERROR } from './screen.js';
import { LOG_VIEW_LIMIT, renderLogView } from '../sysop/logView.js';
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

/** The SysOp log: last 50 entries from SQLite, newest last (sysop-agent REQ-7.1). */
export const callerLogScreen: Screen = {
  id: 'caller-log',
  render() {
    try {
      return renderLogView(recentLog(LOG_VIEW_LIMIT));
    } catch {
      return `${IN_WORLD_ERROR}\n\n${C.dim}Press Enter or MENU to return.${C.reset} `;
    }
  },
  help() {
    return ['Enter or MENU returns to the main menu.'];
  },
  onLine(input, ctx) {
    if (backGate(input, ctx)) return;
    ctx.go('menu');
  },
};
