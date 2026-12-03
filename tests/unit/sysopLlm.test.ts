// Optional LLM mode (sysop-agent task 11; REQ-6.1).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../../src/data/db.js';
import { createUser } from '../../src/data/users.js';
import * as q from '../../src/data/boards.js';
import { recentLog } from '../../src/data/sysopLog.js';
import { emit } from '../../src/events.js';
import {
  MAX_TIMEOUT_MS,
  PASSTHROUGH,
  createReworder,
  effectiveTimeoutMs,
  llmConfigFromEnv,
  type Reworder,
} from '../../src/sysop/llm.js';
import { SysOpAgent } from '../../src/sysop/agent.js';
import { variantSeed } from '../../src/sysop/rules.js';
import {
  SIGNOFF,
  cleanProse,
  composeBulletin,
  composeGreeting,
  composeModerationNotice,
  composePageResponse,
} from '../../src/sysop/compose.js';

const ENABLED = { SYSOP_LLM_ENABLED: '1', SYSOP_LLM_API: 'http://127.0.0.1:9/v1/chat', SYSOP_LLM_MODEL: 'tiny' };

type Fetch = NonNullable<Parameters<typeof createReworder>[1]>;
const okJson = (content: unknown): Fetch => async () => ({ ok: true, json: async () => ({ choices: [{ message: { content } }] }) });

test('no SYSOP_LLM_* variables: passthrough, and fetch is never touched', async () => {
  let calls = 0;
  const f: Fetch = async () => {
    calls += 1;
    throw new Error('network is off');
  };
  for (const env of [{}, { SYSOP_LLM_ENABLED: '0', SYSOP_LLM_API: ENABLED.SYSOP_LLM_API }, { SYSOP_LLM_ENABLED: '1' }, { SYSOP_LLM_ENABLED: '1', SYSOP_LLM_API: 'not a url' }, { SYSOP_LLM_ENABLED: '1', SYSOP_LLM_API: 'file:///etc/passwd' }, { SYSOP_LLM_API: ENABLED.SYSOP_LLM_API }]) {
    const r = createReworder(env, f);
    assert.equal(r.enabled, false);
    assert.equal(await r.reword('same text', 'greeting'), 'same text');
  }
  assert.equal(calls, 0);
  assert.equal(await PASSTHROUGH.reword('x', 'page'), 'x');
  assert.equal(llmConfigFromEnv({}), null);
});

test('enabled: sends the text with a tone instruction and returns the reworded answer', async () => {
  let seen: { url: string; body: { model: string; messages: { role: string; content: string }[] }; auth?: string } | null = null;
  const f: Fetch = async (url, init) => {
    seen = { url, body: JSON.parse(init.body), auth: init.headers.authorization };
    return { ok: true, json: async () => ({ choices: [{ message: { content: '  Reworded, with feeling.  ' } }] }) };
  };
  const r = createReworder(ENABLED, f);
  assert.equal(r.enabled, true);
  assert.equal(await r.reword('Original text.', 'greeting'), 'Reworded, with feeling.');
  assert.equal(seen!.url, ENABLED.SYSOP_LLM_API);
  assert.equal(seen!.body.model, 'tiny');
  assert.equal(seen!.body.messages[1]?.content, 'Original text.');
  assert.ok(seen!.body.messages[0]?.content.includes('Reword'));
  assert.equal(seen!.auth, undefined, 'no key configured, no auth header');
});

