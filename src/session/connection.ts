// Connection: one WebSocket, one caller (eventually). Owns the wire,
// the auth flow, and the post-auth session. Never trusts the frame.
import type { Session, UserRow } from '../types.js';
import { appendLog } from '../data/sysopLog.js';
import { emit } from '../events.js';
import { getDb } from '../data/db.js';
import { verifyLogin } from '../data/users.js';
import { decodeFrame, encodeClose, encodeOut } from './protocol.js';
import { AuthFlow, loginGreeting, registerGreeting, resumeGreeting } from './auth.js';
import { isHotkey } from './parser.js';
import { getScreen } from './screens.js';
import { routeHotkey, routeLine } from './router.js';
import type { SessionRegistry } from './registry.js';
import { C, banner, hr } from '../util/ansi.js';
import { leave } from '../chat/membership.js';
import { cancelCeremony } from '../files/screens.js';
import { makeChatPusher } from '../chat/chatScreen.js';
import { deliverPendingNotices } from '../sysop/pending.js';
import type { ChatPusher } from '../chat/types.js';

/** Minimal socket surface Connection needs (ws satisfies this). */
export interface WireSocket {
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

const MALFORMED_FRAME =
  'That came through the line as noise. The wires only take clean words here.';

const WRONG_LOGIN =
  'The password does not match the handle. Happens to the best of us, living or otherwise.';

export class Connection implements SessionRegistrySessionSocket {
  private auth: AuthFlow;
  private session: Session | null = null;
  private closed = false;
  /** How the party line reaches this wire; also its subscriber identity. */
  private readonly chatPusher: ChatPusher = makeChatPusher(
    (text) => this.write(text),
    () => this.session?.screen ?? null,
  );

  constructor(
    private readonly socket: WireSocket,
    private readonly registry: SessionRegistry,
  ) {
    this.auth = new AuthFlow({
      write: (text) => this.write(text),
      close: (reason) => this.close(reason),
      onAuthenticated: (user, isNew) => this.onAuthenticated(user, isNew),
    });
    appendLog('CONNECT', 'A carrier was detected. Someone is dialing in.');
  }

  // SessionRegistry.SessionSocket surface ---------------------------------

  write(text: string): boolean {
    if (this.closed) return false;
    try {
      this.socket.send(encodeOut(text));
      return true;
    } catch {
      // The socket is already gone; nothing to say and no one listening.
      return false;
    }
  }

  /** Force the wire closed (registry takeover). No logoff ceremony. */
  terminate(reason: string): void {
    this.closed = true;
    if (this.session !== null) cancelCeremony(this.session);
    try {
      this.socket.send(encodeClose(reason));
    } catch {
      // Already gone.
    }
    try {
      this.socket.close(1000, 'Handle taken over');
    } catch {
      // Already gone.
    }
  }

  /** Graceful close with an in-world farewell. */
  close(reason: string): void {
    if (this.closed) return;
    this.closed = true;
    this.leaveLine('bye');
    this.write(`\n${reason}\n`);
    try {
      this.socket.send(encodeClose(reason));
    } catch {
      // Already gone.
    }
    try {
      this.socket.close(1000, 'Logoff');
    } catch {
      // Already gone.
    }
  }

  // -----------------------------------------------------------------------

  /** First render: the ANSI login screen (REQ-1.1). */
  start(): void {
    this.write(
      [
        banner('banner'),
        hr(),
        `${C.dim}You have reached GhostLine BBS. Node 1 of 1. Since 1993, ${C.reset}${C.bright}in one way or another${C.reset}${C.dim}.${C.reset}`,
        '',
        'The SysOp is in. He is always in.',
        hr(),
      ].join('\n'),
    );
    this.auth.start();
  }

  /** The wire dropped. Hand the session to the grace window (REQ-4.1). */
  onSocketClosed(): void {
    this.closed = true;
    this.leaveLine('lost carrier');
    this.registry.detach(this);
  }

  /** The socket errored: same cleanup as hanging up (REQ-5.1). */
  onSocketError(): void {
    this.leaveLine('socket error');
  }

  /** One exit from the party line, whatever the cause. Never throws. */
  private leaveLine(reason: 'bye' | 'lost carrier' | 'socket error'): void {
    if (this.session === null) return;
    cancelCeremony(this.session);
    leave(this.session, reason, { pusher: this.chatPusher });
  }

