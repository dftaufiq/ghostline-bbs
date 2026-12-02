// Executor for /who and /me (party-line task 6; REQ-3.1, 2.1): emotes
// go to everyone including the author; an empty action produces an
// author-only usage note and nothing on the wire.
import '../unit/env-first.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { executeSlash, parseSlash, type SlashEnv } from '../../src/chat/commands.js';
import type { PageOutcome } from '../../src/chat/pager.js';

interface Recorder {
  replies: string[];
  broadcasts: string[];
}

function env(handle: string, whoRows: string[] = []): { env: SlashEnv; rec: Recorder } {
  const rec: Recorder = { replies: [], broadcasts: [] };
  return {
    rec,
    env: {
      handle,
      reply: (t) => rec.replies.push(t),
      broadcast: (t) => rec.broadcasts.push(t),
      whoLines: () => whoRows,
      page: (m) => {
        rec.replies.push(`[page:${m}]`);
        return 'paged' as const;
      },
    },
  };
}

test('/me broadcasts a third-person line to all, author included', () => {
  const { env: e, rec } = env('Mortis');
  const r = executeSlash(parseSlash('/me drifts through the wall'), e);
  assert.equal(r, 'handled');
  assert.deepEqual(rec.broadcasts, ['* Mortis drifts through the wall']);
  assert.equal(rec.replies.length, 0);
});

test('/ME is case-insensitive', () => {
  const { env: e, rec } = env('Vesper');
  executeSlash(parseSlash('/ME considers the ceiling'), e);
  assert.deepEqual(rec.broadcasts, ['* Vesper considers the ceiling']);
});

test('/me with no action: author-only usage note, nothing broadcast (REQ-3.1)', () => {
  const { env: e, rec } = env('Nyx');
  executeSlash(parseSlash('/me'), e);
  assert.equal(rec.broadcasts.length, 0);
  assert.equal(rec.replies.length, 1);
  assert.match(rec.replies[0] ?? '', /\/me needs an action/);
  // Whitespace-only action is equally empty.
  const { env: e2, rec: rec2 } = env('Nyx');
  executeSlash(parseSlash('/me    '), e2);
  assert.equal(rec2.broadcasts.length, 0);
  assert.equal(rec2.replies.length, 1);
});

test('/me action is carried verbatim', () => {
  const { env: e, rec } = env('Mortis');
  executeSlash(parseSlash('/me adjusts the phase on a dead modem'), e);
  assert.deepEqual(rec.broadcasts, ['* Mortis adjusts the phase on a dead modem']);
});

test('/who renders the who lines to the author only (REQ-2.1)', () => {
  const rows = ['On the line (2, counting me):', '  Mortis', '  The SysOp — listening in (he always is)'];
  const { env: e, rec } = env('Mortis', rows);
  executeSlash(parseSlash('/who'), e);
  assert.equal(rec.broadcasts.length, 0);
  assert.equal(rec.replies.length, 1);
  assert.equal(rec.replies[0], rows.join('\n'));
});

test('/WHO works uppercase', () => {
  const { env: e, rec } = env('Mortis', ['On the line (1, counting me):', '  The SysOp']);
  executeSlash(parseSlash('/WHO'), e);
  assert.equal(rec.replies.length, 1);
});

test('a throwing broadcast degrades to an in-world note, no crash (REQ-5.1)', () => {
  const rec: Recorder = { replies: [], broadcasts: [] };
  const e: SlashEnv = {
    handle: 'Mortis',
    reply: (t) => rec.replies.push(t),
    broadcast: (): void => {
      throw new Error('wire on fire');
    },
    whoLines: (): string[] => {
      throw new Error('presence lost');
    },
    page: (): 'empty' => {
      throw new Error('pager gone');
    },
  };
  executeSlash(parseSlash('/me falls down the stairs'), e);
  assert.match(rec.replies[0] ?? '', /The line hisses/);
  executeSlash(parseSlash('/who'), e);
  assert.equal(rec.replies.length, 2);
});

test('plain text is not handled by the executor', () => {
  const { env: e, rec } = env('Mortis');
  const r = executeSlash(parseSlash('just talking here'), e);
  assert.equal(r, 'plain');
  assert.equal(rec.replies.length, 0);
  assert.equal(rec.broadcasts.length, 0);
});
