// FileList and BaudCeremony (file-area tasks 3, 4, 6; REQ-1.1, 2.1, 5.1).
import './env-first.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  fileListScreen,
  fileCeremonyScreen,
  ceremonyTick,
  cancelCeremony,
  ceremonyActive,
  formatProgress,
  STEPS,
  CEREMONY_MS,
} from '../../src/files/screens.js';
import { setCatalogue, type FileEntry } from '../../src/files/catalogue.js';
import { routeHotkey } from '../../src/session/router.js';
import { menuScreen } from '../../src/session/menu.js';
import { stripAnsi } from '../../src/util/render.js';
import type { ScreenCtx, Screen } from '../../src/session/screen.js';
import type { ScreenId, Session } from '../../src/types.js';

const ENTRIES: FileEntry[] = [
  { id: 1, realName: 'GHSTRULE.TXT', displayName: 'GHSTRULE.TXT', description: 'House rules. Short.', bytes: 1234 },
  { id: 2, realName: 'CRYPTHNT.TXT', displayName: 'CRYPTHNT.TXT', description: 'Door game hints.', bytes: 38912 },
];

function setup(screen: ScreenId = 'files') {
  const session: Session = {
    userId: 1, handle: 'filer', screen, connectedAt: 0,
    moduleContext: {
      boardId: null, boardPage: 1, postId: null, replyPage: 1,
      draft: null, partyLine: false, doorRunId: null,
    },
  };
  const out: string[] = [];
  let refreshes = 0;
  const screens: Partial<Record<ScreenId, Screen>> = { 'file-ceremony': fileCeremonyScreen };
  const ctx: ScreenCtx = {
    session,
    io: { write: (t) => out.push(t), close: () => {} },
    go: (s) => {
      session.screen = s;
      screens[s]?.onEnter?.(ctx);
    },
    refresh: () => { refreshes++; },
  };
  return { session, ctx, out, text: () => out.join(''), refreshes: () => refreshes };
}

function assertWidth(text: string): void {
  for (const line of stripAnsi(text).split(/[\r\n]/)) assert.ok(line.length <= 80, line);
}

test('list render shows entries, sizes with separators, <= 80 cols', () => {
  setCatalogue(ENTRIES);
  const t = setup();
  const r = fileListScreen.render(t.session);
  assert.match(r, /GHSTRULE\.TXT/);
  assert.match(r, /38,912/);
  assertWidth(r);
});

test('empty catalogue shows the bare shelves note', () => {
  setCatalogue([]);
  const t = setup();
  assert.match(fileListScreen.render(t.session), /The shelves are bare\. Even the ghosts took their files\./);
});

test('Q goes to the menu', () => {
  setCatalogue(ENTRIES);
  const t = setup();
  fileListScreen.onLine('q', t.ctx);
  assert.equal(t.session.screen, 'menu');
});

test('unknown number and junk are in-world, never echoed, and refresh', () => {
  setCatalogue(ENTRIES);
  const t = setup();
  fileListScreen.onLine('99', t.ctx);
  fileListScreen.onLine('zzzSECRETzzz', t.ctx);
  assert.equal(t.session.screen, 'files');
  assert.equal(t.refreshes(), 2);
  assert.ok(!t.text().includes('99'));
  assert.ok(!t.text().includes('SECRET'));
});

test('valid number runs the ceremony to the OSC 8 link and back to the list', () => {
  setCatalogue(ENTRIES);
  const t = setup();
  fileListScreen.onLine('2', t.ctx);
  assert.equal(t.session.screen, 'file-ceremony');
  assert.ok(ceremonyActive(t.session));
  assert.match(fileCeremonyScreen.render(t.session), /CRYPTHNT\.TXT/);
  for (let i = 0; i < STEPS; i++) ceremonyTick(t.session);
  const text = t.text();
  assert.match(text, /\x1b\]8;;\/files\/CRYPTHNT\.TXT\x07[^\x07]+\x1b\]8;;\x07/);
  assert.match(text, /100%  38,912 bytes/);
  assert.equal(t.session.screen, 'files');
  assert.ok(!ceremonyActive(t.session));
  assertWidth(text);
});

test('cancelCeremony stops further writes and clears state', () => {
  setCatalogue(ENTRIES);
  const t = setup();
  fileListScreen.onLine('1', t.ctx);
  ceremonyTick(t.session);
  const before = t.out.length;
  cancelCeremony(t.session);
  ceremonyTick(t.session);
  assert.equal(t.out.length, before);
  assert.ok(!ceremonyActive(t.session));
});

test('tick cancels itself when the caller left the ceremony screen', () => {
  setCatalogue(ENTRIES);
  const t = setup();
  fileListScreen.onLine('1', t.ctx);
  t.session.screen = 'menu';
  ceremonyTick(t.session);
  assert.ok(!ceremonyActive(t.session));
});

test('a throwing write cancels the ceremony', () => {
  setCatalogue(ENTRIES);
  const t = setup();
  fileListScreen.onLine('1', t.ctx);
  t.ctx.io.write = () => { throw new Error('gone'); };
  ceremonyTick(t.session);
  assert.ok(!ceremonyActive(t.session));
  assert.equal(t.session.screen, 'files');
});

test('a failing write mid-ceremony leaves the session on files', () => {
  setCatalogue(ENTRIES);
  const t = setup();
  fileListScreen.onLine('1', t.ctx);
  ceremonyTick(t.session);
  t.ctx.io.write = () => { throw new Error('gone'); };
  ceremonyTick(t.session);
  assert.equal(t.session.screen, 'files');
  assert.ok(!ceremonyActive(t.session));
});

test('ceremony header stays <= 80 columns for a 40-char display name', () => {
  const long = 'A'.repeat(36) + '.TXT';
  setCatalogue([{ id: 1, realName: 'LONG.TXT', displayName: long, description: 'x', bytes: 10 }]);
  const t = setup();
  fileListScreen.onLine('1', t.ctx);
  assertWidth(fileCeremonyScreen.render(t.session));
  cancelCeremony(t.session);
});

test('entering the ceremony with no state returns to the list', () => {
  const t = setup('file-ceremony');
  fileCeremonyScreen.onEnter?.(t.ctx);
  assert.equal(t.session.screen, 'files');
});

test('real interval runs, and cancel leaves no live timer', async () => {
  setCatalogue(ENTRIES);
  const t = setup();
  fileListScreen.onLine('1', t.ctx);
  await new Promise((r) => setTimeout(r, CEREMONY_MS / STEPS * 3 + 50));
  assert.match(t.text(), /Receiving: \[/);
  cancelCeremony(t.session);
  const before = t.out.length;
  await new Promise((r) => setTimeout(r, CEREMONY_MS / STEPS * 2 + 50));
  assert.equal(t.out.length, before);
});

test('formatProgress shape', () => {
  assert.equal(formatProgress(0, 0), ` Receiving: [${' '.repeat(30)}]   0%  0 bytes`);
  assert.match(formatProgress(50, 1000), /\[={14}>\s{15}\]  50%  1,000 bytes/);
  assert.match(formatProgress(100, 5), /\[={30}\] 100%/);
});

test('hotkey F and FILES from the menu reach the file list', () => {
  const a = setup('menu');
  routeHotkey('f', a.ctx);
  assert.equal(a.session.screen, 'files');
  const b = setup('menu');
  menuScreen.onLine('files', b.ctx);
  assert.equal(b.session.screen, 'files');
});
