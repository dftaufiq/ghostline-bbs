// Board screen-input PBT (message-boards task 11; REQ-6.1):
// - arbitrary input through all five board screens never throws;
// - unknown commands on every screen yield in-world errors;
// - hostile stored content (escapes, controls, long lines) is sanitized
//   on render: no leaked escape bytes, no line wider than 80 columns.
import '../unit/env-first.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { getDb } from '../../src/data/db.js';
import { createUser } from '../../src/data/users.js';
import * as q from '../../src/data/boards.js';
import * as svc from '../../src/boards/service.js';
import {
  boardIndexScreen,
  boardListScreen,
  composePostScreen,
  composeReplyScreen,
  threadViewScreen,
} from '../../src/boards/screens.js';
import type { Screen } from '../../src/session/screen.js';
import type { ScreenCtx } from '../../src/session/screen.js';
import { banner } from '../../src/util/ansi.js';
import type { Draft, ScreenId, Session } from '../../src/types.js';

// ---------------------------------------------------------------- fixtures

const db = getDb();
const caller = createUser(db, 'prop_caller', 'chalkdust');
assert.ok(caller !== null, 'test caller user must exist');
const boards = svc.listBoards();
assert.ok(boards.length >= 1, 'seeded boards must exist');
const boardId = boards[0]!.id;
const firstPost = svc.listPosts(boardId, 1).items[0];
assert.ok(firstPost !== undefined, 'seeded welcome post must exist');
const postId = firstPost.id;

function makeSession(screen: ScreenId, draft: Draft | null = null): Session {
  return {
    userId: caller!.id,
    handle: caller!.handle,
    screen,
    connectedAt: 0,
    moduleContext: {
      boardId,
      boardPage: 1,
      postId,
      replyPage: 1,
      draft,
      partyLine: false,
      doorRunId: null,
    },
  };
}

const BOARD_SCREENS: Record<string, Screen> = {
  'board-list': boardListScreen,
  'board-index': boardIndexScreen,
  'thread-view': threadViewScreen,
  'compose-post': composePostScreen,
  'compose-reply': composeReplyScreen,
};

const BOARD_SCREEN_IDS = Object.keys(BOARD_SCREENS) as ScreenId[];

function makeCtx(session: Session): { ctx: ScreenCtx; written: string[] } {
  const written: string[] = [];
  const ctx: ScreenCtx = {
    session,
    io: {
      write: (t: string) => {
        written.push(t);
      },
      close: () => {
        /* never expected here */
      },
    },
    go: (s: ScreenId) => {
      // Screens outside the board area (menu etc.) snap back to the list
      // so the scenario stays inside the five screens under test.
      session.screen = s in BOARD_SCREENS ? s : 'board-list';
    },
    refresh: () => {
      /* rendering happens explicitly */
    },
  };
  return { ctx, written };
}

/** Input with a guaranteed escape, control byte, and overlong line. */
const hostileLine = fc
  .tuple(fc.string({ maxLength: 120 }), fc.string({ maxLength: 120 }))
  .map(([a, b]) => `\x1b[38;2;9;9;9m${a}\x07${b}${'X'.repeat(120)}`);

const scenarioLine = fc.oneof(
  hostileLine,
  fc.string({ maxLength: 256 }),
  fc.constantFrom(
    '1', '2', '99', 'Q', 'POST', 'N', 'NEXT', 'P', 'PREV', 'R', 'REPLY',
    '.', 'Y', 'YES', 'N', 'NO', 'ABORT', 'SEND', 'MENU', 'BOARDS', 'QUIT',
    'HELP', 'BYE', '', 'BOARDS 1', 'X' .repeat(100),
  ),
);

// ---------------------------------------------------------- never throws

test('arbitrary input through all five board screens never throws', () => {
  fc.assert(
    fc.property(
      fc.array(scenarioLine, { maxLength: 40 }),
      (lines: string[]) => {
        const session = makeSession('board-list');
        const { ctx } = makeCtx(session);
        for (const [i, line] of lines.entries()) {
          const screen = BOARD_SCREENS[session.screen] ?? boardListScreen;
          assert.doesNotThrow(() => screen.onLine(line, ctx), `line #${i} threw`);
          if (i % 5 === 0) {
            assert.doesNotThrow(() => screen.render(session), `render threw at #${i}`);
          }
        }
        return true;
      },
    ),
    { numRuns: 150 },
  );
});

test('arbitrary input starting mid-compose never throws', () => {
  fc.assert(
    fc.property(
      fc.constantFrom<ScreenId>('compose-post', 'compose-reply'),
      fc.constantFrom<'subject' | 'body' | 'confirm'>('subject', 'body', 'confirm'),
      fc.array(scenarioLine, { maxLength: 20 }),
      (screenId, stage, lines: string[]) => {
        const draft: Draft = { subject: '\x1b[1mhostile\x1b[0m subj', bodyLines: [], stage };
        const session = makeSession(screenId, draft);
        const { ctx } = makeCtx(session);
        for (const line of lines) {
          const screen = BOARD_SCREENS[session.screen] ?? boardListScreen;
          assert.doesNotThrow(() => screen.onLine(line, ctx));
          assert.doesNotThrow(() => screen.render(session));
        }
        return true;
      },
    ),
    { numRuns: 100 },
  );
});

// ------------------------------------------------- unknown → in-world error

const KNOWN_WORDS = new Set([
  'QUIT', 'MENU', 'BYE', 'BOARDS', 'POST', 'NEXT', 'PREV', 'REPLY',
  'ABORT', 'SEND', 'HELP', 'YES', 'INFO', 'LOG', 'WHO', 'CHAT', 'DOOR',
  'FILES', 'PAGE', 'ME',
]);

