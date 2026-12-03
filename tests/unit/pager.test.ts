// /page and the 5-per-60s window (party-line task 7; REQ-3.2, 4.1).
// The clock is injected, so the window is driven with fake time.
import '../unit/env-first.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PageRateLimiter,
  PAGE_LIMIT,
  PAGE_WINDOW_MS,
  pageSysop,
  PAGE_ACK,
  makeSessionPage,
} from '../../src/chat/pager.js';
import { executeSlash, parseSlash, type SlashEnv } from '../../src/chat/commands.js';
import { on } from '../../src/events.js';
import { recentLog, appendLog, type LogLine } from '../../src/data/sysopLog.js';
import { getDb } from '../../src/data/db.js';

/** Fake clock: advanceable, injectable into limiter and pager. */
class FakeClock {
  t = 1_700_000_000_000;
  now(): number {
    return this.t;
  }
  advance(ms: number): void {
    this.t += ms;
  }
}

test('limit: five pages pass, the sixth is declined (REQ-3.2)', () => {
  const clock = new FakeClock();
  const limiter = new PageRateLimiter(PAGE_LIMIT, PAGE_WINDOW_MS, clock);
  for (let i = 0; i < 5; i += 1) {
    assert.equal(limiter.allow('Mortis'), true, `page ${i + 1} must pass`);
  }
  assert.equal(limiter.allow('Mortis'), false, 'sixth page must be declined');
  assert.equal(limiter.used('Mortis'), 5);
});

test('the window slides: after 60s the caller may page again', () => {
  const clock = new FakeClock();
  const limiter = new PageRateLimiter(PAGE_LIMIT, PAGE_WINDOW_MS, clock);
  for (let i = 0; i < 5; i += 1) limiter.allow('Vesper');
  clock.advance(PAGE_WINDOW_MS + 1);
  assert.equal(limiter.allow('Vesper'), true);
});

test('the window slides partially: pages age out one at a time', () => {
  const clock = new FakeClock();
  const limiter = new PageRateLimiter(PAGE_LIMIT, PAGE_WINDOW_MS, clock);
  limiter.allow('Nyx'); // t0
  clock.advance(30_000);
  for (let i = 0; i < 4; i += 1) limiter.allow('Nyx'); // t30
  assert.equal(limiter.allow('Nyx'), false); // 5 in window
  clock.advance(30_001); // t0 page now 60s old and gone
  assert.equal(limiter.allow('Nyx'), true); // 4 + 1 = 5 again
  assert.equal(limiter.allow('Nyx'), false);
});

test('declined pages do not consume the window', () => {
  const clock = new FakeClock();
  const limiter = new PageRateLimiter(PAGE_LIMIT, PAGE_WINDOW_MS, clock);
  for (let i = 0; i < 5; i += 1) limiter.allow('Static');
  for (let i = 0; i < 10; i += 1) assert.equal(limiter.allow('Static'), false);
  assert.equal(limiter.used('Static'), 5);
  clock.advance(PAGE_WINDOW_MS);
  assert.equal(limiter.used('Static'), 0);
});

test('each handle has its own window', () => {
  const clock = new FakeClock();
  const limiter = new PageRateLimiter(PAGE_LIMIT, PAGE_WINDOW_MS, clock);
  for (let i = 0; i < 5; i += 1) limiter.allow('MORTIS');
  assert.equal(limiter.allow('mortis'), false, 'case-insensitive per design');
  assert.equal(limiter.allow('Vesper'), true);
});

test('empty page: no log, no event, usage outcome (REQ-3.2)', () => {
  const clock = new FakeClock();
  let events = 0;
  on('PAGE_SYSOP', () => {
    events += 1;
  });
  const before = recentLog(500, getDb()).filter((l) => l.kind === 'PAGE').length;
  const outcome = pageSysop('Mortis', '   ', { clock });
  assert.equal(outcome, 'empty');
  assert.equal(events, 0);
  const after = recentLog(500, getDb()).filter((l) => l.kind === 'PAGE').length;
  assert.equal(after, before);
});

