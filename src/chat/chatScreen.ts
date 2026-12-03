// The party-line screen (party-line task 9; REQ-1.1, REQ-3.3):
// banner on entry, plain lines broadcast, `Q` leaves, slash commands
// go to the executor. Chat lines reach an on-line session on whatever
// screen it is showing, through the connection's pusher.
import type { Session } from '../types.js';
import type { Screen, ScreenCtx, ScreenIo } from '../session/screen.js';
import { banner, C, hr } from '../util/ansi.js';
import { executeSlash, parseSlash, type SlashEnv } from './commands.js';
import { join, leave } from './membership.js';
import { makeSessionPage, type PageOutcome } from './pager.js';
import { getPartyLine } from './partyLine.js';
import { chatBody, sanitizeChat } from './sanitize.js';
import type { ChatPusher } from './types.js';

export const CHAT_PROMPT = `${C.dim}chat>${C.reset} `;

/**
 * A pusher that writes a chat line to the terminal on its own row,
 * then re-prompts when the caller is looking at the chat screen.
 */
export function makeChatPusher(
  write: (text: string) => void,
  currentScreen: () => string | null,
): ChatPusher {
  return {
    push(text: string): void {
      write(`\n${text}\n`);
      if (currentScreen() === 'chat') write(CHAT_PROMPT);
    },
  };
}

// /page limiters live and die with the session object (no DB).
const pagers = new WeakMap<Session, (message: string) => PageOutcome>();

function pagerFor(session: Session): (message: string) => PageOutcome {
  let page = pagers.get(session);
  if (page === undefined) {
    page = makeSessionPage(session.handle);
    pagers.set(session, page);
  }
  return page;
}

const fallbackPushers = new WeakMap<ScreenIo, ChatPusher>();

function pusherFor(ctx: ScreenCtx): ChatPusher {
  if (ctx.io.pusher !== undefined) return ctx.io.pusher;
  let p = fallbackPushers.get(ctx.io);
  if (p === undefined) {
    p = makeChatPusher((t) => ctx.io.write(t), () => ctx.session.screen);
    fallbackPushers.set(ctx.io, p);
  }
  return p;
}

function slashEnv(ctx: ScreenCtx): SlashEnv {
  const line = getPartyLine();
  const author = pusherFor(ctx);
  return {
    handle: ctx.session.handle,
    reply: (text) => author.push(text),
    broadcast: (text) => line.broadcastLine(chatBody(text)),
    whoLines: () => line.whoLines(),
    page: (message) => pagerFor(ctx.session)(sanitizeChat(message).slice(0, 500)),
  };
}

export const chatScreen: Screen = {
  id: 'chat',
  render() {
    return [
      banner('chat'),
      hr(),
      `${C.dim}Everyone on the line hears you. Commands: /who, /me, /page. Q leaves.${C.reset}`,
      hr(),
    ].join('\n');
  },
  onEnter(ctx) {
    // Entry, refresh, and resume all land here. Join is idempotent:
    // a re-seat is silent, a first join is announced by the channel.
    const result = join(ctx.session, pusherFor(ctx));
    if (result === 'reseated') ctx.io.write(CHAT_PROMPT);
  },
  help() {
    return [
      'Type to talk; everyone on the line hears you.',
      '/who   who is on the line      /me <action>   emote',
      '/page <message>   disturb the SysOp      Q   leave the line',
    ];
  },
  onLine(input, ctx) {
    if (input.trim().toUpperCase() === 'Q') {
      leave(ctx.session, 'quit');
      ctx.go('menu');
      return;
    }
    if (!ctx.session.moduleContext.partyLine) join(ctx.session, pusherFor(ctx));
    const cmd = parseSlash(input);
    if (cmd.kind === 'plain') {
      const body = chatBody(cmd.text);
      if (body.length === 0) {
        ctx.io.write(CHAT_PROMPT);
        return;
      }
      getPartyLine().broadcast(ctx.session.handle, body);
      return;
    }
    executeSlash(cmd, slashEnv(ctx));
  },
};
