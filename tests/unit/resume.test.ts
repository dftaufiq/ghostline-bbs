// Resume flow at the connection level (terminal-session task 11, REQ-4.1):
// reconnect + re-auth closes the old line, re-renders the screen the
// caller left, and keeps module context. Fake sockets, no network.
import './env-first.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../src/data/db.js';
import { Connection, type WireSocket } from '../../src/session/connection.js';
import { SessionRegistry } from '../../src/session/registry.js';
import { getDb } from '../../src/data/db.js';
import type { Session } from '../../src/types.js';

// One in-memory store shared by the flow under test.
openDatabase(':memory:');

/** Collects everything the server would push down the wire. */
class FakeWire implements WireSocket {
  sent: string[] = [];
  closed = false;
  send(data: string): void {
    this.sent.push(data);
  }
  close(): void {
    this.closed = true;
  }
  /** All decoded output frames, concatenated. */
  text(): string {
    return this.sent
      .map((d) => {
        try {
          return (JSON.parse(d) as { text?: string }).text ?? '';
        } catch {
          return '';
        }
      })
      .join('');
  }
  sendLine(text: string, conn: Connection): void {
    conn.onMessage(JSON.stringify({ mode: 'line', text }));
  }
  sendKey(key: string, conn: Connection): void {
    conn.onMessage(JSON.stringify({ mode: 'key', key }));
  }
  sendAuth(handle: string, password: string, conn: Connection): void {
    conn.onMessage(JSON.stringify({ mode: 'auth', handle, password }));
  }
}

function boot(): { conn: Connection; wire: FakeWire; registry: SessionRegistry } {
  const registry = new SessionRegistry({ graceMs: 60_000, sweepMs: 1e9 });
  const wire = new FakeWire();
  const conn = new Connection(wire, registry);
  conn.start();
  return { conn, wire, registry };
}

function register(c: { conn: Connection; wire: FakeWire }, handle: string, pass: string): void {
  c.wire.sendLine('NEW', c.conn);
  c.wire.sendLine(handle, c.conn);
  c.wire.sendLine(pass, c.conn);
  c.wire.sendLine(pass, c.conn);
}

test('disconnect then reconnect resumes the screen and module context', () => {
  const reg = new SessionRegistry({ graceMs: 60_000, sweepMs: 1e9 });
  const wire1 = new FakeWire();
  const conn1 = new Connection(wire1, reg);
  conn1.start();
  register({ conn: conn1, wire: wire1 }, 'echo_9', 'modem1');
  assert.ok(wire1.text().includes('Registration is complete'), 'greeting after signup');

  // Walk to the board list, open a board: module context now non-trivial.
  wire1.sendKey('M', conn1);
  assert.ok(wire1.text().includes('General'), 'board list reached');
  wire1.sendLine('1', conn1);
  assert.ok(wire1.text().includes('Welcome to General'), 'inside General');

  // The wire drops.
  conn1.onSocketClosed();

  // The caller comes back on a new line and re-authenticates.
  const wire2 = new FakeWire();
  const conn2 = new Connection(wire2, reg);
  conn2.start();
  wire2.sendAuth('ECHO_9', 'modem1', conn2);
  const out = wire2.text();
  assert.ok(out.includes('right where you left off'), 'resume greeting');
  assert.ok(out.includes('General'), 'resumed on the board screen');
  assert.ok(!out.includes('Registration is complete'), 'no duplicate login screen');

  // The login screen was shown once, before the auth frame — never again
  // after the resume (REQ-5.1: no duplicate login on a resumed session).
  const lastPrompt = out.lastIndexOf('Handle (or NEW');
  const resumeAt = out.indexOf('right where you left off');
  assert.ok(lastPrompt < resumeAt, 'no credentials prompt after the resume');

  // Same session: screen and board context survived.
  const active = reg.activeFor('echo_9');
  assert.ok(active !== null);
  assert.equal(active.screen, 'board-index');
  assert.ok(active.moduleContext.boardId !== null);

  // The old line is dead to the world.
  assert.ok(!out.slice(resumeAt).includes('Password:'), 'no re-auth loop after resume');
  reg.stop();
});

test('wrong credentials on reconnect get the in-world mismatch, no resume', () => {
  const reg = new SessionRegistry({ graceMs: 60_000, sweepMs: 1e9 });
  const wire1 = new FakeWire();
  const conn1 = new Connection(wire1, reg);
  conn1.start();
  register({ conn: conn1, wire: wire1 }, 'ghost_drop', 'pass123');
  conn1.onSocketClosed();

  const wire2 = new FakeWire();
  const conn2 = new Connection(wire2, reg);
  conn2.start();
  wire2.sendAuth('ghost_drop', 'wrong', conn2);
  const out = wire2.text();
  assert.ok(out.includes('does not match the handle'), 'in-world mismatch');
  assert.ok(out.includes('Handle (or NEW'), 're-prompted for credentials');
  assert.equal(reg.activeFor('ghost_drop'), null, 'no live session on a bad re-auth');
  reg.stop();
});

test('a second live connection taking the handle closes the first', () => {
  const reg = new SessionRegistry({ graceMs: 60_000, sweepMs: 1e9 });
  const wire1 = new FakeWire();
  const conn1 = new Connection(wire1, reg);
  conn1.start();
  register({ conn: conn1, wire: wire1 }, 'twin_line', 'pass123');

  // The same handle logs in from a second line (not NEW: it exists now).
  const wire2 = new FakeWire();
  const conn2 = new Connection(wire2, reg);
  conn2.start();
  wire2.sendLine('twin_line', conn2);
  wire2.sendLine('pass123', conn2);

  // First socket was told to stand down by the takeover.
  assert.ok(wire1.closed, 'old socket closed');
  const session: Session | null = reg.activeFor('twin_line');
  assert.ok(session !== null);
  assert.ok(wire2.text().includes('right where you left off'), 'takeover reads as a resume');
  reg.stop();
});

test('register + login use the shared in-memory db (sanity)', () => {
  const c = boot();
  register(c, 'sanity_1', 'pw');
  assert.ok(c.wire.text().length > 0);
  assert.ok(getDb() !== null);
  c.registry.stop();
});
