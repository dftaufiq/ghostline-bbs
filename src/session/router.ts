// Router: maps parsed input and hotkeys to actions. Everything runs
// inside the caller's connection guard, and this module additionally
// converts handler failures to in-world errors (REQ-3.1, REQ-3.2).
// The screen table is injectable so the robustness property tests can
// drive the dispatch with hostile, throwing mocks (task 14).
import type { ScreenId } from '../types.js';
import type { Screen, ScreenCtx } from './screen.js';
import { IN_WORLD_ERROR } from './screen.js';
import { parseLine } from './parser.js';
import { SCREENS } from './screens.js';
import { cancelCeremony } from '../files/screens.js';
import { leave } from '../chat/membership.js';
import { C, hr } from '../util/ansi.js';

/** Every routable screen, keyed by id (injectable for tests). */
export type ScreenMap = Record<ScreenId, Screen>;

const BYE_SEQUENCE = [
  'Logging you off. The modem sighs; so do I.',
  'This line will remember you. Come back and wake it.',
  '— The SysOp (deceased, still on duty)',
].join('\n');

function safe(fn: () => void, ctx: ScreenCtx): void {
  try {
    fn();
  } catch {
    ctx.io.write(`\n${IN_WORLD_ERROR}\n\n`);
  }
}

/** Single-key hotkeys, honored on the main menu (REQ-3.1). */
export function routeHotkey(key: string, ctx: ScreenCtx): void {
  safe(() => {
    switch (key.toUpperCase()) {
      case 'M':
        ctx.go('board-list');
        return;
      case 'C':
        ctx.go('chat');
        return;
      case 'D':
        ctx.go('door');
        return;
      case 'F':
        ctx.go('files');
        return;
      case 'L':
        ctx.go('login-info');
        return;
      case 'G':
        ctx.go('caller-log');
        return;
      case 'H':
        showHelp(ctx);
        return;
      case 'B':
        bye(ctx);
        return;
      default:
        return;
    }
  }, ctx);
}

/** A full line of input on any screen (REQ-3.1, REQ-3.2). */
export function routeLine(
  text: string,
  ctx: ScreenCtx,
  screens: ScreenMap = SCREENS,
): void {
  safe(() => {
    if (ctx.session.screen === 'chat') {
      // On the line, words are talk. Only a bare BYE is a command here;
      // ChatScreen owns Q and the slash commands.
      if (text.trim().toUpperCase() === 'BYE') {
        bye(ctx);
        return;
      }
      screens[ctx.session.screen].onLine(text, ctx);
      return;
    }
    const result = parseLine(text, ctx.session.screen);
    if (result.kind === 'empty') {
      // The info screens promise "Press Enter ... to return".
      const here = ctx.session.screen;
      if (here === 'login-info' || here === 'caller-log') ctx.go('menu');
      return;
    }
    if (result.kind === 'command') {
      switch (result.name) {
        case 'HELP':
          showHelp(ctx, screens);
          return;
        case 'MENU':
          ctx.go('menu');
          return;
        case 'BYE':
          bye(ctx);
          return;
        default:
          break;
      }
    }
    // Everything else belongs to the current screen.
    const screen = screens[ctx.session.screen];
    screen.onLine(text, ctx);
  }, ctx);
}

function showHelp(ctx: ScreenCtx, screens: ScreenMap = SCREENS): void {
  const screen = screens[ctx.session.screen];
  const lines = screen.help();
  ctx.io.write(`\n${hr()}${C.bright}HELP${C.reset}${hr()}\n${lines.join('\n')}\n\n`);
  ctx.refresh();
}

function bye(ctx: ScreenCtx): void {
  cancelCeremony(ctx.session);
  leave(ctx.session, 'bye', { pusher: ctx.io.pusher });
  ctx.io.write(`\n${BYE_SEQUENCE}\n`);
  ctx.io.close('Requested logoff.');
}
