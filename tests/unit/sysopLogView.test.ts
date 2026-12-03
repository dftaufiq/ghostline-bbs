// SysOp log view (sysop-agent task 10; REQ-7.1).
import './env-first.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getDb } from '../../src/data/db.js';
import { appendLog, recentLog } from '../../src/data/sysopLog.js';
import { LOG_VIEW_LIMIT, renderLogView, EMPTY_LOG } from '../../src/sysop/logView.js';
import { callerLogScreen } from '../../src/session/infoscreens.js';
import { stripAnsi } from '../../src/util/render.js';
import type { Session } from '../../src/types.js';
import type { ScreenCtx } from '../../src/session/screen.js';

const SESSION = { userId: 1, handle: 'x', screen: 'caller-log', connectedAt: 0 } as unknown as Session;
const plain = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, '');
const widest = (s: string) => Math.max(...plain(s).split('\n').map((l) => [...l].length));

const row = (i: number, detail: string) => ({ ts_utc: Date.UTC(2026, 11, 3, 12, i % 60), kind: 'X', detail });

test('empty log: one in-world line', () => {
  const out = plain(renderLogView([]));
  assert.ok(out.includes(EMPTY_LOG));
});

test('shows the most recent 50, newest last', () => {
  const newestFirst = Array.from({ length: 70 }, (_, i) => row(69 - i, `entry number ${69 - i}`));
  const out = plain(renderLogView(newestFirst));
  const nums = [...out.matchAll(/entry number (\d+)/g)].map((m) => Number(m[1]));
  assert.equal(nums.length, LOG_VIEW_LIMIT);
  assert.equal(nums[0], 20);
  assert.equal(nums[nums.length - 1], 69);
  assert.deepEqual(nums, [...nums].sort((a, b) => a - b));
});

test('every line fits in 80 columns, long entries wrap under their stamp', () => {
  const long = 'word '.repeat(60).trim();
  const out = plain(renderLogView([row(1, long), row(2, 'W'.repeat(400))]));
  assert.ok(widest(out) <= 80, `widest ${widest(out)}`);
  const lines = out.split('\n');
  assert.ok(lines.some((l) => /^ {15}word/.test(l)), 'continuation indented');
  assert.ok(lines[0] !== undefined && lines[0].length <= 80);
});

test('timestamps are BBS style', () => {
  assert.ok(plain(renderLogView([row(5, 'hello')])).includes('12/03/26 12:05 hello'));
});

test('hostile text is flattened: no escapes, controls, or newlines inside an entry', () => {
  const out = renderLogView([row(1, 'a\x1b[31mred\x1b[0m\x07 b\nc\u202e d\x00e')]);
  const body = plain(out);
  assert.ok(!/[\x00-\x09\x0b-\x1f\x7f\u202e]/.test(body.replace(/\n/g, '')));
  assert.ok(body.includes('ared'));
  assert.ok(widest(out) <= 80);
});

test('machine-sounding wording is translated', () => {
  const out = plain(renderLogView([row(1, 'Mortis left the party line (socket error).')]));
  assert.ok(!out.includes('socket error'));
  assert.ok(out.includes('the line went dead'));
});

test('the screen reads from SQLite, newest last, and Enter returns to the menu', () => {
  const db = getDb();
  appendLog('TEST', 'first thing the SysOp did', db);
  appendLog('TEST', 'second thing the SysOp did', db);
  const out = plain(callerLogScreen.render(SESSION));
  assert.ok(out.indexOf('first thing') < out.indexOf('second thing'));
  assert.ok(widest(out) <= 80);
  assert.equal(recentLog(1, db)[0]?.detail, 'second thing the SysOp did');

  let went = '';
  const ctx = { session: SESSION, io: { write: () => undefined, close: () => undefined }, go: (s: string) => { went = s; }, refresh: () => undefined } as unknown as ScreenCtx;
  callerLogScreen.onLine('', ctx);
  assert.equal(went, 'menu');
});

test('a broken log table renders the blank-book line, never an error', () => {
  const db = getDb();
  db.exec('ALTER TABLE sysop_log RENAME TO sysop_log_away');
  try {
    const out = plain(callerLogScreen.render(SESSION));
    assert.ok(out.includes(EMPTY_LOG));
    assert.ok(!/error|exception|sqlite/i.test(out));
  } finally {
    db.exec('ALTER TABLE sysop_log_away RENAME TO sysop_log');
  }
});

test('stripAnsi of the whole screen leaves printable text only', () => {
  const out = stripAnsi(callerLogScreen.render(SESSION));
  assert.ok(!out.includes('\x1b'));
});
