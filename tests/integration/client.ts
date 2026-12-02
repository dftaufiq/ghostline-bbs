// Shared WebSocket terminal client for integration tests. One browser-ish
// caller over a real socket; never crashes on odd frames.
import WebSocket from 'ws';

export class Term {
  readonly ws: WebSocket;
  private out = '';

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.on('message', (data: WebSocket.RawData) => {
      try {
        const frame = JSON.parse(data.toString()) as { mode: string; text?: string };
        if (frame.mode === 'out' && typeof frame.text === 'string') this.out += frame.text;
      } catch {
        // Never a crash on the client side either.
      }
    });
  }

  static connect(port: number): Promise<Term> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://localhost:${port}/term`);
      ws.once('open', () => resolve(new Term(ws)));
      ws.once('error', reject);
    });
  }

  get text(): string {
    return this.out;
  }

  line(text: string): void {
    this.ws.send(JSON.stringify({ mode: 'line', text }));
  }

  key(k: string): void {
    this.ws.send(JSON.stringify({ mode: 'key', key: k }));
  }

  auth(handle: string, password: string): void {
    this.ws.send(JSON.stringify({ mode: 'auth', handle, password }));
  }

  /** Resolve when the terminal has rendered something matching /re/. */
  waitFor(re: RegExp, timeoutMs = 8_000, label = String(re)): Promise<void> {
    const started = Date.now();
    return new Promise((resolve, reject) => {
      const tick = () => {
        if (re.test(this.out)) {
          resolve();
          return;
        }
        if (Date.now() - started > timeoutMs) {
          reject(
            new Error(
              `timed out waiting for ${label}; last 400 chars: ${this.out.slice(-400)}`,
            ),
          );
          return;
        }
        setTimeout(tick, 25);
      };
      tick();
    });
  }

  close(): Promise<void> {
    return new Promise((resolve) => {
      this.ws.once('close', () => resolve());
      this.ws.close(1000, 'Tab closed');
    });
  }
}
