// Board screens: BoardList, BoardIndex, ThreadView, ComposePost, ComposeReply.
// All rendering goes through the render utils (80 cols, sanitized, MM/DD/YY).
import { banner, C, hr } from '../util/ansi.js';
import { fmtBbsDate, padRight, sanitizeBody, stripAnsi } from '../util/render.js';
import type { Screen, ScreenCtx } from '../session/screen.js';
import { UNKNOWN_CMD } from '../session/screen.js';
import { normalizeLine } from '../session/parser.js';
import type { Session } from '../types.js';
import * as svc from './service.js';

const AT_END = "That's the end of the line. Literally.";

function clearBoardCtx(session: Session): void {
  session.moduleContext.boardId = null;
  session.moduleContext.postId = null;
  session.moduleContext.boardPage = 1;
  session.moduleContext.replyPage = 1;
  session.moduleContext.draft = null;
}

function boardBanner(): string {
  return banner('boards');
}

// ---------------------------------------------------------------- BoardList

export const boardListScreen: Screen = {
  id: 'board-list',
  render() {
    const boards = svc.listBoards();
    const rows = boards.map((b, i) => {
      const last = b.lastPostUtc === null ? 'never' : fmtBbsDate(b.lastPostUtc);
      return `${padRight(String(i + 1), 3)}${padRight(b.name, 18)}${padRight(
        `${b.postCount} msgs`,
        9,
      )}${padRight(last, 9)}`;
    });
    const descs = boards.map(
      (b) => `${C.dim}${stripAnsi(b.description)}${C.reset}`,
    );
    return [
      boardBanner(),
      hr(),
      ...rows.flatMap((r, i) => [r, `    ${descs[i]}`]),
      '',
      'Enter a board number, or Q to go back.',
    ].join('\n');
  },
  help() {
    return ['Type a board number to enter it, or Q to return to the menu.'];
  },
  onLine(input, ctx) {
    const line = normalizeLine(input).toUpperCase();
    if (line === 'Q' || line === 'QUIT' || line === 'MENU' || line === 'BYE') {
      ctx.go('menu');
      return;
    }
    const n = parseInt(line, 10);
    if (!Number.isInteger(n) || n < 1) {
      ctx.io.write(`\n${UNKNOWN_CMD}\n\n`);
      ctx.refresh();
      return;
    }
    const boards = svc.listBoards();
    const chosen = boards[n - 1];
    if (chosen === undefined) {
      ctx.io.write('\nNo board by that number. The list only counts three.\n\n');
      ctx.refresh();
      return;
    }
    ctx.session.moduleContext.boardId = chosen.id;
    ctx.session.moduleContext.boardPage = 1;
    ctx.go('board-index');
  },
};

// -------------------------------------------------------------- BoardIndex