test('the key comes from the keyfile, goes only in the header, and an unreadable file is not fatal', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ghostline-llm-'));
  try {
    const keyfile = join(dir, 'key');
    writeFileSync(keyfile, 'sk-test-123\n');
    let headers: Record<string, string> = {};
    let body = '';
    const f: Fetch = async (_u, init) => {
      headers = init.headers;
      body = init.body;
      return { ok: true, json: async () => ({ choices: [{ message: { content: 'ok' } }] }) };
    };
    const r = createReworder({ ...ENABLED, SYSOP_LLM_KEYFILE: keyfile }, f);
    await r.reword('hi', 'page');
    assert.equal(headers.authorization, 'Bearer sk-test-123');
    assert.ok(!body.includes('sk-test-123'));
    assert.equal(llmConfigFromEnv({ ...ENABLED, SYSOP_LLM_KEYFILE: join(dir, 'missing') })?.key, null);
    assert.equal(createReworder({ ...ENABLED, SYSOP_LLM_KEYFILE: join(dir, 'missing') }, f).enabled, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('every failure mode falls back to the original text, retry-free', async () => {
  let calls = 0;
  const count = (f: Fetch): Fetch => async (u, i) => {
    calls += 1;
    return f(u, i);
  };
  const cases: Fetch[] = [
    async () => { throw new Error('connection refused'); },
    async () => ({ ok: false, json: async () => ({}) }),
    async () => ({ ok: true, json: async () => { throw new SyntaxError('bad json'); } }),
    async () => ({ ok: true, json: async () => null }),
    async () => ({ ok: true, json: async () => ({ choices: [] }) }),
    okJson(42),
    okJson('   '),
    okJson('x'.repeat(5000)),
  ];
  for (const c of cases) {
    calls = 0;
    const r = createReworder(ENABLED, count(c));
    assert.equal(await r.reword('deterministic', 'greeting'), 'deterministic');
    assert.equal(calls, 1, 'no retry');
  }
});

test('a hung endpoint is abandoned at the timeout and the original text is used', async () => {
  let aborted = false;
  const f: Fetch = (_u, init) =>
    new Promise(() => {
      init.signal.addEventListener('abort', () => { aborted = true; });
    });
  const r = createReworder(ENABLED, f, 40);
  const t0 = Date.now();
  assert.equal(await r.reword('still here', 'bulletin'), 'still here');
  assert.ok(Date.now() - t0 < 1_000);
  assert.equal(aborted, true);
});

test('the timeout is capped at five seconds', () => {
  assert.equal(MAX_TIMEOUT_MS, 5_000);
  assert.equal(effectiveTimeoutMs(undefined), 5_000);
  assert.equal(effectiveTimeoutMs(60_000), 5_000);
  assert.equal(effectiveTimeoutMs(250), 250);
  assert.equal(effectiveTimeoutMs(-1), 5_000);
  assert.equal(effectiveTimeoutMs(Number.NaN), 5_000);
});

test('cleanProse: ASCII, flattened, bounded; junk yields null', () => {
  assert.equal(cleanProse('It\u2019s \u201cfine\u201d \u2014 really\x1b[31m!\x07'), 'It\'s "fine" - really!');
  assert.equal(cleanProse('one\n\n\ntwo\nlines'), 'one\n\ntwo lines');
  assert.equal(cleanProse('   \n\n  '), null);
  assert.equal(cleanProse(42), null);
  assert.equal(cleanProse('x'.repeat(900)), null);
  assert.equal(cleanProse('\u{1F600}\u202e'), null);
});

test('reworded prose keeps the sign-off and the 80 column bound; unusable text falls back', () => {
  const g = composeGreeting('Mortis', 0, `Hello there ${'long '.repeat(40)}`);
  assert.ok(g.endsWith(SIGNOFF));
  for (const l of g.split('\n')) assert.ok(l.length <= 80);
  assert.equal(composeGreeting('Mortis', 0, '\x1b\x07'), composeGreeting('Mortis', 0));
  assert.equal(composeGreeting('Mortis', 0, 'x'.repeat(5000)), composeGreeting('Mortis', 0));
  assert.equal(composePageResponse('Mortis', 0, 'x '.repeat(60)), composePageResponse('Mortis', 0));
  assert.equal(composePageResponse('Mortis', 0, 'Heard you.'), 'Heard you.');
  const day = { dateKey: '2026-12-02', postsByBoard: [], newCallers: 0, topScores: [] };
  const b = composeBulletin(day, 'A reworded quiet night.\n\nStill quiet.');
  assert.ok(b.includes('A reworded quiet night.') && b.includes('█') && b.endsWith(SIGNOFF));
});

// ------------------------------------------------------------- in the agent

const NOW = Date.UTC(2026, 11, 3, 12, 0);

function agentWorld(reworder: Reworder, online = ['Mortis']) {
  const db = openDatabase(':memory:');
  const sent: string[] = [];
  const said: string[] = [];
  const agent = new SysOpAgent({
    db,
    now: () => NOW,
    reworder,
    line: { sysopSay: (t) => said.push(t), presence: () => [] },
    registry: {
      deliver: (h, t) => {
        if (!online.includes(h)) return false;
        sent.push(t);
        return true;
      },
    },
  });
  const u = createUser(db, 'Mortis', 'pw');
  assert.ok(u !== null);
  const general = q.listBoards(db).find((b) => b.name === 'General');
  assert.ok(general !== undefined);
  return { db, agent, sent, said, u, general };
}

const fake = (fn: (text: string, kind: string) => Promise<string>): Reworder => ({ enabled: true, reword: fn });

test('agent + LLM: greetings and page answers are reworded; the sign-off stays', async () => {
  const w = agentWorld(fake(async (t, k) => `[${k}] reworded`));
  w.agent.start();
  try {
    emit('USER_JOINED', { userId: w.u.id, handle: 'Mortis' });
    emit('PAGE_SYSOP', { handle: 'Mortis', message: 'hi' });
    await w.agent.tickAsync();
    assert.ok(w.sent.some((t) => t.includes('[greeting] reworded') && t.endsWith(SIGNOFF)));
    assert.ok(w.sent.some((t) => t.includes('[page] reworded')));
  } finally {
    w.agent.stop();
  }
});

test('agent + LLM: a rejecting or hanging-then-failing reworder never drops the action', async () => {
  for (const r of [fake(async () => { throw new Error('boom'); }), fake(async (t) => t)]) {
    const w = agentWorld(r);
    w.agent.start();
    try {
      emit('USER_JOINED', { userId: w.u.id, handle: 'Mortis' });
      await w.agent.tickAsync();
      assert.equal(w.sent.length, 1);
      assert.equal(w.sent[0], composeGreeting('Mortis', variantSeed('Mortis', NOW)));
    } finally {
      w.agent.stop();
    }
  }
});

test('agent + LLM: moderation notices and log lines are never offered to the reworder', async () => {
  const offered: string[] = [];
  const w = agentWorld(fake(async (t, k) => { offered.push(k); return `REWORDED ${t}`; }));
  w.agent.start();
  try {
    const pid = q.insertPost(w.db, w.general.id, w.u.id, 'Hi', 'well, bruh');
    emit('POST_CREATED', { userId: w.u.id, boardId: w.general.id, postId: pid });
    await w.agent.tickAsync();
    assert.deepEqual(offered, [], 'nothing rewordable in a moderation tick');
    assert.equal(w.sent[0], composeModerationNotice('post', 'bruh', 'General'));
    const log = recentLog(5, w.db).find((l) => l.kind === 'MODERATE');
    assert.ok(log !== undefined && !log.detail.includes('REWORDED'));
  } finally {
    w.agent.stop();
  }
});

test('agent + LLM: hostile reworded text is sanitized before it reaches a caller', async () => {
  const w = agentWorld(fake(async () => `\x1b[2J${'A'.repeat(300)}\x07 and then some\n\n\u{1F600}`));
  w.agent.start();
  try {
    emit('USER_JOINED', { userId: w.u.id, handle: 'Mortis' });
    await w.agent.tickAsync();
    const text = w.sent[0] ?? '';
    assert.ok(!text.includes('\x1b') && !text.includes('\x07'));
    for (const l of text.split('\n')) assert.ok(l.length <= 80);
    assert.ok(text.replace(/\s+/g, ' ').includes('and then some'));
  } finally {
    w.agent.stop();
  }
});

test('agent + LLM: the bulletin prose is reworded, header and sign-off survive, posted once', async () => {
  const db = openDatabase(':memory:');
  const agent = new SysOpAgent({
    db,
    now: () => Date.UTC(2026, 11, 3, 12, 0),
    bulletinNow: true,
    reworder: fake(async (_t, k) => (k === 'bulletin' ? 'The ghost reports a reworded night.' : 'x')),
    line: { sysopSay: () => undefined, presence: () => [] },
    registry: { deliver: () => false },
  });
  const general = q.listBoards(db).find((b) => b.name === 'General');
  assert.ok(general !== undefined);
  await agent.tickAsync();
  await agent.tickAsync();
  const posts = q.postHeaders(db, general.id, 0, 10).filter((h) => h.subject.startsWith('Bulletin for'));
  assert.equal(posts.length, 1);
  const body = q.getPost(db, posts[0]!.id)?.body ?? '';
  assert.ok(body.includes('The ghost reports a reworded night.'));
  assert.ok(body.includes('█') && body.endsWith(SIGNOFF));
});
