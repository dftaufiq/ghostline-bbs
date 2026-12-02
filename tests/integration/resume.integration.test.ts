// Live end-to-end: real server, real WebSocket, real (in-memory) storage.
// The judge path in miniature (terminal-session task 13; REQ-1.2, 2.1,
// 3.1, 4.1, 5.1): connect → register → hotkey → unknown command →
// disconnect → reconnect → resumed screen, and the SysOp log shows it all.
import '../unit/env-first.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Term } from './client.js';
import { startServer, type RunningServer } from '../../src/server.js';
import { getDb } from '../../src/data/db.js';
import { recentLog } from '../../src/data/sysopLog.js';


test('the full caller cycle: register, boards, drop, resume, expiry, fresh login', async () => {
  // Keep the grace window short so the test can watch a session expire.
  process.env.GRACE_MS = '5000';
  const server: RunningServer = await startServer({ port: 0 });
  try {
    // Connect: ANSI login screen (REQ-1.1/1.2).
    const term = await Term.connect(server.port);
    await term.waitFor(/Handle \(or NEW/);

    // Register (REQ-2.1).
    term.line('NEW');
    await term.waitFor(/Desired handle/);
    term.line('judge_1');
    await term.waitFor(/travels these wires quietly/);
    term.line('carrier');
    await term.waitFor(/chalk matches/);
    term.line('carrier');
    await term.waitFor(/Registration is complete/);
    await term.waitFor(/Your choice, caller/);

    // Hotkey, no Enter (REQ-3.1): M lands on the board list.
    term.key('M');
    await term.waitFor(/General/);
    await term.waitFor(/Tech Graveyard/);

    // Unknown line command: in-world error, same screen (REQ-3.1).
    term.line('ZZZ');
    await term.waitFor(/I don't know that one/);

    // The tab dies. The session keeps for the grace window (REQ-4.1).
    await term.close();

    // A new tab reconnects and re-authenticates (REQ-5.1).
    const term2 = await Term.connect(server.port);
    await term2.waitFor(/Handle \(or NEW/);
    term2.auth('JUDGE_1', 'carrier');
    await term2.waitFor(/right where you left off/);

    // The caller lands on the screen they left: the board list (REQ-4.1).
    await term2.waitFor(/General/);
    await term2.waitFor(/Enter a board number/);
    assert.ok(!term2.text.includes('Registration is complete'), 'no duplicate greeting');

    // The SysOp log saw everything (REQ-6.1).
    const kindsSoFar = recentLog(50, getDb()).map((l) => l.kind);
    for (const expected of ['CONNECT', 'REGISTER', 'RESUME']) {
      assert.ok(kindsSoFar.includes(expected), `sysop log missing ${expected}`);
    }
    await term2.close();

    // The caller stays away: the grace window lapses, the line cools
    // (REQ-4.1), and a later visit is a fresh login, not a resume.
    await new Promise((r) => setTimeout(r, 7_000));
    const term3 = await Term.connect(server.port);
    await term3.waitFor(/Handle \(or NEW/);
    term3.line('judge_1');
    await term3.waitFor(/Password:/);
    term3.line('carrier');
    await term3.waitFor(/Welcome back/);
    await term3.waitFor(/Your choice, caller/);
    assert.ok(!term3.text.includes('right where you left off'), 'fresh login, not a resume');
    await term3.close();

    const kinds = recentLog(50, getDb()).map((l) => l.kind);
    for (const expected of ['CONNECT', 'REGISTER', 'RESUME', 'LOGOFF', 'LOGIN']) {
      assert.ok(kinds.includes(expected), `sysop log missing ${expected}`);
    }
  } finally {
    await server.stop();
    delete process.env.GRACE_MS;
  }
});