export const boardIndexScreen: Screen = {
  id: 'board-index',
  render(session) {
    const id = session.moduleContext.boardId;
    if (id === null) {
      return 'No board selected. Type Q to go back to the list.\n';
    }
    const boards = svc.listBoards();
    const board = boards.find((b) => b.id === id);
    if (board === undefined) {
      return 'That board slipped its mooring. Type Q to go back.\n';
    }
    const page = svc.listPosts(id, session.moduleContext.boardPage);
    const lines: string[] = [boardBanner(), hr(), `${C.bright}${board.name}${C.reset} — ${board.description}`, hr()];
    if (page.items.length === 0) {
      lines.push('No messages yet. The board is holding its breath.', '');
    }
    for (const [i, p] of page.items.entries()) {
      lines.push(
        `${padRight(String((page.page - 1) * 10 + i + 1), 4)}${padRight(
          stripAnsi(p.subject).slice(0, 36),
          37,
        )}${padRight(p.author, 14)}${padRight(`${p.replyCount}r`, 5)}${fmtBbsDate(p.createdUtc)}`,
      );
    }
    lines.push(
      hr(),
      `Page ${page.page}/${page.pageCount}  [N]ext  [P]rev  <number> read  POST  Q back`,
    );
    if (page.atEnd) lines.push(C.dim + AT_END + C.reset);
    lines.push(`${C.dim}Your move:${C.reset} `);
    return lines.join('\n');
  },
  help() {
    return ['N next page, P previous, a post number to read, POST to write, Q back.'];
  },
  onLine(input, ctx) {
    const session = ctx.session;
    const id = session.moduleContext.boardId;
    if (id === null) {
      ctx.go('board-list');
      return;
    }
    const raw = normalizeLine(input);
    const word = raw.toUpperCase();
    if (word === 'Q' || word === 'QUIT' || word === 'MENU') {
      ctx.go('board-list');
      return;
    }
    if (word === 'BOARDS') {
      ctx.go('board-list');
      return;
    }
    if (word === 'POST') {
      session.moduleContext.draft = { subject: '', bodyLines: [], stage: 'subject' };
      ctx.go('compose-post');
      return;
    }
    if (word === 'N' || word === 'NEXT') {
      session.moduleContext.boardPage += 1;
      ctx.refresh();
      return;
    }
    if (word === 'P' || word === 'PREV') {
      session.moduleContext.boardPage = Math.max(1, session.moduleContext.boardPage - 1);
      ctx.refresh();
      return;
    }
    const n = parseInt(raw, 10);
    if (Number.isInteger(n) && n >= 1) {
      const page = svc.listPosts(id, session.moduleContext.boardPage);
      const index = (page.page - 1) * 10 + n - 1;
      const chosen = page.items[index];
      if (chosen === undefined) {
        ctx.io.write('\nNo message by that number on this page.\n\n');
        ctx.refresh();
        return;
      }
      session.moduleContext.postId = chosen.id;
      session.moduleContext.replyPage = 1;
      ctx.go('thread-view');
      return;
    }
    ctx.io.write(`\n${UNKNOWN_CMD}\n\n`);
    ctx.refresh();
  },
};

// -------------------------------------------------------------- ThreadView

export const threadViewScreen: Screen = {
  id: 'thread-view',
  render(session) {
    const pid = session.moduleContext.postId;
    if (pid === null) return '';
    const view = svc.readThread(pid, session.moduleContext.replyPage);
    if (view === null) return 'That message has dissolved. Happens, this board.\n';
    const lines: string[] = [
      hr('='),
      `${C.bright}${stripAnsi(view.post.subject).slice(0, 78)}${C.reset}`,
      `By ${view.post.author ?? '(former caller)'} on ${fmtBbsDate(view.post.created_utc)} in ${view.boardName}`,
      hr('='),
      ...sanitizeBody(view.post.body),
      '',
    ];
    if (view.replies.items.length > 0) {
      lines.push(`${C.bright}Replies${C.reset} (page ${view.replies.page}/${view.replies.pageCount})`, hr());
      for (const r of view.replies.items) {
        lines.push(
          `${C.dim}${fmtBbsDate(r.created_utc)}${C.reset} ${C.bright}${r.author}${C.reset}`,
          ...sanitizeBody(r.body),
          '',
        );
      }
    }
    if (view.replies.atEnd) lines.push(C.dim + AT_END + C.reset);
    lines.push(
      `[R]eply  [N]ext replies page  [P]rev  [Q] back to the board`,
      `${C.dim}Your move:${C.reset} `,
    );
    return lines.join('\n');
  },
  help() {
    return ['R reply, N/P page through replies, Q back to the board list.'];
  },
  onLine(input, ctx) {
    const session = ctx.session;
    const word = normalizeLine(input).toUpperCase();
    if (word === 'Q' || word === 'QUIT' || word === 'MENU' || word === 'BOARDS') {
      ctx.go('board-index');
      return;
    }
    if (word === 'R' || word === 'REPLY') {
      if (session.moduleContext.postId === null) {
        ctx.go('board-index');
        return;
      }
      session.moduleContext.draft = { subject: '', bodyLines: [], stage: 'body' };
      ctx.go('compose-reply');
      return;
    }
    if (word === 'N' || word === 'NEXT') {
      session.moduleContext.replyPage += 1;
      ctx.refresh();
      return;
    }
    if (word === 'P' || word === 'PREV') {
      session.moduleContext.replyPage = Math.max(1, session.moduleContext.replyPage - 1);
      ctx.refresh();
      return;
    }
    ctx.io.write(`\n${UNKNOWN_CMD}\n\n`);
    ctx.refresh();
  },
};

