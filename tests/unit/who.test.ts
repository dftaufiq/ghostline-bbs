// /who rendering (party-line task 5; REQ-2.1): every on-line handle,
// one per line, alphabetical, with a count, and the SysOp always
// listed as listening in. Accurate immediately after join/leave.
import '../unit/env-first.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PartyLine } from '../../src/chat/partyLine.js';
import type { ChatPusher } from '../../src/chat/types.js';

const sink: ChatPusher = { push(): void {} };

function lineWith(...handles: string[]): PartyLine {
  const line = new PartyLine({ now: () => 0 });
  for (const h of handles) line.join(h, sink);
  return line;
}

test('/who lists sorted handles one per line with a count', () => {
  const line = lineWith('Vesper', 'mortis', 'Nyx', 'static');
  const rows = line.whoLines();
  assert.match(rows[0] ?? '', /On the line \(5, counting me\)/);
  // Alphabetical, case-insensitive.
  assert.deepEqual(
    rows.slice(1, 5),
    ['  mortis', '  Nyx', '  static', '  Vesper'],
  );
});

test('/who always carries the SysOp row', () => {
  const line = lineWith('Mortis');
  const rows = line.whoLines();
  assert.match(rows.at(-1) ?? '', /The SysOp/);
  assert.match(rows.at(-1) ?? '', /listening in/);
});

test('the SysOp is listed even when no caller is on the line', () => {
  const line = new PartyLine({ now: () => 0 });
  const rows = line.whoLines();
  assert.match(rows[0] ?? '', /On the line \(1, counting me\)/);
  assert.equal(rows.length, 2);
  assert.match(rows[1] ?? '', /The SysOp/);
});

test('/who is accurate immediately after a join (REQ-2.1)', () => {
  const line = lineWith('Mortis');
  const before = line.whoLines().filter((l) => l.trim().startsWith('Nyx')).length;
  assert.equal(before, 0);
  line.join('Nyx', sink);
  const rows = line.whoLines();
  assert.match(rows[0] ?? '', /On the line \(3, counting me\)/);
  assert.ok(rows.some((l) => l === '  Nyx'));
  assert.ok(rows.some((l) => l === '  Mortis'));
});

test('/who is accurate immediately after a leave (REQ-2.1)', () => {
  const line = lineWith('Mortis', 'Nyx', 'Vesper');
  line.leaveHandle('nyx', 'stepped off');
  const rows = line.whoLines();
  assert.match(rows[0] ?? '', /On the line \(3, counting me\)/);
  assert.ok(!rows.some((l) => l.includes('Nyx')), 'Nyx must be gone at once');
});

test('/who is accurate immediately after a drop (abrupt disconnect)', () => {
  const line = new PartyLine({ now: () => 0 });
  const pusher: ChatPusher = { push(): void {} };
  line.join('Mortis', pusher);
  line.join('Nyx', { push(): void {} });
  line.drop(pusher, 'lost carrier');
  const rows = line.whoLines();
  assert.match(rows[0] ?? '', /On the line \(2, counting me\)/);
  assert.ok(!rows.some((l) => l.trim() === 'Mortis'));
  assert.ok(rows.some((l) => l === '  Nyx'));
});

test('duplicate joins by one handle are not double-listed', () => {
  const line = lineWith('Mortis');
  line.join('Mortis', { push(): void {} }); // reseated, not duplicated
  const rows = line.whoLines();
  assert.match(rows[0] ?? '', /On the line \(2, counting me\)/);
});
