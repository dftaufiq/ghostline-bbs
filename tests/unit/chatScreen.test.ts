// ChatScreen (party-line task 9; REQ-1.1, REQ-3.3): banner on entry,
// plain lines broadcast, Q leaves, slash commands execute, lines reach
// an on-line session whatever screen it is on.
import './env-first.js';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { chatScreen, makeChatPusher, CHAT_PROMPT } from '../../src/chat/chatScreen.js';
import { getPartyLine, resetPartyLine } from '../../src/chat/partyLine.js';
import { FADE_NOTE } from '../../src/chat/sanitize.js';
import { UNKNOWN_SLASH_NOTE } from '../../src/chat/commands.js';
import { SCREENS } from '../../src/session/screens.js';
import { routeHotkey, routeLine } from '../../src/session/router.js';
import type { ScreenCtx } from '../../src/session/screen.js';
import type { ChatPusher } from '../../src/chat/types.js';
import type { ScreenId, Session } from '../../src/types.js';

interface Caller {
  session: Session;
  ctx: ScreenCtx;
  out: string[];
  goes: ScreenId[];
  closed: string | null;
}

function makeCaller(handle: string, screen: ScreenId = 'menu'): Caller {
  const session: Session = {
    userId: 1,
    handle,
    screen,
    connectedAt: 0,
    moduleContext: {
      boardId: null,
      boardPage: 1,
      postId: null,
      replyPage: 1,
      draft: null,
      partyLine: false,
      doorRunId: null,
    },
  };
  const c: Caller = { session, out: [], goes: [], closed: null, ctx: null as unknown as ScreenCtx };
  const pusher: ChatPusher = makeChatPusher(
    (t) => c.out.push(t),
    () => c.session.screen,
  );
  c.ctx = {
    session,
    io: { write: (t) => c.out.push(t), close: (r) => (c.closed = r), pusher },
    go: (s) => {
      c.goes.push(s);
      session.screen = s;
      // Mirror Connection.renderScreen: render, then onEnter.
      c.out.push(SCREENS[s].render(session));
      SCREENS[s].onEnter?.(c.ctx);
    },
    refresh: () => {},
  };
  return c;
}

const text = (c: Caller) => c.out.join('');

beforeEach(() => resetPartyLine());

test('the C hotkey and the CHAT command both open the chat screen', () => {
  const a = makeCaller('Mortis');
  routeHotkey('c', a.ctx);
  assert.deepEqual(a.goes, ['chat']);
  const b = makeCaller('Vesper');
  routeLine('chat', b.ctx);
  assert.deepEqual(b.goes, ['chat']);
});

test('entering renders the banner, joins the line, and announces', () => {
  const a = makeCaller('Mortis');
  a.ctx.go('chat');
  assert.equal(a.session.moduleContext.partyLine, true);
  assert.deepEqual(getPartyLine().presence(), ['Mortis']);
  assert.match(text(a), /P A R T Y/);
  assert.match(text(a), /Mortis/);
  assert.match(text(a), /The SysOp/);
  assert.ok(text(a).endsWith(CHAT_PROMPT));
});

test('a plain line reaches everyone, author included, as one line', () => {
  const a = makeCaller('Mortis');
  const b = makeCaller('Vesper');
  a.ctx.go('chat');
  b.ctx.go('chat');
  const markA = a.out.length;
  const markB = b.out.length;
  routeLine('anyone alive out there', a.ctx);
  assert.match(a.out.slice(markA).join(''), /Mortis anyone alive out there/);
  assert.match(b.out.slice(markB).join(''), /Mortis anyone alive out there/);
});

test('chat words are not router commands: "help" and "menu" are talk', () => {
  const a = makeCaller('Mortis');
  a.ctx.go('chat');
  const mark = a.out.length;
  routeLine('menu', a.ctx);
  routeLine('help me', a.ctx);
  assert.equal(a.session.screen, 'chat');
  assert.match(a.out.slice(mark).join(''), /Mortis menu/);
  assert.match(a.out.slice(mark).join(''), /Mortis help me/);
});