// ------------------------------------------------------------------ Compose

const BODY_HINT =
  'Type your message, one line at a time. A line with only . ends it. ABORT discards.';

function confirmPrompt(): string {
  return ['Send it? (Y/N, ABORT to discard)', 'Your move: '].join('\n');
}

function renderDraft(subject: string, bodyLines: string[]): string[] {
  const lines = [hr()];
  // Defence in depth: the subject is cleaned on entry, but render never trusts it.
  const shownSubject = stripAnsi(subject).replace(/[\t\n\r]/g, ' ').slice(0, 60);
  if (shownSubject.length > 0) {
    lines.push(`${C.bright}Subject:${C.reset} ${shownSubject}`);
  }
  if (bodyLines.length > 0) {
    lines.push(`${C.bright}Body so far:${C.reset}`);
    lines.push(...sanitizeBody(bodyLines.join('\n')));
  }
  lines.push(hr());
  return lines;
}

export const composePostScreen: Screen = {
  id: 'compose-post',
  render(session) {
    const draft = session.moduleContext.draft;
    if (draft === null) return '';
    if (draft.stage === 'subject') {
      return [
        'A fresh sheet of chalk for the board.',
        'Subject (1-60 chars, Enter to accept): ',
      ].join('\n');
    }
    if (draft.stage === 'body') {
      return [...renderDraft(draft.subject, draft.bodyLines), BODY_HINT, ''].join('\n') + '\n';
    }
    return [...renderDraft(draft.subject, draft.bodyLines), confirmPrompt()].join('\n');
  },
  help() {
    return ['ABORT throws the draft away. A single . ends the body.'];
  },
  onLine(input, ctx) {
    const session = ctx.session;
    const draft = session.moduleContext.draft;
    const line = normalizeLine(input);
    const word = line.toUpperCase();
    if (draft === null) {
      ctx.go('board-index');
      return;
    }
    if (word === 'ABORT') {
      session.moduleContext.draft = null;
      ctx.io.write('\nDraft burned. The chalk dust settles.\n\n');
      ctx.go('board-index');
      return;
    }
    if (draft.stage === 'subject') {
      if (line.length === 0 || stripAnsi(line).trim().length === 0) {
        ctx.io.write('\nThe subject wants at least one character.\n\n');
        ctx.refresh();
        return;
      }
      draft.subject = stripAnsi(line).trim().slice(0, 60);
      draft.stage = 'body';
      ctx.io.write(`\nSubject taken: ${draft.subject}\n\n`);
      ctx.refresh();
      return;
    }
    if (draft.stage === 'body') {
      if (line === '.') {
        if (draft.bodyLines.length === 0) {
          ctx.io.write('\nThe chalk is still blank. Write something first.\n\n');
          ctx.refresh();
          return;
        }
        draft.stage = 'confirm';
        ctx.refresh();
        return;
      }
      if (draft.bodyLines.length >= 40) {
        draft.stage = 'confirm';
        ctx.io.write('\nForty lines is the ceiling. We confirm what we have.\n\n');
        ctx.refresh();
        return;
      }
      draft.bodyLines.push(line.slice(0, 200));
      ctx.io.write(`${C.dim}>${C.reset} line taken (${draft.bodyLines.length}/40)\n`);
      return;
    }
    // confirm stage
    if (word === 'Y' || word === 'SEND' || word === 'YES') {
      const boardId = session.moduleContext.boardId;
      if (boardId === null) {
        ctx.go('board-list');
        return;
      }
      const result = svc.createPost(
        session.userId,
        boardId,
        draft.subject,
        draft.bodyLines.join('\n'),
      );
      if (result.ok) {
        session.moduleContext.draft = null;
        session.moduleContext.boardPage = 1;
        ctx.io.write('\nThe chalk took the writing. Your message is on the board.\n\n');
        ctx.go('board-index');
      } else {
        // Draft preserved; the caller can retry or ABORT (REQ-3.1).
        ctx.io.write(
          '\nThe chalk would not take the writing. Try again. (Y to retry, ABORT to give up.)\n\n',
        );
        ctx.refresh();
      }
      return;
    }
    if (word === 'N' || word === 'NO') {
      draft.stage = 'body';
      ctx.io.write('\nBack to the chalk.\n\n');
      ctx.refresh();
      return;
    }
    ctx.io.write('\nY to send, N to keep editing, ABORT to discard.\n\n');
    ctx.refresh();
  },
};

