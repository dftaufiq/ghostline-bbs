// Slash executor safety, property-based (party-line task 11; REQ-3.3,
// REQ-5.1): arbitrary (command, state) pairs never throw, unknown
// commands answer the author alone and list the valid ones, and a
// mocked broadcast is never touched by an error path.
import '../unit/env-first.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import {
  UNKNOWN_SLASH_NOTE,
  executeSlash,
  parseSlash,
  type SlashEnv,
} from '../../src/chat/commands.js';
import type { PageOutcome } from '../../src/chat/pager.js';

type Mode = 'ok' | 'throw';

interface Rec {
  replies: string[];
  broadcasts: string[];
}

function mockEnv(handle: string, broadcastMode: Mode, replyMode: Mode, pageOutcome: PageOutcome): {
  env: SlashEnv;
  rec: Rec;
} {
  const rec: Rec = { replies: [], broadcasts: [] };
  const env: SlashEnv = {
    handle,
    reply: (t) => {
      if (replyMode === 'throw') throw new Error('author wire dead');
      rec.replies.push(t);
    },
    broadcast: (t) => {
      rec.broadcasts.push(t);
      if (broadcastMode === 'throw') throw new Error('line on fire');
    },
    whoLines: () => ['On the line (1, counting me):', '  The SysOp'],
    page: () => pageOutcome,
  };
  return { env, rec };
}

const modes = fc.constantFrom<Mode>('ok', 'throw');
const outcomes = fc.constantFrom<PageOutcome>('paged', 'empty', 'limited');
const hostileLine = fc.oneof(
  fc.string({ maxLength: 1024 }),
  fc.string({ maxLength: 64 }).map((s) => `/${s}`),
  fc.tuple(fc.constantFrom('who', 'me', 'page', 'WHO', 'Me', 'bogus', ''), fc.string({ maxLength: 64 }))
    .map(([w, rest]) => `/${w} ${rest}`),
);

test('arbitrary (line, handle, wire state) pairs never throw', () => {
  fc.assert(
    fc.property(hostileLine, fc.string({ maxLength: 24 }), modes, modes, outcomes, (line, handle, bm, rm, po) => {
      const { env } = mockEnv(handle, bm, rm, po);
      assert.doesNotThrow(() => executeSlash(parseSlash(line), env));
      return true;
    }),
  );
});

const unknownWord = fc
  .string({ minLength: 1, maxLength: 12 })
  .filter((w) => !/^(who|me|page)$/i.test(w.trim()) && !/\s/.test(w) && w.replace(/[\x00-\x1f\x7f]/g, '').length > 0);

test('unknown slash commands reply to the author only, never broadcast', () => {
  fc.assert(
    fc.property(unknownWord, fc.string({ maxLength: 64 }), modes, (word, rest, bm) => {
      const cmd = parseSlash(`/${word} ${rest}`);
      fc.pre(cmd.kind === 'unknown');
      const { env, rec } = mockEnv('Mortis', bm, 'ok', 'paged');
      executeSlash(cmd, env);
      assert.equal(rec.broadcasts.length, 0);
      assert.deepEqual(rec.replies, [UNKNOWN_SLASH_NOTE]);
      return true;
    }),
  );
});

test('the unknown-command reply lists every valid command', () => {
  for (const c of ['/who', '/me', '/page']) assert.ok(UNKNOWN_SLASH_NOTE.includes(c), c);
});

test('/ alone is unknown, replies to the author, broadcasts nothing', () => {
  const { env, rec } = mockEnv('Mortis', 'ok', 'ok', 'paged');
  executeSlash(parseSlash('/'), env);
  assert.deepEqual(rec.replies, [UNKNOWN_SLASH_NOTE]);
  assert.equal(rec.broadcasts.length, 0);
});

test('only /me ever reaches broadcast, and only with an action', () => {
  fc.assert(
    fc.property(hostileLine, modes, (line, bm) => {
      const cmd = parseSlash(line);
      const { env, rec } = mockEnv('Mortis', bm, 'ok', 'paged');
      executeSlash(cmd, env);
      if (rec.broadcasts.length > 0) {
        assert.equal(cmd.kind, 'me');
        assert.ok(cmd.kind === 'me' && cmd.action.length > 0);
      }
      return true;
    }),
  );
});

test('a throwing broadcast costs the author an in-world note, nothing more', () => {
  const { env, rec } = mockEnv('Mortis', 'throw', 'ok', 'paged');
  executeSlash(parseSlash('/me trips'), env);
  assert.equal(rec.replies.length, 1);
  assert.match(rec.replies[0] ?? '', /The line hisses/);
});
