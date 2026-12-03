// Live party line: two real ws clients (party-line task 12; REQ-1.1,
// 2.1, 3.1, 5.1). Join/join, chat both ways, leave announcement,
// /who, /me, and cleanup after an abrupt socket drop.
import '../unit/env-first.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Term } from './client.js';
import { startServer, type RunningServer } from '../../src/server.js';
import { getPartyLine, resetPartyLine } from '../../src/chat/partyLine.js';

async function register(port: number, handle: string): Promise<Term> {
  const t = await Term.connect(port);
  await t.waitFor(/Handle \(or NEW/);
  t.line('NEW');
  await t.waitFor(/Desired handle/);
  t.line(handle);
  await t.waitFor(/travels these wires quietly/);
  t.line('carrier');
  await t.waitFor(/chalk matches/);
  t.line('carrier');
  await t.waitFor(/Your choice, caller/);
  return t;
}

test('two callers share the party line end to end', async () => {
  resetPartyLine();
  const server: RunningServer = await startServer({ port: 0 });
  const terms: Term[] = [];
  try {
    const a = await register(server.port, 'pl_ada');
    const b = await register(server.port, 'pl_bob');
    terms.push(a, b);

    // Join/join: hotkey C, banner, announcement.
    a.key('C');
    await a.waitFor(/P A R T Y/);
    await a.waitFor(/pl_ada/);
    b.key('C');
    await b.waitFor(/P A R T Y/);
    // Ada sees Bob arrive.
    await a.waitFor(/pl_bob/);
    assert.deepEqual(getPartyLine().presence(), ['pl_ada', 'pl_bob']);

    // Chat both ways.
    a.line('anyone alive out there');
    await a.waitFor(/pl_ada anyone alive out there/);
    await b.waitFor(/pl_ada anyone alive out there/);
    b.line('only the dead, mostly');
    await a.waitFor(/pl_bob only the dead, mostly/);
    await b.waitFor(/pl_bob only the dead, mostly/);

    // /who: both handles plus the SysOp "listening in".
    a.line('/who');
    await a.waitFor(/On the line \(3, counting me\)/);
    await a.waitFor(/listening in/);

    // /me reaches everyone including the author.
    b.line('/me drifts through the wall');
    await a.waitFor(/\* pl_bob drifts through the wall/);
    await b.waitFor(/\* pl_bob drifts through the wall/);

    // Unknown slash: author only.
    a.line('/dance');
    await a.waitFor(/I don't know that one\. The line takes \/who, \/me, and \/page/);
    assert.ok(!b.text.includes('The line takes /who'), 'error never broadcast');

    // Q: Ada leaves, Bob sees the SysOp notice.
    const bMark = b.text.length;
    a.line('q');
    await a.waitFor(/Your choice, caller/);
    await waitUntil(() => b.text.slice(bMark).includes('pl_ada'));
    assert.deepEqual(getPartyLine().presence(), ['pl_bob']);

    // Abrupt drop: no goodbye, no close frame; Bob's presence is cleaned.
    a.key('C');
    await a.waitFor(/P A R T Y/);
    await waitUntil(() => getPartyLine().presence().length === 2);
    const aSeen = b.text.length;
    a.ws.terminate();
    await waitUntil(() => getPartyLine().presence().length === 1);
    await waitUntil(() => b.text.slice(aSeen).includes('pl_ada'));
    assert.deepEqual(getPartyLine().presence(), ['pl_bob']);

    // The channel survives: Bob can still talk and /who is accurate.
    b.line('still here');
    await b.waitFor(/pl_bob still here/);
    b.line('/who');
    await b.waitFor(/On the line \(2, counting me\)/);
  } finally {
    for (const t of terms) {
      try {
        t.ws.terminate();
      } catch {
        /* already gone */
      }
    }
    await server.stop();
    resetPartyLine();
  }
});

async function waitUntil(cond: () => boolean, timeoutMs = 8_000): Promise<void> {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeoutMs) throw new Error('timed out waiting for condition');
    await new Promise((r) => setTimeout(r, 25));
  }
}