  /** A raw message from the socket. Must never throw. */
  onMessage(raw: unknown): void {
    try {
      const decoded = decodeFrame(raw);
      if (!decoded.ok) {
        this.write(`\n${MALFORMED_FRAME}\n\n`);
        return;
      }
      const frame = decoded.frame;
      if (frame.mode === 'auth') {
        this.onReauth(frame.handle, frame.password);
        return;
      }
      if (this.session === null) {
        if (frame.mode === 'line') this.auth.handleLine(frame.text);
        // Single keys mean nothing before authentication.
        return;
      }
      if (frame.mode === 'key') {
        this.dispatchKey(frame.key);
        return;
      }
      this.dispatchLine(frame.text);
    } catch {
      // Belt and braces: the line must survive anything.
      this.write(`\nThe line hisses. Something broke on my end. I'll look into it.\n`);
    }
  }

  /** Reconnect re-auth (REQ-4.1): credentials first, then resume. */
  private onReauth(handle: string, password: string): void {
    const user = verifyLogin(getDb(), handle, password);
    if (user === null) {
      this.write(`\n${WRONG_LOGIN}\n`);
      this.auth.start();
      return;
    }
    const pending = this.registry.pendingFor(user.handle);
    if (pending === null) {
      // Nothing to resume; a clean login will do.
      appendLog('LOGIN', `${user.handle} came back to the board. The line held.`);
      emit('LOGIN', { userId: user.id, handle: user.handle });
      this.onAuthenticated(user, false);
      return;
    }
    const { session } = this.registry.attach(this, user);
    this.session = session;
    appendLog('RESUME', `${session.handle} found their way back before the line cooled. Session resumed.`);
    emit('RESUME', { userId: session.userId, handle: session.handle });
    this.write(`\n${resumeGreeting(session.handle)}\n`);
    this.renderScreen();
    this.deliverNotices(session.userId);
  }

  /** Post-auth hook: queued SysOp notices land right after the screen (sysop-agent REQ-2.1). */
  private deliverNotices(userId: number): void {
    deliverPendingNotices(getDb(), userId, (text) => this.write(text));
  }

  private onAuthenticated(user: UserRow, isNew: boolean): void {
    const pending = this.registry.pendingFor(user.handle);
    if (pending !== null && !isNew) {
      // A retained session exists for this handle: resume, not replace.
      const { session } = this.registry.attach(this, user);
      this.session = session;
      appendLog('RESUME', `${session.handle} returned inside the grace window. The seat was still warm.`);
      emit('RESUME', { userId: session.userId, handle: session.handle });
      this.write(`\n${resumeGreeting(session.handle)}\n`);
      this.renderScreen();
      this.deliverNotices(session.userId);
      return;
    }
    const { session, mode } = this.registry.attach(this, user);
    this.session = session;
    if (mode === 'fresh') {
      this.write(
        ['', isNew ? registerGreeting(user.handle) : loginGreeting(user.handle), ''].join(
          '\n',
        ),
      );
    }
    this.renderScreen();
    this.deliverNotices(session.userId);
  }

  renderScreen(): void {
    const session = this.session;
    if (session === null) return;
    const screen = getScreen(session.screen);
    this.write(`\n${screen.render(session)}`);
    try {
      screen.onEnter?.(this.ctx());
    } catch {
      this.write(`\nThe line hisses. Something broke on my end. I'll look into it.\n`);
    }
  }

  private dispatchKey(key: string): void {
    const session = this.session;
    if (session === null) return;
    try {
      if (isHotkey(key, session.screen)) {
        routeHotkey(key, this.ctx());
      }
    } catch {
      this.write(`\nThe line hisses. Something broke on my end. I'll look into it.\n`);
    }
  }

  private dispatchLine(text: string): void {
    const session = this.session;
    if (session === null) return;
    try {
      routeLine(text, this.ctx());
    } catch {
      this.write(`\nThe line hisses. Something broke on my end. I'll look into it.\n`);
    }
  }

  private ctx() {
    const conn = this;
    return {
      session: this.session as Session,
      io: {
        write: (text: string) => conn.write(text),
        close: (reason: string) => conn.close(reason),
        pusher: conn.chatPusher,
      },
      go(screenId: Session['screen']) {
        const s = conn.session;
        if (s === null) return;
        s.screen = screenId;
        conn.renderScreen();
      },
      refresh() {
        conn.renderScreen();
      },
    };
  }
}

/** Local alias so the implements-clause reads the registry's socket type. */
type SessionRegistrySessionSocket = import('./registry.js').SessionSocket;

/** Called by server.ts on socket open. */
export function acceptConnection(
  socket: WireSocket,
  registry: SessionRegistry,
): Connection {
  const conn = new Connection(socket, registry);
  conn.start();
  return conn;
}
