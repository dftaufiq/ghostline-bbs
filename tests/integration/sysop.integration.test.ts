// SysOp agent live end-to-end (sysop-agent task 13; REQ-1.1, 2.1, 3.1,
// 4.1, 5.1, 6.1, 7.1): a real server process with SYSOP_TICK_MS=1000, a
// real WebSocket caller, a real SQLite file, a real restart. The agent
// greets, moderates, posts a bulletin, awards a title, and everything it
// did is still in the log after a restart. One more run uses no SYSOP_*
// variables at all: the board must be fully haunted offline.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Term } from './client.js';
import { GREETING_POOL } from '../../src/sysop/compose.js';

const REPO_ROOT = process.cwd();
const PASSWORD = 'gravegoods';
// Seed 1993: escapes in 11 turns for 495 points.
const WIN = ['s', 'take modem', 's', 'e', 'take card', 'n', 'e', 'take handset', 's', 'take coil', 'e'];

interface LiveServer {
  child: ChildProcess;
  port: number;
}

function bootServer(dbPath: string, extra: Record<string, string>, scrubSysop = false): Promise<LiveServer> {
  const env: NodeJS.ProcessEnv = { ...process.env, PORT: '0', GHOSTLINE_DB: dbPath, GRACE_MS: '10000' };
  if (scrubSysop) for (const k of Object.keys(env)) if (k.startsWith('SYSOP_')) delete env[k];
  Object.assign(env, extra);
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['dist/src/server.js'], {
      cwd: REPO_ROOT,
      env,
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

function readDb<T>(dbPath: string, fn: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(dbPath);
  try {
    return fn(db);
  } finally {
    db.close();
  }
}

const logKinds = (dbPath: string): string[] =>
  readDb(dbPath, (db) => (db.prepare('SELECT kind FROM sysop_log ORDER BY id').all() as { kind: string }[]).map((r) => r.kind));

async function register(port: number, handle: string): Promise<Term> {
  const term = await Term.connect(port);
  await term.waitFor(/Handle \(or NEW/);
  term.line('NEW');
  await term.waitFor(/Desired handle/);
  term.line(handle);
  await term.waitFor(/travels these wires quietly/);
  term.line(PASSWORD);
  await term.waitFor(/chalk matches/);
  term.line(PASSWORD);
  await term.waitFor(/Your choice, caller/);
  return term;
}

async function login(port: number, handle: string, landing = /Your choice, caller/): Promise<Term> {
  const term = await Term.connect(port);
  await term.waitFor(/Handle \(or NEW/);
  term.line(handle);
  await term.waitFor(/Password:/);
  term.line(PASSWORD);
  await term.waitFor(landing);
  return term;
}

/** Poll until the whitespace-flattened terminal text satisfies `ok`. */
async function waitUntil(term: Term, ok: (flat: string) => boolean, label: string, timeoutMs = 8_000): Promise<void> {
  const started = Date.now();
  while (!ok(term.text.replace(/\s+/g, ' '))) {
    if (Date.now() - started > timeoutMs) {
      throw new Error(`timed out waiting for ${label}; tail: ${term.text.slice(-500)}`);
    }
    await new Promise((r) => setTimeout(r, 25));
  }
}

/** The SysOp's greeting is one of the pool; match any variant's longest fixed phrase. */
const GREETING_PHRASES = GREETING_POOL.map((p) =>
  p.split('{h}').reduce((a, b) => (b.length > a.length ? b : a), '').replace(/\s+/g, ' ').trim().slice(0, 28),
);
const sawGreeting = (flat: string): boolean => GREETING_PHRASES.some((p) => flat.includes(p));

async function waitAfter(term: Term, mark: number, re: RegExp, label: string): Promise<void> {
  const started = Date.now();
  while (!re.test(term.text.slice(mark))) {
    if (Date.now() - started > 8_000) {
      throw new Error(`timed out waiting for ${label}; tail: ${term.text.slice(-400)}`);
    }
    await new Promise((r) => setTimeout(r, 25));
  }
}

/** On a board index: POST, subject, one body line, send. Every wait is for output newer than the step. */
async function sendPost(term: Term, subject: string, body: string): Promise<void> {
  const step = async (send: () => void, re: RegExp, label: string): Promise<void> => {
    const mark = term.text.length;
    send();
    await waitAfter(term, mark, re, label);
  };
  await step(() => term.line('POST'), /A fresh sheet of chalk/, 'the subject prompt');
  await step(() => term.line(subject), /Subject taken/, 'subject taken');
  await step(() => term.line(body), /line taken \(1\/40\)/, 'body line taken');
  await step(() => term.line('.'), /Send it\?/, 'the send prompt');
  await step(() => term.line('Y'), /The chalk took the writing/, 'the post saved');
}

async function openGeneral(term: Term): Promise<void> {
  const mark = term.text.length;
  term.key('M');
  await waitAfter(term, mark, /Enter a board number/, 'the board list');
  const mark2 = term.text.length;
  term.line('1');
  await waitAfter(term, mark2, /POST  Q back/, 'the General index');
}

test('the SysOp agent, live: greets, moderates, bulletins, titles, and survives a restart', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ghostline-sysop-'));
  const dbPath = join(dir, 'ghostline.db');
  const env = { SYSOP_TICK_MS: '1000', SYSOP_BULLETIN_NOW: '1' };
  let live: LiveServer | null = null;
  try {
    live = await bootServer(dbPath, env, true);
    {
      // ---- greeting within two seconds, and in the log
      const term = await register(live.port, 'newcomer');
      const t0 = Date.now();
      await waitUntil(term, sawGreeting, 'the SysOp greeting', 2_000);
      assert.ok(Date.now() - t0 <= 2_000, 'greeted within 2s of registration');
      assert.ok(logKinds(dbPath).includes('GREET'));

      // ---- bulletin from SYSOP_BULLETIN_NOW: in General, with the block-letter header
      term.key('M');
      await term.waitFor(/Enter a board number/);
      term.line('1');
      await term.waitFor(/Bulletin for \d\d\/\d\d\/\d\d/);
      term.line('1');
      await term.waitFor(/By The SysOp on \d\d\/\d\d\/\d\d/);
      await term.waitFor(/█/);
      await waitUntil(term, (f) => /═+ \d\d\/\d\d\/\d\d ═+/.test(f), 'the dated header rule');
      await term.waitFor(/deceased, still on duty/);

      // ---- moderation: a violating post is removed, the author is told, MODERATE is logged
      {
        const mark = term.text.length;
        term.line('Q');
        await waitAfter(term, mark, /POST  Q back/, 'back at the General index');
      }
      await sendPost(term, 'A harmless subject', 'well, BRUH, that is a word');
      await waitUntil(term, (f) => f.includes('has been removed') && f.includes('is not welcome on this board'), 'the moderation notice', 3_000);
      assert.ok(logKinds(dbPath).includes('MODERATE'));
      const gone = readDb(dbPath, (db) =>
        db.prepare("SELECT deleted_utc FROM posts WHERE subject = 'A harmless subject'").get() as { deleted_utc: number | null },
      );
      assert.ok(gone.deleted_utc !== null, 'soft-deleted');

      // ---- a clean post stays, and nothing is logged for it
      const moderated = logKinds(dbPath).filter((k) => k === 'MODERATE').length;
      await sendPost(term, 'A clean subject', 'nothing to see here');
      await new Promise((r) => setTimeout(r, 1_600));
      assert.equal(logKinds(dbPath).filter((k) => k === 'MODERATE').length, moderated);
      assert.equal(
        readDb(dbPath, (db) => (db.prepare("SELECT deleted_utc FROM posts WHERE subject = 'A clean subject'").get() as { deleted_utc: number | null }).deleted_utc),
        null,
      );

      // ---- door run: escape for 495 points earns a title, with ceremony
      await term.close();
    }
    {
      // The caller dropped on the board index; a login inside the grace window resumes there.
      const term = await login(live.port, 'newcomer', /Page \d\/\d|Your choice, caller/);
      {
        const mark = term.text.length;
        term.line('Q');
        await waitAfter(term, mark, /Enter a board number/, 'the board list');
        const mark2 = term.text.length;
        term.line('Q');
        await waitAfter(term, mark2, /Your choice, caller/, 'the main menu');
      }
      term.key('D');
      await term.waitFor(/START to descend/);
      term.line('start');
      await term.waitFor(/Exits:/);
      for (const cmd of WIN) {
        const mark = term.text.length;
        term.line(cmd);
        await waitAfter(term, mark, /(crypt>|Your choice, caller)/, `reply to ${cmd}`);
      }
      await term.waitFor(/Final score: 495/);
      await term.waitFor(/BY ORDER OF THE SYSOP/, 3_000);
      assert.ok(logKinds(dbPath).includes('TITLE'));
      const title = readDb(dbPath, (db) => (db.prepare("SELECT title FROM users WHERE handle = 'newcomer'").get() as { title: string }).title);
      assert.equal(title, 'Associate Grave Auditor');
      await term.close();
    }

    // ---- the log screen (G) shows what he did, newest last, in 80 columns
    {
      const term = await login(live.port, 'newcomer');
      term.key('G');
      await term.waitFor(/THE SYSOP LOG/);
      await term.waitFor(/Greeted newcomer at the door/);
      await term.waitFor(/granted the title of Associate Grave Auditor/);
      const shown = term.text.slice(term.text.lastIndexOf('THE SYSOP LOG'));
      assert.ok(shown.indexOf('Greeted newcomer') < shown.indexOf('granted the title'), 'newest last');
      const plain = shown.replace(/\x1b\[[0-9;]*m/g, '');
      for (const l of plain.split(/\r?\n/)) assert.ok(l.length <= 80, `line too wide: ${l.length}`);
      await term.close();
    }
    const before = logKinds(dbPath);
    const bulletins = () =>
      readDb(dbPath, (db) => (db.prepare("SELECT COUNT(*) AS n FROM posts WHERE subject LIKE 'Bulletin for %'").get() as { n: number }).n);
    assert.equal(bulletins(), 1);
    await stopServer(live);
    live = null;

    // ---- restart: log and bulletin survive; NOW still set does not repost
    live = await bootServer(dbPath, env, true);
    {
      await new Promise((r) => setTimeout(r, 1_500));
      assert.equal(bulletins(), 1, 'one bulletin, restart or not');
      const after = logKinds(dbPath);
      assert.deepEqual(after.slice(0, before.length), before, 'earlier log entries survived intact');
      const term = await login(live.port, 'newcomer');
      term.key('G');
      await term.waitFor(/Greeted newcomer at the door/);
      await term.close();
    }
  } finally {
    if (live !== null) await stopServer(live);
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a notice for a caller who has dropped is queued and handed over at the next login, once', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ghostline-sysop-'));
  const dbPath = join(dir, 'ghostline.db');
  try {
    const live = await bootServer(dbPath, { SYSOP_TICK_MS: '1000' }, true);
    try {
      const term = await register(live.port, 'dropper');
      await openGeneral(term);
      await sendPost(term, 'Brief visit', 'yeet and gone');
      await term.close(); // hangs up before the next tick
      await new Promise((r) => setTimeout(r, 1_800));
      const queued = readDb(dbPath, (db) =>
        db.prepare("SELECT COUNT(*) AS n FROM sysop_pending_notices WHERE text LIKE '%has been removed%' AND delivered_utc IS NULL").get() as { n: number },
      );
      assert.equal(queued.n, 1, 'the notice waits in the queue');

      // A drop inside the grace window resumes the old screen (the board), not the menu.
      const back = await login(live.port, 'dropper', /resum|back|Page \d\/\d|Your choice, caller/i);
      await waitUntil(back, (f) => f.includes('has been removed'), 'the queued notice at login', 3_000);
      const delivered = readDb(dbPath, (db) =>
        db.prepare("SELECT COUNT(*) AS n FROM sysop_pending_notices WHERE delivered_utc IS NOT NULL").get() as { n: number },
      );
      assert.ok(delivered.n >= 1);
      await back.close();

      const again = await login(live.port, 'dropper', /Page \d\/\d|Your choice, caller/);
      await new Promise((r) => setTimeout(r, 300));
      const count = (again.text.match(/has been removed/g) ?? []).length;
      assert.equal(count, 0, 'never delivered twice');
      await again.close();
    } finally {
      await stopServer(live);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('with no SYSOP_* variables at all the board is still haunted, offline', { timeout: 30_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ghostline-sysop-'));
  const dbPath = join(dir, 'ghostline.db');
  try {
    const live = await bootServer(dbPath, {}, true);
    try {
      const term = await register(live.port, 'offline');
      // Default tick is ten seconds; the greeting rides the next one.
      await waitUntil(term, sawGreeting, 'the SysOp greeting on the default tick', 13_000);
      assert.ok(logKinds(dbPath).includes('GREET'));
      await term.close();
    } finally {
      await stopServer(live);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
