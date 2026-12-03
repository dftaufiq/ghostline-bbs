// Grace window, resume, and sweep (terminal-session tasks 10/11, REQ-4.1).
// Driven with fake sockets and an injected clock; no real timers.
import './env-first.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../src/data/db.js';
import { createUser } from '../../src/data/users.js';
import { SessionRegistry, graceFromEnv } from '../../src/session/registry.js';
import { on } from '../../src/events.js';
import type { SessionSocket } from '../../src/session/registry.js';
import type { UserRow } from '../../src/types.js';

// The registry logs to the SysOp log; keep it in memory.
openDatabase(':memory:');

function fakeSocket() {
  const s: { sent: string[]; terminated: string | null } = {
    sent: [],
    terminated: null,
  };
  const sock: SessionSocket = {
    write: (t) => {
      s.sent.push(t);
    },
    terminate: (r) => {
      s.terminated = r;
    },
  };
  return { sock, state: s };
}

function makeUser(id: number, handle: string): UserRow {
  return {
    id,
    handle,
    pass_hash: 'x$x',
    created_utc: 0,
    title: null,
    is_sysop: 0,
  };
}

test('graceFromEnv clamps to the 5s floor and 600s ceiling', () => {
  const old = process.env.GRACE_MS;
  try {
    process.env.GRACE_MS = '100';
    assert.equal(graceFromEnv(), 5_000);
    process.env.GRACE_MS = '99999999';
    assert.equal(graceFromEnv(), 600_000);
    delete process.env.GRACE_MS;
    assert.equal(graceFromEnv(), 60_000);
  } finally {
    if (old !== undefined) process.env.GRACE_MS = old;
    else delete process.env.GRACE_MS;
  }
});

test('a disconnected session survives the grace window and can be resumed', () => {
  let t = 1_000_000;
  const reg = new SessionRegistry({ graceMs: 60_000, now: () => t, sweepMs: 1e9 });
  const a = fakeSocket();
  const { session } = reg.attach(a.sock, makeUser(1, 'NightOwl'));
  assert.equal(session.handle, 'NightOwl');

  // Wire drops: grace window starts.
  reg.detach(a.sock);
  assert.ok(reg.pendingFor('nightowl') !== null);

  // Reconnect inside the window: same session object, still pending.
  const b = fakeSocket();
  const r2 = reg.attach(b.sock, makeUser(1, 'NightOwl'));
  assert.equal(r2.mode, 'resumed');
  assert.equal(r2.session, session);
  assert.equal(reg.activeFor('NIGHTOWL'), session);
  reg.stop();
});

test('after the grace window the session expires with USER_LEFT', () => {
  let t = 5_000_000;
  const seen: string[] = [];
  on('USER_LEFT', (p) => seen.push(p.handle));
  const reg = new SessionRegistry({ graceMs: 10_000, now: () => t, sweepMs: 1e9 });
  const a = fakeSocket();
  reg.attach(a.sock, makeUser(2, 'ModemGhost'));
  reg.detach(a.sock);

  t += 9_999;
  reg.sweep();
  assert.ok(reg.pendingFor('modemghost') !== null, 'still inside the window');

  t += 2;
  reg.sweep();
  assert.equal(reg.pendingFor('modemghost'), null);
  assert.deepEqual(seen, ['ModemGhost']);
  assert.equal(reg.size, 0);
  reg.stop();
});

test('re-attaching a live handle closes the older socket (takeover)', () => {
  const reg = new SessionRegistry({ graceMs: 60_000, sweepMs: 1e9 });
  const a = fakeSocket();
  const b = fakeSocket();
  reg.attach(a.sock, makeUser(3, 'LineHog'));
  const r = reg.attach(b.sock, makeUser(3, 'linehog'));
  assert.equal(r.mode, 'resumed');
  assert.ok(a.state.terminated !== null, 'old socket is force-closed');
  assert.equal(a.state.terminated, 'A newer call has claimed this handle. This line goes quiet.');
  reg.stop();
});

test('lifecycle hook fires on expiry and survives a throwing hook', () => {
  let t = 9_000_000;
  const ended: string[] = [];
  const reg = new SessionRegistry({
    graceMs: 5_000,
    now: () => t,
    sweepMs: 1e9,
    lifecycle: {
      onSessionEnd(s) {
        ended.push(s.handle);
        if (s.handle === 'Thrower') throw new Error('hook blew up');
      },
    },
  });
  const a = fakeSocket();
  reg.attach(a.sock, makeUser(4, 'Thrower'));
  reg.detach(a.sock);
  t += 10_000;
  assert.doesNotThrow(() => reg.sweep());
  assert.deepEqual(ended, ['Thrower']);
  reg.stop();
});

test('registry works against a real user row (db round-trip)', () => {
  const db = openDatabase(':memory:');
  const user = createUser(db, 'clockwork', 'pass');
  assert.ok(user !== null);
  const reg = new SessionRegistry({ graceMs: 60_000, sweepMs: 1e9 });
  const s = fakeSocket();
  const { session } = reg.attach(s.sock, user);
  assert.equal(session.userId, user.id);
  assert.equal(session.moduleContext.partyLine, false);
  assert.equal(session.moduleContext.doorRunId, null);
  reg.stop();
});

test('deliver writes to a live caller, and reports false for absent or dead wires', () => {
  const reg = new SessionRegistry({ graceMs: 5_000 });
  try {
    const { sock, state } = fakeSocket();
    reg.attach(sock, makeUser(91, 'Courier'));
    assert.equal(reg.deliver('courier', 'A word for you.'), true);
    assert.deepEqual(state.sent, ['\nA word for you.\n\n']);

    assert.equal(reg.deliver('nobody', 'hello'), false);

    reg.detach(sock);
    assert.equal(reg.deliver('Courier', 'too late'), false, 'in the grace window: not on the wire');

    const dead: SessionSocket = {
      write: () => {
        throw new Error('wire gone');
      },
      terminate: () => undefined,
    };
    reg.attach(dead, makeUser(92, 'Ghosted'));
    assert.equal(reg.deliver('Ghosted', 'hello?'), false);
  } finally {
    reg.stop();
  }
});
