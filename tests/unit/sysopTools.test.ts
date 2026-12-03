// Impure tools (sysop-agent task 6; REQ-1.1, REQ-2.1, REQ-3.1, REQ-5.1, REQ-7.1, REQ-8.1).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../src/data/db.js';
import { createUser } from '../../src/data/users.js';
import * as q from '../../src/data/boards.js';
import { insertRun } from '../../src/data/doorRuns.js';
import { getMeta, LAST_BULLETIN_KEY } from '../../src/data/sysopMeta.js';
import { recentLog } from '../../src/data/sysopLog.js';
import { SysOpTools, type DeliveryLike, type LineLike } from '../../src/sysop/tools.js';
import { SIGNOFF } from '../../src/sysop/compose.js';

const NOW = Date.UTC(2026, 11, 3, 12, 0);

function setup(online: string[] = [], onLine: string[] = []) {
  const db = openDatabase(':memory:');
  const u = createUser(db, 'nightowl', 'pw');
  assert.ok(u !== null);
  const general = q.listBoards(db).find((b) => b.name === 'General');
  assert.ok(general !== undefined);
  const said: string[] = [];
  const sent: { handle: string; text: string }[] = [];
  const line: LineLike = { sysopSay: (t) => said.push(t), presence: () => onLine };
  const registry: DeliveryLike = {
    deliver: (handle, text) => {
      if (!online.map((h) => h.toLowerCase()).includes(handle.toLowerCase())) return false;
      sent.push({ handle, text });
      return true;
    },
  };
  const tools = new SysOpTools({ db, line, registry, now: () => NOW });
  const logKinds = () => recentLog(100, db).map((l) => l.kind).reverse();
  const pending = () =>
    db.prepare('SELECT user_id, text, delivered_utc FROM sysop_pending_notices').all() as {
      user_id: number;
      text: string;
      delivered_utc: number | null;
    }[];
  return { db, userId: u.id, boardId: general.id, tools, said, sent, logKinds, pending };
}

test('greet: delivered now when the caller is on the wire, and logged', () => {
  const s = setup(['nightowl']);
  s.tools.execute({ kind: 'Greet', userId: s.userId, handle: 'nightowl', variant: 2 });
  assert.equal(s.sent.length, 1);
  assert.ok(s.sent[0]?.text.endsWith(SIGNOFF));
  assert.equal(s.pending().length, 0);
  assert.deepEqual(s.logKinds().filter((k) => k === 'GREET'), ['GREET']);
});

test('greet: an absent caller gets a pending notice and the log says so', () => {
  const s = setup();
  s.tools.execute({ kind: 'Greet', userId: s.userId, handle: 'nightowl', variant: 0 });
  assert.equal(s.sent.length, 0);
  assert.equal(s.pending().length, 1);
  assert.equal(s.pending()[0]?.user_id, s.userId);
  assert.equal(s.pending()[0]?.delivered_utc, null);
  const entry = recentLog(1, s.db)[0];
  assert.equal(entry?.kind, 'GREET');
  assert.ok(entry?.detail.includes('next call'));
});

for (const target of ['post', 'reply'] as const) {
  test(`moderate ${target}: soft-deleted, author told, MODERATE logged with author, board, word`, () => {
    const s = setup(['nightowl']);
    const pid = q.insertPost(s.db, s.boardId, s.userId, 'subject', 'bruh');
    const rid = q.insertReply(s.db, pid, s.userId, 'bruh');
    const id = target === 'post' ? pid : rid;
    s.tools.execute({
      kind: 'Moderate', target, id, word: 'bruh', authorId: s.userId, authorHandle: 'nightowl', boardName: 'General',
    });
    const table = target === 'post' ? 'posts' : 'replies';
    const row = s.db.prepare(`SELECT deleted_utc FROM ${table} WHERE id = ?`).get(id) as { deleted_utc: number };
    assert.equal(row.deleted_utc, NOW);
    if (target === 'post') assert.equal(q.getPost(s.db, pid), null);
    else assert.equal(q.countReplies(s.db, pid), 0);
    assert.equal(s.sent.length, 1);
    assert.ok(s.sent[0]?.text.includes('"bruh"'));
    const entry = recentLog(1, s.db)[0];
    assert.equal(entry?.kind, 'MODERATE');
    for (const part of ['nightowl', 'General', 'bruh']) assert.ok(entry?.detail.includes(part), part);
  });
}

test('moderate: absent author gets a queued notice; a second pass is a silent no-op', () => {
  const s = setup();
  const pid = q.insertPost(s.db, s.boardId, s.userId, 's', 'yeet');
  const action = {
    kind: 'Moderate', target: 'post', id: pid, word: 'yeet', authorId: s.userId, authorHandle: 'nightowl', boardName: 'General',
  } as const;
  s.tools.execute(action);
  s.tools.execute(action);
  assert.equal(s.pending().length, 1);
  assert.equal(s.logKinds().filter((k) => k === 'MODERATE').length, 1);
});

