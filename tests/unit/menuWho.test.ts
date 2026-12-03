// Menu WHO shows real party-line presence, not a placeholder.
import './env-first.js';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { menuScreen } from '../../src/session/menu.js';
import { getPartyLine, resetPartyLine } from '../../src/chat/partyLine.js';
import type { ScreenCtx } from '../../src/session/screen.js';
import type { Session } from '../../src/types.js';

beforeEach(() => resetPartyLine());

function runWho(): string {
  let out = '';
  const ctx = {
    session: { handle: 'Mortis' } as Session,
    io: { write: (t: string) => { out += t; }, close: () => {} },
    go: () => {},
    refresh: () => {},
  } as ScreenCtx;
  menuScreen.onLine('WHO', ctx);
  return out;
}

test('WHO lists callers on the party line and drops the placeholder', () => {
  const line = getPartyLine();
  line.join('Nyx', { push(): void {} });
  line.join('Vesper', { push(): void {} });
  const out = runWho();
  assert.match(out, /Nyx/);
  assert.match(out, /Vesper/);
  assert.match(out, /The SysOp/);
  assert.match(out, /On the line \(3, counting me\)/);
  assert.doesNotMatch(out, /opens soon|Just you/);
});

test('WHO with an empty line still shows the SysOp', () => {
  const out = runWho();
  assert.match(out, /On the line \(1, counting me\)/);
  assert.doesNotMatch(out, /opens soon/);
});

import { normalizeLine } from '../../src/session/parser.js';

test('normalizeLine flattens interior tabs and newlines (regression)', () => {
  assert.equal(normalizeLine('a\tb\nc\rd'), 'a b c d');
  assert.doesNotMatch(normalizeLine('x\ty'), /[\x00-\x1f\x7f]/);
});

import { composePostScreen } from '../../src/boards/screens.js';

test('compose render never shows raw escapes or overlong subjects (regression)', () => {
  const session = {
    userId: 1,
    handle: 'Mortis',
    screen: 'compose-post',
    connectedAt: 0,
    moduleContext: {
      boardId: 1, boardPage: 1, postId: null, replyPage: 1,
      draft: { subject: `\x1b\x1b[1m${'S'.repeat(80)}\nx`, bodyLines: ['b'], stage: 'confirm' },
      partyLine: false, doorRunId: null,
    },
  } as unknown as Session;
  const out = composePostScreen.render(session);
  const visible = out.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '');
  assert.ok(!visible.includes('\x1b'));
  for (const l of visible.split('\n')) assert.ok(l.length <= 80, l);
});
