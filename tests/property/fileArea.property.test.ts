// File area input robustness (file-area task 8; REQ-5.1).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { fileListScreen, formatProgress, cancelCeremony } from '../../src/files/screens.js';
import { setCatalogue, type FileEntry } from '../../src/files/catalogue.js';
import { stripAnsi } from '../../src/util/render.js';
import type { ScreenCtx } from '../../src/session/screen.js';
import type { Session } from '../../src/types.js';

const NORMAL: FileEntry[] = [
  { id: 1, realName: 'OZYMNDAS.TXT', displayName: 'OZYMNDAS.TXT', description: 'Shelley. A king, some sand. Management changed.', bytes: 1234 },
  { id: 2, realName: 'TYGER.TXT', displayName: 'TYGER.TXT', description: 'Blake. Burning bright.', bytes: 38912 },
];

function session(): Session {
  return {
    userId: 1, handle: 'prop', screen: 'files', connectedAt: 0,
    moduleContext: {
      boardId: null, boardPage: 1, postId: null, replyPage: 1,
      draft: null, partyLine: false, doorRunId: null,
    },
  };
}

function widthOk(text: string): boolean {
  return stripAnsi(text).split(/[\r\n]/).every((l) => l.length <= 80);
}

const hostile = fc.oneof(
  fc.string({ maxLength: 2048 }),
  fc.string({ maxLength: 512, unit: 'binary' }),
  fc.array(fc.constantFrom('\x1b', '[', '31', 'm', '\r', '\n', '\x07', '9', '1', 'Q', ' ', ';'), { maxLength: 200 }).map((a) => a.join('')),
  fc.integer({ min: -10, max: 9999999 }).map(String),
);

for (const [label, entries] of [['normal', NORMAL], ['empty', [] as FileEntry[]]] as const) {
  test(`FileList.onLine never throws and stays <= 80 cols (${label} catalogue)`, () => {
    setCatalogue([...entries]);
    fc.assert(
      fc.property(hostile, (input) => {
        const s = session();
        const out: string[] = [];
        const ctx: ScreenCtx = {
          session: s,
          io: { write: (t) => out.push(t), close: () => {} },
          go: (id) => { s.screen = id; },
          refresh: () => out.push(fileListScreen.render(s)),
        };
        fileListScreen.onLine(input, ctx);
        cancelCeremony(s);
        return widthOk(out.join(''));
      }),
      { numRuns: 300 },
    );
  });
}

test('formatProgress stays <= 80 cols with no ESC for arbitrary inputs', () => {
  const num = fc.oneof(
    fc.tuple(fc.integer({ min: -1000000, max: 1000000 }), fc.integer({ min: 1, max: 1000 })).map(([a, b]) => a / b),
    fc.constantFrom(NaN, Infinity, -Infinity, -1, 0, 100, 1e308, Number.MAX_SAFE_INTEGER),
    fc.integer(),
  );
  fc.assert(
    fc.property(num, num, (p, b) => {
      const line = formatProgress(p, b);
      return line.length <= 80 && !line.includes('\x1b') && !/[\r\n]/.test(line);
    }),
    { numRuns: 500 },
  );
});