test('awardTitle: appends to users.title, notifies, logs the citation; never twice', () => {
  const s = setup(['nightowl']);
  const act = (title: string) =>
    s.tools.execute({ kind: 'AwardTitle', userId: s.userId, handle: 'nightowl', runId: 1, title, citation: 'for valor' });
  const as = (runId: number, title: string) =>
    s.tools.execute({ kind: 'AwardTitle', userId: s.userId, handle: 'nightowl', runId, title, citation: 'for valor' });
  act('Tenured Revenant');
  act('Tenured Revenant');
  as(2, 'Associate Grave Auditor');
  as(2, 'Provisional Survivor, Form 1-A'); // same run again: refused
  const row = s.db.prepare('SELECT title FROM users WHERE id = ?').get(s.userId) as { title: string };
  assert.equal(row.title, 'Tenured Revenant / Associate Grave Auditor');
  assert.equal(s.sent.length, 2);
  assert.equal(s.logKinds().filter((k) => k === 'TITLE').length, 2);
  assert.ok(recentLog(1, s.db)[0]?.detail.includes('for valor'));
});

test('tagTournament marks the run and logs it', () => {
  const s = setup();
  const run = insertRun(s.db, { userId: s.userId, seed: 1, score: 5, turns: 1, artifacts: 0, outcome: 'ESCAPED' });
  s.tools.execute({ kind: 'TagTournament', runId: run.runId });
  const row = s.db.prepare('SELECT tournament FROM door_runs WHERE id = ?').get(run.runId) as { tournament: number };
  assert.equal(row.tournament, 1);
  assert.equal(recentLog(1, s.db)[0]?.kind, 'TOURNAMENT');
  s.tools.execute({ kind: 'TagTournament', runId: 9999 }); // unknown run: quiet
  assert.equal(s.logKinds().filter((k) => k === 'TOURNAMENT').length, 1);
});

test('respondToPage: party line when on it, direct to the terminal otherwise; always logged', () => {
  const on = setup(['nightowl'], ['nightowl']);
  on.tools.execute({ kind: 'RespondToPage', handle: 'NightOwl', variant: 1 });
  assert.equal(on.said.length, 1);
  assert.equal(on.sent.length, 0);
  assert.equal(recentLog(1, on.db)[0]?.kind, 'PAGE_ANSWER');

  const off = setup(['nightowl']);
  off.tools.execute({ kind: 'RespondToPage', handle: 'nightowl', variant: 1 });
  assert.equal(off.said.length, 0);
  assert.equal(off.sent.length, 1);
  assert.equal(recentLog(1, off.db)[0]?.kind, 'PAGE_ANSWER');
});

test('announce says it on the line and logs under the given kind', () => {
  const s = setup();
  s.tools.announce('The Crypt opens tonight.', 'TOURNAMENT', 'I announced the tournament.');
  assert.deepEqual(s.said, ['The Crypt opens tonight.']);
  assert.equal(recentLog(1, s.db)[0]?.kind, 'TOURNAMENT');
});

test('postBulletin: General post by The SysOp with the header, meta set, logged', () => {
  const s = setup();
  s.db.prepare('UPDATE users SET created_utc = ? WHERE id = ?').run(Date.UTC(2026, 11, 2, 5), s.userId);
  const before = q.countPosts(s.db, s.boardId);
  const id = s.tools.postBulletin({ kind: 'PostBulletin', dateKey: '2026-12-02' });
  const post = q.getPost(s.db, id);
  assert.equal(post?.author, 'The SysOp');
  assert.equal(post?.board_id, s.boardId);
  assert.equal(post?.subject, 'Bulletin for 12/02/26');
  assert.ok(post?.body.includes('█'));
  assert.ok(post?.body.includes('New callers: 1'));
  assert.ok(post?.body.endsWith(SIGNOFF));
  assert.equal(q.countPosts(s.db, s.boardId), before + 1);
  assert.equal(getMeta(s.db, LAST_BULLETIN_KEY), '2026-12-02');
  assert.equal(recentLog(1, s.db)[0]?.kind, 'BULLETIN');
});

test('postBulletin failure leaves no half-state: no post, no meta, no log, throws', () => {
  const s = setup();
  s.db.prepare("UPDATE boards SET name = 'Lobby' WHERE name = 'General'").run();
  assert.throws(() => s.tools.postBulletin({ kind: 'PostBulletin', dateKey: '2026-12-02' }));
  assert.equal(getMeta(s.db, LAST_BULLETIN_KEY), null);
  assert.equal(s.logKinds().filter((k) => k === 'BULLETIN').length, 0);
});

test('a failed log write never undoes the action', () => {
  const s = setup(['nightowl']);
  const pid = q.insertPost(s.db, s.boardId, s.userId, 's', 'bruh');
  s.db.exec('DROP TABLE sysop_log');
  const orig = console.error;
  console.error = () => undefined;
  try {
    s.tools.execute({
      kind: 'Moderate', target: 'post', id: pid, word: 'bruh', authorId: s.userId, authorHandle: 'nightowl', boardName: 'General',
    });
    s.tools.execute({ kind: 'Greet', userId: s.userId, handle: 'nightowl', variant: 0 });
  } finally {
    console.error = orig;
  }
  assert.equal(q.getPost(s.db, pid), null, 'post stays removed');
  assert.equal(s.sent.length, 2, 'notices still delivered');
});
