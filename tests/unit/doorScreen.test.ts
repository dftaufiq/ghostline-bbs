// DoorScreen (door-game tasks 8-10, 12; REQ-1.1, 4.1, 5.1, 6.1, 7.1).
import './env-first.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { doorScreen, currentRun } from '../../src/door/screen.js';
import { getDb } from '../../src/data/db.js';
import { createUser } from '../../src/data/users.js';
import { personalBest, topRuns } from '../../src/data/doorRuns.js';
import { on } from '../../src/events.js';
import { leaderboardText } from '../../src/door/leaderboard.js';
import type { ScreenCtx } from '../../src/session/screen.js';
import type { ScreenId, Session } from '../../src/types.js';

const WIN = ['s', 'take modem', 's', 'e', 'take card', 'n', 'e', 'take handset', 's', 'take coil', 'e'];

function setup(handle: string) {
  const user = createUser(getDb(), handle, 'pw');
  assert.ok(user !== null);
  const session: Session = {
    userId: user.id,
    handle,
    screen: 'door',
    connectedAt: 0,
    moduleContext: {
      boardId: null, boardPage: 1, postId: null, replyPage: 1,
      draft: null, partyLine: false, doorRunId: null,
    },
  };
  const out: string[] = [];
  const ctx: ScreenCtx = {
    session,
    io: { write: (t) => out.push(t), close: () => {} },
    go: (s: ScreenId) => { session.screen = s; },
    refresh: () => {},
  };
  const send = (line: string) => doorScreen.onLine(line, ctx);
  return { session, ctx, out, send, text: () => out.join('') };
}

test('title card, START begins a run in the entry room, lines <= 80 cols', () => {
  const t = setup('doorA');
  assert.match(doorScreen.render(t.session), /START/);
  t.send('start');
  assert.ok(t.session.moduleContext.doorRunId !== null);
  assert.match(t.text(), /Exits:/);
  for (const line of t.text().split('\n')) assert.ok(line.length <= 80, line);
  assert.match(doorScreen.render(t.session), /Exits:/, 'render shows the room while a run is live');
});

test('Q mid-run ends unrecorded and returns to the menu', () => {
  const t = setup('doorB');
  t.send('start');
  t.send('q');
  assert.equal(t.session.screen, 'menu');
  assert.equal(t.session.moduleContext.doorRunId, null);
  assert.equal(personalBest(getDb(), t.session.userId), null);
});

test('winning run persists, emits RUN_FINISHED, congratulates; worse run keeps best', () => {
  const events: { score: number; outcome: string }[] = [];
  on('RUN_FINISHED', (e) => events.push(e));
  const t = setup('doorC');
  t.send('start');
  for (const c of WIN) t.send(c);
  assert.equal(t.session.screen, 'menu');
  assert.equal(events.length, 1);
  assert.equal(events[0]?.score, 495);
  assert.match(t.text(), /Final score: 495/);
  assert.match(t.text(), /first recorded escape/);
  assert.equal(personalBest(getDb(), t.session.userId)?.best_score, 495);
  // A slower escape: wander first (costs turns, same artifacts).
  t.session.screen = 'door';
  t.send('start');
  t.send('look');
  for (const c of WIN) t.send(c);
  assert.equal(personalBest(getDb(), t.session.userId)?.best_score, 495);
  assert.match(t.text(), /best stands at 495/);
  assert.match(leaderboardText(), /doorC/);
});

test('stale doorRunId is treated as no run; garbage input never throws', () => {
  const t = setup('doorD');
  t.session.moduleContext.doorRunId = 'run-bogus';
  assert.equal(currentRun(t.session), null);
  assert.equal(t.session.moduleContext.doorRunId, null);
  for (const junk of ['', '\x1b[31m', 'x'.repeat(1_000_000), '\x00\x01', 'take', 'SCORES']) {
    t.send(junk);
  }
  t.send('start');
  for (const junk of ['', '\x1b[2J', 'x'.repeat(1_000_000), 'take', 'SCORES', 'help']) {
    t.send(junk);
  }
  assert.ok(topRuns(getDb(), 10) !== null);
});

test('in-game SCORES and the end ledger keep column alignment and banners stay multi-line', () => {
  const t = setup('doorE');
  t.send('start');
  for (const c of WIN) t.send(c);
  const table = leaderboardText().split('\n');
  assert.ok(table.length > 1);
  const afterFinish = t.text();
  for (const row of table) assert.ok(afterFinish.includes(`\n${row}`), `ledger row kept verbatim: ${row}`);
  t.out.length = 0;
  t.session.screen = 'door';
  t.send('start');
  t.send('scores');
  const text = t.text();
  for (const row of table) assert.ok(text.includes(`\n${row}`), `SCORES row kept verbatim: ${row}`);
  t.send('q');
});
