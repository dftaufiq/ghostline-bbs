// Persistence integration (message-boards task 12; REQ-2.1, 3.1, 4.1):
// a real server process, a real SQLite file on disk, a real restart.
// Register → read a seeded post → post → reply → SIGTERM the process →
// boot a fresh process on the same database → the board remembers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Term } from './client.js';

const REPO_ROOT = process.cwd();
const HANDLE = 'persist_caller';
const PASSWORD = 'gravegoods';
const SUBJECT = 'The graveyard shift report';
const BODY = 'The machines hum. Nothing else does.';
const REPLY = 'Filed and shelved, next to the hour.';

interface LiveServer {
  child: ChildProcess;
  port: number;
}

/** Boot the real server on an ephemeral port and a given database file. */
function bootServer(dbPath: string): Promise<LiveServer> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['dist/src/server.js'], {
      cwd: REPO_ROOT,
      env: { ...process.env, PORT: '0', GHOSTLINE_DB: dbPath },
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
    const done = () => resolve();
    live.child.once('exit', done);
    live.child.kill('SIGTERM');
    // The wire gets cut regardless after a bounded courtesy wait.
    setTimeout(() => {
      live.child.kill('SIGKILL');
      setTimeout(done, 500);
    }, 3_000).unref?.();
  });
}

test('boards survive a full process restart, data intact', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ghostline-persist-'));
  const dbPath = join(dir, 'ghostline.db');
  try {
    // ---------------------------------------------- first life of the board
    let live = await bootServer(dbPath);
    {
      const term = await Term.connect(live.port);
      await term.waitFor(/Handle \(or NEW/);

      // Register (fresh database: the handle is new).
      term.line('NEW');
      await term.waitFor(/Desired handle/);
      term.line(HANDLE);
      await term.waitFor(/travels these wires quietly/);
      term.line(PASSWORD);
      await term.waitFor(/chalk matches/);
      term.line(PASSWORD);
      await term.waitFor(/Registration is complete/);
      await term.waitFor(/Your choice, caller/);

      // Boards: hotkey M, enter General, read the seeded welcome post.
      term.key('M');
      await term.waitFor(/Enter a board number/);
      term.line('1');
      await term.waitFor(/Welcome to General\. Mind the dust/);
      term.line('1');
      await term.waitFor(/By The SysOp on 10\/31\/93/); // BBS date, seeded author
      await term.waitFor(/deceased, still on duty/);

      // Back to the board and post a message (REQ-3.1).
      term.line('Q');
      await term.waitFor(/POST  Q back/);
      term.line('POST');
      await term.waitFor(/A fresh sheet of chalk/);
      term.line(SUBJECT);
      await term.waitFor(/Subject taken/);
      term.line(BODY);
      await term.waitFor(/line taken \(1\/40\)/);
      term.line('.');
      await term.waitFor(/Send it\?/);
      term.line('Y');
      await term.waitFor(/The chalk took the writing/);

      // Our post is the newest: read it back, reply to it (REQ-3.1).
      term.line('1');
      await term.waitFor(new RegExp(SUBJECT.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
      term.line('R');
      await term.waitFor(/A reply takes shape/);
      term.line(REPLY);
      await term.waitFor(/line taken \(1\/40\)/);
      term.line('.');
      term.line('Y');
      await term.waitFor(/The thread grew a branch/);

      // The board index counts the reply on the post row (REQ-2.1).
      term.line('Q');
      await term.waitFor(/Page 1\/1/);
      await term.waitFor(/1r/);

      await term.close();
    }
    await stopServer(live);

    // ---------------------------------------------- second life of the board
    live = await bootServer(dbPath);
    {
      const term = await Term.connect(live.port);
      await term.waitFor(/Handle \(or NEW/);

      // Returning caller: login, no re-registration.
      term.line(HANDLE);
      await term.waitFor(/Password:/);
      term.line(PASSWORD);
      await term.waitFor(/Welcome back/);
      await term.waitFor(/Your choice, caller/);

      // Boards → General: yesterday's post is still on the board (REQ-4.1).
      term.key('M');
      await term.waitFor(/Enter a board number/);
      term.line('1');
      await term.waitFor(new RegExp(SUBJECT.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
      // The seeded welcome post survived too, exactly once (idempotent seed).
      await term.waitFor(/Welcome to General\. Mind the dust/);
      const boardPage = term.text;
      const seededCount = boardPage.split('Welcome to General. Mind the dust').length - 1;
      assert.equal(seededCount, 1, 'seeded welcome post duplicated after restart');

      // Read the post: body and the reply both persisted (REQ-2.1, 4.1).
      term.line('1');
      await term.waitFor(new RegExp(SUBJECT.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
      await term.waitFor(new RegExp(BODY.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
      await term.waitFor(new RegExp(REPLY.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
      await term.waitFor(new RegExp(`By ${HANDLE} on`));
      await term.close();
    }
    await stopServer(live);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
