// Pre-auth state machine: login, three-strike disconnect, registration.
// Same answer for unknown handle and wrong password (no enumeration).
import type { UserRow } from '../types.js';
import { getDb } from '../data/db.js';
import { createUser, findByHandle, verifyLogin } from '../data/users.js';
import { appendLog } from '../data/sysopLog.js';
import { emit } from '../events.js';
import { C } from '../util/ansi.js';

const SIGNOFF = '— The SysOp (deceased, still on duty)';

const WRONG_LOGIN =
  'The password does not match the handle. Happens to the best of us, living or otherwise.';
const THREE_STRIKES = [
  'Three strikes and the carrier drops. Call back when the line settles.',
  SIGNOFF,
].join('\n');

const HANDLE_RULE = 'Handles run 2-15 characters: letters, numbers, _ and - only. The 90s were strict.';
const HANDLE_TAKEN = 'That handle is already spoken for. Choose another.';
const PASS_MISMATCH = 'The two passwords disagree. We start over. Nothing personal.';

const HANDLE_RE = /^[A-Za-z0-9_-]{2,15}$/;

export interface AuthIo {
  write(text: string): void;
  close(reason: string): void;
  onAuthenticated(user: UserRow, isNew: boolean): void;
}

type AuthState =
  | 'handle'
  | 'password'
  | 'reg-handle'
  | 'reg-pass'
  | 'reg-pass2';

export class AuthFlow {
  private state: AuthState = 'handle';
  private attempts = 0;
  private handle = '';
  private pass = '';

  constructor(private readonly io: AuthIo) {}

  start(): void {
    this.promptHandle();
  }

  /** One line of pre-auth input. Never throws. */
  handleLine(raw: string): void {
    const line = raw.replace(/[\x00-\x1f\x7f]/g, '').trim();
    switch (this.state) {
      case 'handle':
        this.onHandle(line);
        return;
      case 'password':
        this.onPassword(line);
        return;
      case 'reg-handle':
        this.onRegHandle(line);
        return;
      case 'reg-pass':
        this.onRegPass(line);
        return;
      case 'reg-pass2':
        this.onRegPass2(line);
        return;
    }
  }

  private promptHandle(): void {
    this.io.write(`\n${C.dim}Handle (or NEW to sign up):${C.reset} `);
  }

  private onHandle(line: string): void {
    if (line.toUpperCase() === 'NEW') {
      this.state = 'reg-handle';
      this.io.write(
        `\nA new caller. Good. The board can use the company.\n${HANDLE_RULE}\n${C.dim}Desired handle:${C.reset} `,
      );
      return;
    }
    if (line.length === 0) {
      this.promptHandle();
      return;
    }
    this.handle = line;
    this.state = 'password';
    this.io.write(`${C.dim}Password:${C.reset} `);
  }

  private onPassword(line: string): void {
    const user = verifyLogin(getDb(), this.handle, line);
    if (user === null) {
      this.attempts += 1;
      if (this.attempts >= 3) {
        this.io.write(`\n${THREE_STRIKES}\n`);
        appendLog('LOGOFF', 'A caller burned three attempts at the front door. The carrier dropped.');
        this.io.close('Three failed attempts.');
        return;
      }
      this.state = 'handle';
      this.io.write(`\n${WRONG_LOGIN}\n`);
      this.promptHandle();
      return;
    }
    appendLog('LOGIN', `${user.handle} came back to the board. The line held.`);
    emit('LOGIN', { userId: user.id, handle: user.handle });
    this.io.onAuthenticated(user, false);
  }

  private onRegHandle(line: string): void {
    if (!HANDLE_RE.test(line)) {
      this.io.write(`\n${HANDLE_RULE}\n${C.dim}Desired handle:${C.reset} `);
      return;
    }
    if (findByHandle(getDb(), line) !== null) {
      this.io.write(`\n${HANDLE_TAKEN}\n${C.dim}Desired handle:${C.reset} `);
      return;
    }
    this.handle = line;
    this.state = 'reg-pass';
    this.io.write(`\n${C.dim}Password (it travels these wires quietly):${C.reset} `);
  }

  private onRegPass(line: string): void {
    if (line.length < 1) {
      this.io.write(`\n${C.dim}Password (it travels these wires quietly):${C.reset} `);
      return;
    }
    this.pass = line;
    this.state = 'reg-pass2';
    this.io.write(`${C.dim}Once more, so the chalk matches:${C.reset} `);
  }

  private onRegPass2(line: string): void {
    if (line !== this.pass) {
      this.state = 'reg-pass';
      this.pass = '';
      this.io.write(`\n${PASS_MISMATCH}\n${C.dim}Password:${C.reset} `);
      return;
    }
    const user = createUser(getDb(), this.handle, this.pass);
    if (user === null) {
      // Should not happen (we checked the handle a moment ago), but be firm.
      this.state = 'reg-handle';
      this.io.write(`\n${HANDLE_TAKEN}\n${C.dim}Desired handle:${C.reset} `);
      return;
    }
    appendLog('REGISTER', `${user.handle} signed on fresh. A new light on the board.`);
    emit('USER_JOINED', { userId: user.id, handle: user.handle });
    this.io.onAuthenticated(user, true);
  }
}

export function loginGreeting(handle: string): string {
  return [
    `The line holds. Welcome back, ${C.bright}${handle}${C.reset}. The boards kept your seat warm.`,
  ].join('\n');
}

export function registerGreeting(handle: string): string {
  return [
    `Registration is complete, ${C.bright}${handle}${C.reset}. The board is yours now too.`,
    'A quick tour: M for the message boards, D for the door game,',
    'C for the party line. If anything misbehaves, page me. I am always in.',
    '',
    SIGNOFF,
  ].join('\n');
}

export function resumeGreeting(handle: string): string {
  return [
    `The line steadies again. Welcome back, ${C.bright}${handle}${C.reset} — right where you left off.`,
    'The board kept your place. Nothing was disturbed. Much.',
  ].join('\n');
}