export const composeReplyScreen: Screen = {
  id: 'compose-reply',
  render(session) {
    const draft = session.moduleContext.draft;
    if (draft === null) return '';
    if (draft.stage === 'body') {
      return ['A reply takes shape.', BODY_HINT, ''].join('\n') + '\n';
    }
    return [...renderDraft('', draft.bodyLines), confirmPrompt()].join('\n');
  },
  help() {
    return ['ABORT throws the reply away. A single . ends the body.'];
  },
  onLine(input, ctx) {
    const session = ctx.session;
    const draft = session.moduleContext.draft;
    const line = normalizeLine(input);
    const word = line.toUpperCase();
    if (draft === null) {
      ctx.go('thread-view');
      return;
    }
    if (word === 'ABORT') {
      session.moduleContext.draft = null;
      ctx.io.write('\nReply burned. The thread continues without you.\n\n');
      ctx.go('thread-view');
      return;
    }
    if (draft.stage === 'body') {
      if (line === '.') {
        if (draft.bodyLines.length === 0) {
          ctx.io.write('\nThe chalk is still blank. Write something first.\n\n');
          ctx.refresh();
          return;
        }
        draft.stage = 'confirm';
        ctx.refresh();
        return;
      }
      if (draft.bodyLines.length >= 40) {
        draft.stage = 'confirm';
        ctx.io.write('\nForty lines is the ceiling. We confirm what we have.\n\n');
        ctx.refresh();
        return;
      }
      draft.bodyLines.push(line.slice(0, 200));
      ctx.io.write(`${C.dim}>${C.reset} line taken (${draft.bodyLines.length}/40)\n`);
      return;
    }
    if (word === 'Y' || word === 'SEND' || word === 'YES') {
      const pid = session.moduleContext.postId;
      if (pid === null) {
        ctx.go('board-index');
        return;
      }
      const result = svc.createReply(session.userId, pid, draft.bodyLines.join('\n'));
      if (result.ok) {
        session.moduleContext.draft = null;
        ctx.io.write('\nThe thread grew a branch. Your reply is filed.\n\n');
        ctx.go('thread-view');
      } else {
        ctx.io.write(
          '\nThe chalk would not take the writing. Try again. (Y to retry, ABORT to give up.)\n\n',
        );
        ctx.refresh();
      }
      return;
    }
    if (word === 'N' || word === 'NO') {
      draft.stage = 'body';
      ctx.io.write('\nBack to the chalk.\n\n');
      ctx.refresh();
      return;
    }
    ctx.io.write('\nY to send, N to keep editing, ABORT to discard.\n\n');
    ctx.refresh();
  },
};

export { clearBoardCtx };
