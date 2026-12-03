// Leave paths (party-line task 10; REQ-1.1, REQ-5.1): Q, BYE, lost
// carrier, grace expiry, and socket error all end in one `leave`,
// which removes presence and announces to whoever remains.
import './env-first.js';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { Connection, type WireSocket } from '../../src/session/connection.js';
import { SessionRegistry } from '../../src/session/registry.js';
import { getPartyLine, resetPartyLine } from '../../src/chat/partyLine.js';
import { join, leave } from '../../src/chat/membership.js';
import { partyLineLifecycle } from '../../src/chat/lifecycle.js';
import { on } from '../../src/events.js';
import type { ChatPusher } from '../../src/chat/types.js';
import type { Session } from '../../src/types.js';

class FakeSocket implements WireSocket {
  text = '';
  closedWith: number | null = null;
  send(data: string): void {
    const f = JSON.parse(data) as { mode: string; text?: string };
    if (f.mode === 'out' && typeof f.text === 'string') this.text += f.text;
  }
  close(code?: number): void {
    this.closedWith = code ?? 1000;
  }
}

const reasons: string[] = [];
on('CHAT_LEFT', (p) => reasons.push(`${p.handle}:${p.reason}`));

let clock = 1_000_000;
let registry: SessionRegistry;

beforeEach(() => {
  resetPartyLine();
  reasons.length = 0;
  clock = 1_000_000;
  registry?.stop();
  registry = new SessionRegistry({
    graceMs: 5_000,
    now: () => clock,
    lifecycle: partyLineLifecycle,
  });
});

/** Register a caller through the real auth flow and land on the menu. */
function dialIn(handle: string): { conn: Connection; sock: FakeSocket } {
  const sock = new FakeSocket();
  const conn = new Connection(sock, registry);
  conn.start();
  for (const line of ['NEW', handle, 'carrier', 'carrier']) {
    conn.onMessage(JSON.stringify({ mode: 'line', text: line }));
  }
  return { conn, sock };
}

function say(c: { conn: Connection }, text: string): void {
  c.conn.onMessage(JSON.stringify({ mode: 'line', text }));
}

function enterChat(c: { conn: Connection }): void {
  c.conn.onMessage(JSON.stringify({ mode: 'key', key: 'C' }));
}

function pair(a: string, b: string) {
  const ca = dialIn(a);
  const cb = dialIn(b);
  enterChat(ca);
  enterChat(cb);
  assert.deepEqual(getPartyLine().presence(), [a, b].sort());
  return { ca, cb };
}

test('Q: leaves, announces to the one remaining', () => {
  const { ca, cb } = pair('lp_q_a', 'lp_q_b');
  const mark = cb.sock.text.length;
  say(ca, 'q');
  assert.deepEqual(getPartyLine().presence(), ['lp_q_b']);
  assert.match(cb.sock.text.slice(mark), /lp_q_a/);
  assert.deepEqual(reasons, ['lp_q_a:quit']);
});

test('BYE: leaves the line, then the wire closes', () => {
  const { ca, cb } = pair('lp_bye_a', 'lp_bye_b');
  const mark = cb.sock.text.length;
  say(ca, 'bye');
  assert.deepEqual(getPartyLine().presence(), ['lp_bye_b']);
  assert.match(cb.sock.text.slice(mark), /lp_bye_a/);
  assert.equal(ca.sock.closedWith, 1000);
  assert.deepEqual(reasons, ['lp_bye_a:bye']);
});

test('disconnect: lost carrier removes presence and announces', () => {
  const { ca, cb } = pair('lp_dc_a', 'lp_dc_b');
  const mark = cb.sock.text.length;
  ca.conn.onSocketClosed();
  assert.deepEqual(getPartyLine().presence(), ['lp_dc_b']);
  assert.match(cb.sock.text.slice(mark), /lp_dc_a/);
  assert.deepEqual(reasons, ['lp_dc_a:lost carrier']);
});

test('socket error: cleaned once, then the close that follows adds nothing', () => {
  const { ca, cb } = pair('lp_err_a', 'lp_err_b');
  const mark = cb.sock.text.length;
  ca.conn.onSocketError();
  ca.conn.onSocketClosed();
  assert.deepEqual(getPartyLine().presence(), ['lp_err_b']);
  assert.deepEqual(reasons, ['lp_err_a:socket error']);
  const announced = cb.sock.text.slice(mark).split('lp_err_a').length - 1;
  assert.equal(announced, 1);
});

test('grace expiry: a session still on the line when its window lapses leaves', () => {
  const { ca, cb } = pair('lp_gr_a', 'lp_gr_b');
  const session = registry.activeFor('lp_gr_a') as Session;
  assert.ok(session.moduleContext.partyLine);
  // The wire went quiet without the connection noticing: only the
  // registry knows, so only the lifecycle hook can clean the line.
  registry.detach(ca.conn);
  const mark = cb.sock.text.length;
  clock += 6_000;
  registry.sweep();
  assert.deepEqual(getPartyLine().presence().includes('lp_gr_a'), false);
  assert.deepEqual(reasons, ['lp_gr_a:grace expired']);
  assert.match(cb.sock.text.slice(mark), /lp_gr_a/);
});

test('leave is idempotent: a second exit is silent', () => {
  const line = getPartyLine();
  const lines: string[] = [];
  const keeper: ChatPusher = { push: (t) => lines.push(t) };
  const goer: ChatPusher = { push: () => {} };
  const s = { handle: 'Goer', moduleContext: { partyLine: false } } as unknown as Session;
  const k = { handle: 'Keeper', moduleContext: { partyLine: false } } as unknown as Session;
  join(k, keeper);
  join(s, goer);
  assert.equal(leave(s, 'quit'), true);
  const after = lines.length;
  assert.equal(leave(s, 'bye'), false);
  assert.equal(leave(s, 'lost carrier', { pusher: goer }), false);
  assert.equal(lines.length, after);
  assert.equal(line.size, 1);
});

test('a stale wire cannot unseat a re-seated caller', () => {
  const lines: string[] = [];
  const oldWire: ChatPusher = { push: () => {} };
  const newWire: ChatPusher = { push: (t) => lines.push(t) };
  const s = { handle: 'Taken', moduleContext: { partyLine: false } } as unknown as Session;
  join(s, oldWire);
  assert.equal(join(s, newWire), 'reseated');
  assert.equal(leave(s, 'lost carrier', { pusher: oldWire }), false);
  assert.equal(s.moduleContext.partyLine, true);
  assert.deepEqual(getPartyLine().presence(), ['Taken']);
});

test('a dropped caller who resumes inside the grace window is back on the line', () => {
  const a = dialIn('lp_res_a');
  const b = dialIn('lp_res_b');
  enterChat(a);
  enterChat(b);
  a.conn.onSocketClosed();
  assert.deepEqual(getPartyLine().presence(), ['lp_res_b']);
  // New wire, same credentials: resumes on the chat screen and re-joins.
  const sock2 = new FakeSocket();
  const conn2 = new Connection(sock2, registry);
  conn2.start();
  conn2.onMessage(JSON.stringify({ mode: 'auth', handle: 'lp_res_a', password: 'carrier' }));
  assert.deepEqual(getPartyLine().presence(), ['lp_res_a', 'lp_res_b']);
  // The old socket's late close event must not unseat the new wire.
  a.conn.onSocketClosed();
  assert.deepEqual(getPartyLine().presence(), ['lp_res_a', 'lp_res_b']);
});
