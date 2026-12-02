// Live end-to-end: real server, real WebSocket, real (in-memory) storage.
// The judge path in miniature (terminal-session task 13; REQ-1.2, 2.1,
// 3.1, 4.1, 5.1): connect → register → hotkey → unknown command →
// disconnect → reconnect → resumed screen, and the SysOp log shows it all.
import '../unit/env-first.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { startServer, type RunningServer } from '../../src/server.js';
import { getDb } from '../../src/data/db.js';
import { recentLog } from '../../src/data/sysopLog.js';

/** One browser-ish terminal over a real WebSocket. */
class Term {
  readonly ws: WebSocket;
  private out = '';

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.on('message', (data: WebSocket.RawData) => {
      try {
        const frame = JSON.parse(data.toString()) as { mode: string; text?: string };
        if (frame.mode === 'out' && typeof frame.text === 'string') this.out += frame.text;
      } catch {
        // Never a crash on the client side either.
      }
    });
  }

  static connect(port: number): Promise<Term> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://localhost:${port}/term`);
      ws.once('open', () => resolve(new Term(ws)));
      ws.once('error', reject);
    });
  }

  get text(): string {
    return this.out;
  }

  line(text: string): void {
    this.ws.send(JSON.stringify({ mode: 'line', text }));
  }

  key(k: string): void {
    this.ws.send(JSON.stringify({ mode: 'key', key: k }));
  }

  auth(handle: string, password: string): void {
    this.ws.send(JSON.stringify({ mode: 'auth', handle, password }));
  }

  /** Resolve when the terminal has rendered something matching /re/. */
  waitFor(re: RegExp, timeoutMs = 8_000, label = String(re)): Promise<void> {
    const started = Date.now();
    return new Promise((resolve, reject) => {
      const tick = () => {
        if (re.test(this.out)) {
          resolve();
          return;
        }
        if (Date.now() - started > timeoutMs) {
          reject(
            new Error(
              `timed out waiting for ${label}; last 400 chars: ${this.out.slice(-400)}`,
            ),
          );
          return;
        }
        setTimeout(tick, 25);
      };
      tick();
    });
  }

  close(): Promise<void> {
    return new Promise((resolve) => {
      this.ws.once('close', () => resolve());
      this.ws.close(1000, 'Tab closed');
    });
  }
}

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
    await new Promise((r) => setTimeout(r, 6_500));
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
