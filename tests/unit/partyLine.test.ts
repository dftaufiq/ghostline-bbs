// PartyLine core (party-line task 1; REQ-1.1, 2.1, 5.1): joins and
// leaves announce to everyone; broadcast fans out; one failing
// subscriber never costs the others their message.
import '../unit/env-first.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PartyLine } from '../../src/chat/partyLine.js';
import { pickAnnouncement } from '../../src/chat/announcements.js';
import { emit, on } from '../../src/events.js';
import type { ChatPusher } from '../../src/chat/types.js';

const M = 0; // minute epoch for the injected clock

function joinNotice(handle: string): string {
  return pickAnnouncement('join', handle, M);
}
function leaveNotice(handle: string): string {
  return pickAnnouncement('leave', handle, M);
}
function quietNotice(handle: string): string {
  return pickAnnouncement('quiet', handle, M);
}

interface MockCaller {
  handle: string;
  lines: string[];
  pusher: ChatPusher;
  broken: boolean;
}

function caller(handle: string): MockCaller {
  const c: MockCaller = { handle, lines: [], broken: false, pusher: null as unknown as ChatPusher };
  c.pusher = {
    push(text: string): void {
      if (c.broken) throw new Error('wire is dead');
      c.lines.push(text);
    },
  };
  return c;
}

function join(line: PartyLine, c: MockCaller): void {
  line.join(c.handle, c.pusher);
}

test('join announces to every subscriber including the newcomer', () => {
  const line = new PartyLine({ now: () => 0 });
  const a = caller('Mortis');
  const b = caller('Vesper');
  join(line, a);
  join(line, b);
  assert.ok((a.lines.at(-1) ?? '').includes(joinNotice('Vesper')));
  assert.ok((b.lines.at(-1) ?? '').includes(joinNotice('Vesper')));
  assert.equal(line.presence().join(','), 'Mortis,Vesper');
});

test('a caller alone on the line is told so, once, by the SysOp', () => {
  const line = new PartyLine({ now: () => 0 });
  const a = caller('Mortis');
  join(line, a);
  const sysopLines = a.lines.filter((l) => l.includes('The SysOp'));
  assert.equal(sysopLines.length, 2, 'join notice + quiet notice');
  assert.ok(sysopLines[1]?.includes(quietNotice('Mortis')));
  const b = caller('Vesper');
  join(line, b);
  const sysopB = b.lines.filter((l) => l.includes('The SysOp'));
  assert.equal(sysopB.length, 1, 'no quiet notice when the line is busy');
});

test('leave announces to the remaining callers', () => {
  const line = new PartyLine({ now: () => 0 });
  const a = caller('Mortis');
  const b = caller('Vesper');
  join(line, a);
  join(line, b);
  a.lines.length = 0;
  b.lines.length = 0;
  assert.ok(line.leaveHandle('Vesper', 'stepped off'));
  assert.ok((a.lines.at(-1) ?? '').includes(leaveNotice('Vesper')));
  assert.equal(b.lines.length, 0, 'the leaver hears nothing more');
  assert.deepEqual(line.presence(), ['Mortis']);
});

test('broadcast reaches every subscriber as the same line', () => {
  const line = new PartyLine({ now: () => 0 });
  const a = caller('Mortis');
  const b = caller('Vesper');
  join(line, a);
  join(line, b);
  a.lines.length = 0;
  b.lines.length = 0;
  line.broadcast('Mortis', 'anyone alive out there');
  assert.deepEqual(a.lines, ['Mortis anyone alive out there']);
  assert.deepEqual(b.lines, ['Mortis anyone alive out there']);
});

test('a failing subscriber loses the message; the others still get it (REQ-1.1)', () => {
  const line = new PartyLine({ now: () => 0 });
  const a = caller('Mortis');
  const broken = caller('Static');
  const c = caller('Vesper');
  join(line, a);
  join(line, broken);
  join(line, c);
  a.lines.length = 0;
  c.lines.length = 0;
  broken.broken = true;
  line.broadcast('Mortis', 'can you hear me');
  assert.deepEqual(a.lines, ['Mortis can you hear me']);
  assert.deepEqual(c.lines, ['Mortis can you hear me']);
  // The channel survives; the dead wire is not even removed, just muted.
  line.broadcast('Vesper', 'still here');
  assert.equal(c.lines.length, 2);
  assert.equal(line.size, 3);
});

test('a failing subscriber cannot kill a SysOp announcement either', () => {
  const line = new PartyLine({ now: () => 0 });
  const a = caller('Mortis');
  const broken = caller('Static');
  join(line, a);
  join(line, broken);
  broken.broken = true;
  a.lines.length = 0;
  const d = caller('Nyx');
  join(line, d);
  assert.ok((a.lines.at(-1) ?? '').includes(joinNotice('Nyx')));
});

test('drop only unseats the matching pusher (takeover guard)', () => {
  const line = new PartyLine({ now: () => 0 });
  const a = caller('Mortis');
  join(line, a);
  const oldPusher = a.pusher;
  const newPusher: ChatPusher = {
    push: (t) => a.lines.push(`[new] ${t}`),
  };
  // Reconnect reseats the handle on a new pusher.
  assert.equal(line.join('Mortis', newPusher), 'reseated');
  a.lines.length = 0;
  // The old socket's cleanup fires later; it must not unseat the new wire.
  assert.equal(line.drop(oldPusher, 'lost carrier'), false);
  assert.equal(line.size, 1);
  assert.equal(line.leaveHandle('Mortis', 'stepped off'), true);
  assert.equal(line.size, 0);
});

test('drop unseats a genuinely disconnected caller and announces', () => {
  const line = new PartyLine({ now: () => 0 });
  const a = caller('Mortis');
  const b = caller('Vesper');
  join(line, a);
  join(line, b);
  a.lines.length = 0;
  assert.equal(line.drop(b.pusher, 'lost carrier'), true);
  assert.ok((a.lines.at(-1) ?? '').includes(leaveNotice('Vesper')));
  assert.deepEqual(line.presence(), ['Mortis']);
});

test('join and leave raise the CHAT events', () => {
  const line = new PartyLine({ now: () => 0 });
  const seen: string[] = [];
  on('CHAT_JOINED', (p) => seen.push(`+${p.handle}`));
  on('CHAT_LEFT', (p) => seen.push(`-${p.handle}:${p.reason}`));
  const a = caller('Mortis');
  join(line, a);
  line.leaveHandle('Mortis', 'stepped off');
  assert.deepEqual(seen, ['+Mortis', '-Mortis:stepped off']);
  // Emit is fire-and-forget; ensure the bus still works after.
  emit('CHAT_JOINED', { handle: 'ghost' });
  assert.equal(seen.length, 3);
});
