// "Press Enter or MENU to return": a bare Enter on the info screens
// must go back to the menu (found by the closing smoke test).
import './env-first.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { routeLine } from '../../src/session/router.js';
import type { ScreenCtx } from '../../src/session/screen.js';
import type { ScreenId, Session } from '../../src/types.js';

function run(screen: ScreenId, text: string): ScreenId[] {
  const went: ScreenId[] = [];
  const ctx = {
    session: { handle: 'Mortis', screen } as Session,
    io: { write: () => {}, close: () => {} },
    go: (s: ScreenId) => { went.push(s); },
    refresh: () => {},
  } as ScreenCtx;
  routeLine(text, ctx);
  return went;
}

test('bare Enter leaves login-info and caller-log', () => {
  assert.deepEqual(run('login-info', ''), ['menu']);
  assert.deepEqual(run('caller-log', '  '), ['menu']);
});

test('bare Enter elsewhere stays put', () => {
  assert.deepEqual(run('menu', ''), []);
  assert.deepEqual(run('board-list', ''), []);
});