test('a granted page logs and raises PAGE_SYSOP with handle and message', () => {
  const clock = new FakeClock();
  const seen: Array<{ handle: string; message: string }> = [];
  on('PAGE_SYSOP', (p) => seen.push({ handle: p.handle, message: p.message }));
  const outcome = pageSysop('Vesper', 'the lights flicker on level 3', { clock });
  assert.equal(outcome, 'paged');
  assert.deepEqual(seen.at(-1), {
    handle: 'Vesper',
    message: 'the lights flicker on level 3',
  });
  const pages = recentLog(500, getDb()).filter((l) => l.kind === 'PAGE') as LogLine[];
  const mine = pages.find((l) => l.detail.includes('Vesper paged'));
  assert.ok(mine, 'sysop log row for the page');
  assert.match(mine?.detail ?? '', /\d{2}\/\d{2}\/\d{2} \d{2}:\d{2}/);
});

test('the sixth page in a minute is limited: no log, no event', () => {
  const clock = new FakeClock();
  const limiter = new PageRateLimiter(PAGE_LIMIT, PAGE_WINDOW_MS, clock);
  let events = 0;
  on('PAGE_SYSOP', () => {
    events += 1;
  });
  for (let i = 0; i < 5; i += 1) {
    assert.equal(pageSysop('Static', `page ${i}`, { clock, limiter }), 'paged');
  }
  const logged = () =>
    recentLog(500, getDb()).filter((l) => l.kind === 'PAGE' && l.detail.includes('page 5')).length;
  const before = logged();
  assert.equal(pageSysop('Static', 'page 5 again', { clock, limiter }), 'limited');
  assert.equal(logged(), before);
  clock.advance(PAGE_WINDOW_MS + 1);
  assert.equal(pageSysop('Static', 'page 5 again', { clock, limiter }), 'paged');
  assert.ok(events >= 6);
});

test('PAGE_ACK is in-world and in voice', () => {
  assert.match(PAGE_ACK, /Page received/);
  assert.ok(!PAGE_ACK.includes('error'), 'no system voice');
});

/** Executor wired to a per-session page, as ChatScreen will do. */
function sessionEnv(handle: string, clock: FakeClock): { env: SlashEnv; replies: string[] } {
  const replies: string[] = [];
  return {
    replies,
    env: {
      handle,
      reply: (t) => replies.push(t),
      broadcast: () => {},
      whoLines: () => [],
      page: makeSessionPage(handle, { clock }),
    },
  };
}

test('executor: /page <msg> acks in-world, logs and raises the event', () => {
  const clock = new FakeClock();
  const { env, replies } = sessionEnv('Wraith', clock);
  const seen: string[] = [];
  on('PAGE_SYSOP', (p) => seen.push(p.handle));
  assert.equal(executeSlash(parseSlash('/page modem on fire'), env), 'handled');
  assert.deepEqual(replies, [PAGE_ACK]);
  assert.equal(seen.at(-1), 'Wraith');
  assert.ok(recentLog(500, getDb()).some((l) => l.detail.includes('Wraith paged: modem on fire')));
});

test('executor: bare /page gives usage, no log, no event', () => {
  const clock = new FakeClock();
  const { env, replies } = sessionEnv('Hollow', clock);
  let events = 0;
  on('PAGE_SYSOP', (p) => {
    if (p.handle === 'Hollow') events += 1;
  });
  executeSlash(parseSlash('/page'), env);
  assert.equal(replies.length, 1);
  assert.match(replies[0] ?? '', /needs a message/);
  assert.equal(events, 0);
  assert.ok(!recentLog(500, getDb()).some((l) => l.detail.includes('Hollow paged')));
});

test('executor: sixth /page in 60s is a dry decline, then window expiry restores it', () => {
  const clock = new FakeClock();
  const { env, replies } = sessionEnv('Cinder', clock);
  let events = 0;
  on('PAGE_SYSOP', (p) => {
    if (p.handle === 'Cinder') events += 1;
  });
  for (let i = 0; i < 5; i += 1) executeSlash(parseSlash(`/page ping ${i}`), env);
  assert.equal(events, 5);
  executeSlash(parseSlash('/page ping six'), env);
  assert.match(replies.at(-1) ?? '', /first five times/);
  assert.equal(events, 5);
  assert.ok(!recentLog(500, getDb()).some((l) => l.detail.includes('ping six')));
  clock.advance(PAGE_WINDOW_MS + 1);
  executeSlash(parseSlash('/page ping seven'), env);
  assert.equal(replies.at(-1), PAGE_ACK);
  assert.equal(events, 6);
});