test('empty lines broadcast nothing', () => {
  const a = makeCaller('Mortis');
  const b = makeCaller('Vesper');
  a.ctx.go('chat');
  b.ctx.go('chat');
  const markB = b.out.length;
  routeLine('   ', a.ctx);
  routeLine('\x1b[31m\x07', a.ctx);
  assert.equal(b.out.length, markB);
});

test('control characters and ANSI are stripped before broadcast', () => {
  const a = makeCaller('Mortis');
  const b = makeCaller('Vesper');
  a.ctx.go('chat');
  b.ctx.go('chat');
  const markB = b.out.length;
  routeLine('hi\x1b[2J there\x07', a.ctx);
  const seen = b.out.slice(markB).join('');
  assert.ok(!seen.includes('\x1b[2J'));
  assert.match(seen, /Mortis hi there/);
});

test('a megabyte line is cut with the fade note', () => {
  const a = makeCaller('Mortis');
  a.ctx.go('chat');
  const mark = a.out.length;
  routeLine('q'.repeat(1_000_000), a.ctx);
  const seen = a.out.slice(mark).join('');
  assert.ok(seen.includes(FADE_NOTE));
  assert.ok(seen.length < 700);
});

test('Q leaves the line, announces it, and returns to the menu', () => {
  const a = makeCaller('Mortis');
  const b = makeCaller('Vesper');
  a.ctx.go('chat');
  b.ctx.go('chat');
  const markB = b.out.length;
  routeLine('q', a.ctx);
  assert.equal(a.session.screen, 'menu');
  assert.equal(a.session.moduleContext.partyLine, false);
  assert.deepEqual(getPartyLine().presence(), ['Vesper']);
  assert.match(b.out.slice(markB).join(''), /Mortis/);
});

test('a bare BYE in chat leaves the line and closes the session', () => {
  const a = makeCaller('Mortis');
  const b = makeCaller('Vesper');
  a.ctx.go('chat');
  b.ctx.go('chat');
  const markB = b.out.length;
  routeLine('bye', a.ctx);
  assert.equal(a.closed, 'Requested logoff.');
  assert.deepEqual(getPartyLine().presence(), ['Vesper']);
  assert.match(b.out.slice(markB).join(''), /Mortis/);
});

test('slash commands run: /who to the author only, /me to everyone', () => {
  const a = makeCaller('Mortis');
  const b = makeCaller('Vesper');
  a.ctx.go('chat');
  b.ctx.go('chat');
  const markA = a.out.length;
  const markB = b.out.length;
  routeLine('/who', a.ctx);
  assert.match(a.out.slice(markA).join(''), /On the line \(3, counting me\)/);
  assert.equal(b.out.length, markB);
  routeLine('/me drifts through the wall', a.ctx);
  assert.match(b.out.slice(markB).join(''), /\* Mortis drifts through the wall/);
});

test('an unknown slash command answers the author alone', () => {
  const a = makeCaller('Mortis');
  const b = makeCaller('Vesper');
  a.ctx.go('chat');
  b.ctx.go('chat');
  const markB = b.out.length;
  routeLine('/dance', a.ctx);
  assert.ok(text(a).includes(UNKNOWN_SLASH_NOTE));
  assert.equal(b.out.length, markB);
});

test('lines reach an on-line session on another screen, without a chat prompt', () => {
  const a = makeCaller('Mortis');
  const b = makeCaller('Vesper');
  a.ctx.go('chat');
  b.ctx.go('chat');
  b.session.screen = 'board-list';
  const markB = b.out.length;
  routeLine('hello from the other side', a.ctx);
  const seen = b.out.slice(markB).join('');
  assert.match(seen, /Mortis hello from the other side/);
  assert.ok(!seen.includes(CHAT_PROMPT));
});

test('a refresh while on the line re-seats silently (no second announcement)', () => {
  const a = makeCaller('Mortis');
  a.ctx.go('chat');
  const before = a.out.length;
  chatScreen.onEnter?.(a.ctx);
  assert.deepEqual(a.out.slice(before), [CHAT_PROMPT]);
  assert.equal(getPartyLine().size, 1);
});
