// Door-game live end-to-end (door-game task 13; REQ-1.1, 4.1, 5.1, resume):
// real server process, real WebSocket, real SQLite file, real restart.
// D → scripted winning run → escape → score, SCORES → a worse run leaves
// the best intact → restart, the leaderboard persists → a mid-run drop
// resumes inside the grace window.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Term } from './client.js';

const REPO_ROOT = process.cwd();
const HANDLE = 'crypt_caller';
const PASSWORD = 'gravegoods';
// Seed 1993: escapes in 11 turns for 495 points.
const WIN = ['s', 'take modem', 's', 'e', 'take card', 'n', 'e', 'take handset', 's', 'take coil', 'e'];

interface LiveServer {
  child: ChildProcess;
  port: number;
}

function bootServer(dbPath: string): Promise<LiveServer> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['dist/src/server.js'], {
      cwd: REPO_ROOT,
      env: { ...process.env, PORT: '0', GHOSTLINE_DB: dbPath, GRACE_MS: '10000' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let boot = '';
    const timer = setTimeout(() => {
      reject(new Error(`server never reported a port; stdout: ${boot}`));
      child.kill('SIGKILL');
    }, 15_000);
    child.stdout!.setEncoding('utf8');
    child.stdout!.on('data', (chunk: string) => {
      boot += chunk;
      const match = /listening on http:\/\/localhost:(\d+)/.exec(boot);
      if (match !== null) {
        clearTimeout(timer);
        resolve({ child, port: Number(match[1]) });
      }
    });
    child.stderr!.setEncoding('utf8');
    child.stderr!.on('data', (chunk: string) => {
      boot += `[stderr] ${chunk}`;
    });
    child.once('error', (err: Error) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

function stopServer(live: LiveServer): Promise<void> {
  return new Promise((resolve) => {
    live.child.once('exit', () => resolve());
    live.child.kill('SIGTERM');
    setTimeout(() => {
      live.child.kill('SIGKILL');
      setTimeout(() => resolve(), 500);
    }, 3_000).unref?.();
  });
}

async function register(port: number): Promise<Term> {
  const term = await Term.connect(port);
  await term.waitFor(/Handle \(or NEW/);
  term.line('NEW');
  await term.waitFor(/Desired handle/);
  term.line(HANDLE);
  await term.waitFor(/travels these wires quietly/);
  term.line(PASSWORD);
  await term.waitFor(/chalk matches/);
  term.line(PASSWORD);
  await term.waitFor(/Your choice, caller/);
  return term;
}

async function login(port: number): Promise<Term> {
  const term = await Term.connect(port);
  await term.waitFor(/Handle \(or NEW/);
  term.line(HANDLE);
  await term.waitFor(/Password:/);
  term.line(PASSWORD);
  await term.waitFor(/Your choice, caller/);
  return term;
}

/** Wait for output that arrives after `mark` (an earlier text length) and matches `re`. */
async function waitAfter(term: Term, mark: number, re: RegExp, label: string): Promise<void> {
  const started = Date.now();
  while (!re.test(term.text.slice(mark))) {
    if (Date.now() - started > 8_000) {
      throw new Error(`timed out waiting for ${label}; tail: ${term.text.slice(-400)}`);
    }
    await new Promise((r) => setTimeout(r, 25));
  }
}

/** Play the winning script, waiting on each reply so ordering is certain. */
async function playWin(term: Term): Promise<void> {
  for (const cmd of WIN) {
    const mark = term.text.length;
    term.line(cmd);
    await waitAfter(term, mark, /(crypt>|Your choice, caller)/, `reply to ${cmd}`);
  }
}

test('door game: win, best survives a worse run, restart persists, drop resumes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ghostline-door-'));
  const dbPath = join(dir, 'ghostline.db');
  try {
    let live = await bootServer(dbPath);
    {
      const term = await register(live.port);
      term.key('D');
      await term.waitFor(/START to descend/);
      term.line('start');
      await term.waitFor(/Exits:/);
      await playWin(term);
      await term.waitFor(/Final score: 495/);
      await term.waitFor(/first recorded escape/);
      await term.waitFor(/crypt_caller\s+495/);
      await term.waitFor(/Your choice, caller/);

      // The menu SCORES command shows the ledger.
      const mark = term.text.length;
      term.line('SCORES');
      await waitAfter(term, mark, /crypt_caller\s+495/, 'SCORES from the menu');

      // A worse run: win again after an extra LOOK. Same artifacts, one more turn, lower bonus.
      term.key('D');
      await term.waitFor(/START to descend/);
      term.line('start');
      await term.waitFor(/Exits:/);
      {
        const m = term.text.length;
        term.line('look');
        await waitAfter(term, m, /crypt>/, 'LOOK');
      }
      await playWin(term);
      await term.waitFor(/best stands at 495/);
      await term.close();
    }
    await stopServer(live);

    live = await bootServer(dbPath);
    {
      const term = await login(live.port);
      term.line('SCORES');
      await term.waitFor(/crypt_caller\s+495/);
      assert.ok(/crypt_caller\s+490/.test(term.text), 'second run (490) also on the ledger');

      // Mid-run disconnect resumes inside the grace window.
      term.key('D');
      await term.waitFor(/START to descend/);
      term.line('start');
      await term.waitFor(/Exits:/);
      {
        const m = term.text.length;
        term.line('s');
        await waitAfter(term, m, /Exits:[\s\S]*crypt>/, 'first step');
      }
      await term.close();

      const term2 = await Term.connect(live.port);
      await term2.waitFor(/Handle \(or NEW/);
      term2.auth(HANDLE, PASSWORD);
      await term2.waitFor(/right where you left off/);
      await term2.waitFor(/Exits:/);
      await term2.waitFor(/crypt>/);
      term2.line('q');
      await term2.waitFor(/Your choice, caller/);
      await term2.close();
    }
    await stopServer(live);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