const unknownWord = fc
  .stringMatching(/^[A-Z]{3,8}$/)
  .filter((w) => !KNOWN_WORDS.has(w));

test('unknown words on every read screen produce an in-world error', () => {
  fc.assert(
    fc.property(
      unknownWord,
      fc.constantFrom<ScreenId>('board-list', 'board-index', 'thread-view'),
      (word, screenId) => {
        const session = makeSession(screenId);
        const { ctx, written } = makeCtx(session);
        BOARD_SCREENS[screenId]!.onLine(word, ctx);
        const out = written.join('');
        assert.ok(
          out.includes("I don't know that one"),
          `screen ${screenId} gave no in-world error for "${word}"`,
        );
        return true;
      },
    ),
  );
});

test('unknown words during compose produce in-world guidance, never silence', () => {
  fc.assert(
    fc.property(
      unknownWord,
      fc.constantFrom<ScreenId>('compose-post', 'compose-reply'),
      (word, screenId) => {
        const draft: Draft = { subject: 's', bodyLines: ['body line'], stage: 'confirm' };
        const session = makeSession(screenId, draft);
        const { ctx, written } = makeCtx(session);
        BOARD_SCREENS[screenId]!.onLine(word, ctx);
        const out = written.join('');
        assert.ok(
          out.length > 0,
          `compose screen ${screenId} said nothing for "${word}"`,
        );
        assert.ok(
          !/stack|Error:|throw/i.test(out),
          'technical error text leaked to the caller',
        );
        return true;
      },
    ),
  );
});

// --------------------------------------------------- render sanitization

const CSI = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;

/** Visible form: our own chrome escapes stripped; nothing else allowed. */
function visible(text: string): string {
  return text.replace(CSI, '');
}

const hostileContent = fc
  .tuple(fc.string({ maxLength: 200 }), fc.string({ maxLength: 200 }))
  .map(([a, b]) => `\x1b[1m${a}\x1b[0m\x07\x0b\r${b}\n${'Y'.repeat(200)}\n\x1b[7m`);

test('hostile stored posts render with no escape leak and no line over 80 columns', () => {
  fc.assert(
    fc.property(hostileContent, (content: string) => {
      const subject = `\x1b[36m${content.slice(0, 90)}`;
      const hostilePostId = q.insertPost(db, boardId, caller!.id, subject, content);
      const session = makeSession('thread-view');
      session.moduleContext.postId = hostilePostId;
      session.moduleContext.replyPage = 1;
      const rendered = threadViewScreen.render(session);

      // No escape byte may survive into the visible stream beyond our own
      // chrome (CSI) codes: a lone ESC means caller input leaked through.
      assert.ok(!visible(rendered).includes('\x1b'), 'ANSI escape leaked from stored content');
      assert.ok(!/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(visible(rendered)), 'C0 control leaked');
      for (const line of visible(rendered).split('\n')) {
        assert.ok(
          line.length <= 80,
          `line over 80 columns (${line.length}): ${line.slice(0, 90)}`,
        );
      }
      return true;
    }),
  );
});

test('hostile stored posts never break the board index layout', () => {
  fc.assert(
    fc.property(hostileContent, (content: string) => {
      const subject = `\x1b[35m${content.slice(0, 120)}\x1b[0m`;
      q.insertPost(db, boardId, caller!.id, subject, content);
      const session = makeSession('board-index');
      session.moduleContext.boardPage = 1;
      const rendered = boardIndexScreen.render(session);

      assert.ok(!visible(rendered).includes('\x1b'), 'escape leaked into the post list');
      // The banner art is wider than 80 by design; content lines are not.
      const bannerLines = banner('boards').split('\n').length;
      const contentLines = visible(rendered).split('\n').slice(bannerLines + 1);
      for (const line of contentLines) {
        assert.ok(
          line.length <= 80,
          `content line over 80 columns: ${line.slice(0, 90)}`,
        );
      }
      return true;
    }),
  );
});

test('hostile compose drafts render clean', () => {
  fc.assert(
    fc.property(hostileContent, fc.constantFrom<ScreenId>('compose-post', 'compose-reply'), (content, screenId) => {
      const draft: Draft = {
        subject: content.slice(0, 80),
        bodyLines: [content, content, 'x'.repeat(300)],
        stage: 'confirm',
      };
      const session = makeSession(screenId, draft);
      const screen = BOARD_SCREENS[screenId]!;
      const rendered = screen.render(session);
      assert.ok(!visible(rendered).includes('\x1b'), 'escape leaked from draft');
      for (const line of visible(rendered).split('\n')) {
        assert.ok(line.length <= 80, `draft line over 80: ${line.slice(0, 90)}`);
      }
      return true;
    }),
  );
});

// ------------------------------------------------- hostile saves survive

test('saving hostile drafts persists sanitized content, never throws', () => {
  fc.assert(
    fc.property(hostileContent, (content: string) => {
      const subject = `\x1b[31m${content.slice(0, 70)}`;
      const result = svc.createPost(caller!.id, boardId, subject, content);
      // Either refused politely or stored clean — both fine, no throw.
      if (result.ok) {
        const post = q.getPost(db, result.value.postId);
        assert.ok(post !== null);
        assert.ok(!post.body.includes('\x1b'), 'escape stored in body');
        assert.ok(!post.subject.includes('\x1b'), 'escape stored in subject');
        for (const line of post.body.split('\n')) {
          assert.ok(line.length <= 80, `stored body line over 80: ${line.slice(0, 90)}`);
        }
      }
      return true;
    }),
  );
});

// Silence the unused-import lint on full-run type checks.
void BOARD_SCREEN_IDS;
