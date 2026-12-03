// Router robustness, property-based (terminal-session task 14; REQ-3.1):
// arbitrary (screen, input) pairs through the router with mocked
// handlers never throw; a throwing handler renders the in-world error
// instead of a stack trace.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { routeLine, routeHotkey, type ScreenMap } from '../../src/session/router.js';
import type { Screen } from '../../src/session/screen.js';
import type { ScreenCtx } from '../../src/session/screen.js';
import { normalizeLine } from '../../src/session/parser.js';
import { IN_WORLD_ERROR } from '../../src/session/screen.js';
import type { ScreenId, Session } from '../../src/types.js';

const SCREEN_IDS: ScreenId[] = [
  'menu',
  'login-info',
  'caller-log',
  'board-list',
  'board-index',
  'thread-view',
  'compose-post',
  'compose-reply',
  'chat',
  'door',
  'files',
  'file-ceremony',
];

const arbitraryScreen = fc.constantFrom<ScreenId>(...SCREEN_IDS);
const hostileString = fc.string({ maxLength: 2048 });

function makeSession(screen: ScreenId): Session {
  return {
    userId: 1,
    handle: 'prop_caller',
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
}

interface CtxState {
  written: string[];
  closed: string | null;
  goes: ScreenId[];
  session: Session;
}

function makeCtx(screen: ScreenId): { ctx: ScreenCtx; state: CtxState } {
  const state: CtxState = {
    written: [],
    closed: null,
    goes: [],
    session: makeSession(screen),
  };
  const ctx: ScreenCtx = {
    session: state.session,
    io: {
      write: (t: string) => {
        state.written.push(t);
      },
      close: (reason: string) => {
        state.closed = reason;
      },
    },
    go: (s: ScreenId) => {
      state.goes.push(s);
      state.session.screen = s;
    },
    refresh: () => {
      /* no-op: rendering is not under test here */
    },
  };
  return { ctx, state };
}

/** A screen mock with configurable misbehavior. */
function mockScreen(behavior: 'ok' | 'throw' | 'garbage'): Screen {
  const boom = (): never => {
    throw new Error('the handler exploded');
  };
  return {
    id: 'menu' as ScreenId,
    render: () =>
      behavior === 'throw' ? boom() : behavior === 'garbage' ? (undefined as unknown as string) : 'rendered',
    onLine: (_input: string, _ctx: ScreenCtx): void => {
      if (behavior === 'throw') boom();
      if (behavior === 'garbage') (undefined as unknown as () => void)();
    },
    help: () =>
      behavior === 'throw'
        ? boom()
        : behavior === 'garbage'
          ? (undefined as unknown as string[])
          : ['mock help'],
  };
}

function mockScreens(behavior: 'ok' | 'throw' | 'garbage'): ScreenMap {
  const map = {} as ScreenMap;
  for (const id of SCREEN_IDS) map[id] = mockScreen(behavior);
  return map;
}

test('arbitrary (screen, input) through the router never throws', () => {
  fc.assert(
    fc.property(
      arbitraryScreen,
      hostileString,
      fc.constantFrom<'ok' | 'throw' | 'garbage'>('ok', 'throw', 'garbage'),
      (screen: ScreenId, input: string, behavior) => {
        const { ctx } = makeCtx(screen);
        assert.doesNotThrow(() => routeLine(input, ctx, mockScreens(behavior)));
        return true;
      },
    ),
  );
});

test('a throwing screen handler renders the in-world error, never a stack trace', () => {
  fc.assert(
    fc.property(arbitraryScreen, hostileString, (screen: ScreenId, input: string) => {
      fc.pre(normalizeLine(input).length > 0);
      const { ctx, state } = makeCtx(screen);
      routeLine(input, ctx, mockScreens('throw'));
      const out = state.written.join('');
      assert.ok(out.includes(IN_WORLD_ERROR), 'in-world error rendered');
      assert.ok(!out.toLowerCase().includes('error:'), 'no technical error text');
      return true;
    }),
  );
});

test('the router survives garbage-returning handlers', () => {
  fc.assert(
    fc.property(arbitraryScreen, hostileString, (screen: ScreenId, input: string) => {
      const { ctx } = makeCtx(screen);
      assert.doesNotThrow(() => routeLine(input, ctx, mockScreens('garbage')));
      return true;
    }),
  );
});

test('arbitrary hotkeys through the router never throw', () => {
  fc.assert(
    fc.property(
      arbitraryScreen,
      fc.string({ minLength: 1, maxLength: 1 }),
      (screen: ScreenId, key: string) => {
        const { ctx } = makeCtx(screen);
        // Hotkeys only act on the menu, but the router must survive any
        // screen/key combination anyway.
        assert.doesNotThrow(() => routeHotkey(key, ctx));
        return true;
      },
    ),
  );
});

test('a hotkey on the menu always ends in a known state', () => {
  fc.assert(
    fc.property(fc.constantFrom('M', 'C', 'D', 'F', 'L', 'G', 'H', 'B', 'm', 'q', 'Z'), (key: string) => {
      const { ctx, state } = makeCtx('menu');
      routeHotkey(key, ctx);
      // Either the caller was routed somewhere, told something, or shown
      // help — and B closes the line. No throw, no stack trace.
      const did = state.goes.length > 0 || state.written.length > 0 || state.closed !== null;
      assert.ok(did || key.toUpperCase() === 'Q' || key.toUpperCase() === 'Z');
      return true;
    }),
  );
});
