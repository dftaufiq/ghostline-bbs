// GhostLine BBS bootstrap: one process, one port. HTTP serves the static
// front-end; the WebSocket carries the terminal. The DB opens and seeds
// itself on first boot. `startServer` is exported so the integration
// test can raise the real thing on an ephemeral port.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { WebSocketServer, type WebSocket, type WebSocketServer as WsServer } from 'ws';
import { getDb } from './data/db.js';
import { appendLog } from './data/sysopLog.js';
import { acceptConnection, type Connection } from './session/connection.js';
import { SessionRegistry } from './session/registry.js';
import { partyLineLifecycle } from './chat/lifecycle.js';
import { getPartyLine } from './chat/partyLine.js';
import { SysOpAgent, agentEnvOptions } from './sysop/agent.js';
import { createReworder } from './sysop/llm.js';
import { initCatalogue } from './files/catalogue.js';
import { cancelCeremony } from './files/screens.js';
import { handleFileRequest } from './files/route.js';
import type { SessionLifecycle } from './types.js';

const PUBLIC_DIR = 'public';
const FILES_DIR = resolve(PUBLIC_DIR, 'files');

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.ans': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

function serveStatic(req: IncomingMessage, res: ServerResponse): void {
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
  let path = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
  if (path === '/' || path === '') path = '/index.html';
  const file = join(PUBLIC_DIR, path);
  // Nothing outside public/ may be served.
  if (!file.startsWith(PUBLIC_DIR) || !existsSync(file) || !statSync(file).isFile()) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('404 — that corridor is dark.\n');
    return;
  }
  const type = MIME[extname(file)] ?? 'application/octet-stream';
  res.writeHead(200, { 'content-type': type });
  res.end(readFileSync(file));
}

/** Party-line cleanup when a retained session expires; the door game (module 4) plugs in here too. */
const lifecycle: SessionLifecycle = {
  onSessionEnd(session) {
    cancelCeremony(session);
    partyLineLifecycle.onSessionEnd(session);
  },
};

export interface RunningServer {
  http: Server;
  wss: WsServer;
  registry: SessionRegistry;
  port: number;
  stop(): Promise<void>;
}

export interface ServerOptions {
  port?: number;
  registry?: SessionRegistry;
}

/** Boot the whole board: storage, HTTP, WebSocket, session registry. */
export function startServer(opts: ServerOptions = {}): Promise<RunningServer> {
  // Open (and seed) storage before we accept a single caller.
  getDb();
  initCatalogue(FILES_DIR);

  const registry = opts.registry ?? new SessionRegistry({ lifecycle });

  // The ghost in the machine: one in-process loop, deterministic unless
  // SYSOP_LLM_* says otherwise. It starts once the carrier is up.
  const agent = new SysOpAgent({
    db: getDb(),
    line: getPartyLine(),
    registry,
    reworder: createReworder(),
    ...agentEnvOptions(),
  });

  const http = createServer((req, res) => {
    try {
      if (handleFileRequest(req, res, FILES_DIR)) return;
      serveStatic(req, res);
    } catch {
      res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('The line hisses. Something broke on my end.\n');
    }
  });

  const wss = new WebSocketServer({ server: http, path: '/term' });

  const connections = new WeakMap<WebSocket, Connection>();
  const liveSockets = new Set<WebSocket>();

  wss.on('connection', (socket: WebSocket) => {
    liveSockets.add(socket);
    socket.once('close', () => liveSockets.delete(socket));
    const conn = acceptConnection(socket, registry);
    connections.set(socket, conn);
    socket.on('message', (data) => {
      // ws hands us Buffer/ArrayBuffer; stringify safely, never trust it.
      const raw =
        typeof data === 'string'
          ? data
          : Buffer.isBuffer(data)
            ? data.toString('utf8')
            : Array.isArray(data)
              ? Buffer.concat(data).toString('utf8')
              : Buffer.from(data).toString('utf8');
      conn.onMessage(raw);
    });
    socket.on('close', () => {
      // The wire dropped; the session enters its grace window (REQ-4.1).
      conn.onSocketClosed();
    });
    socket.on('error', () => {
      // Socket-level failures end the line quietly. Presence is cleaned
      // and announced as if the caller had said goodbye (REQ-5.1).
      try {
        conn.onSocketError();
      } catch {
        /* cleanup must not throw into the socket */
      }
      try {
        socket.close();
      } catch {
        /* already gone */
      }
    });
  });

  return new Promise((resolve, reject) => {
    const port = opts.port ?? Number(process.env.PORT ?? 3000);
    http.once('error', reject);
    http.listen(port, () => {
      const address = http.address();
      const bound = typeof address === 'object' && address !== null ? address.port : port;
      appendLog('SYSTEM', `GhostLine BBS raised the carrier on port ${bound}.`);
      agent.start();
      console.log(`GhostLine BBS listening on http://localhost:${bound}`);
      resolve({
        http,
        wss,
        registry,
        port: bound,
        async stop(): Promise<void> {
          agent.stop();
          registry.stop();
          // Any caller still on the line is asked to leave, then removed:
          // shutdown must always complete, even mid-ceremony. The test
          // harness (and the SysOp) cannot afford a board that won't close.
          for (const socket of liveSockets) {
            try {
              socket.close(1001, 'The board is closing for the night.');
            } catch {
              /* already gone */
            }
          }
          // A short, bounded courtesy wait; then the wire is cut regardless.
          const deadline = Date.now() + 1_000;
          while (liveSockets.size > 0 && Date.now() < deadline) {
            await new Promise((res2) => setTimeout(res2, 25));
          }
          for (const socket of liveSockets) {
            try {
              socket.terminate();
            } catch {
              /* already gone */
            }
          }
          await new Promise<void>((res2, rej2) => wss.close((e) => (e ? rej2(e) : res2())));
          // Nothing lingers: any HTTP keep-alive is torn down too.
          http.closeAllConnections?.();
          await new Promise<void>((res2, rej2) => http.close((e) => (e ? rej2(e) : res2())));
        },
      });
    });
  });
}

const invokedDirectly =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (invokedDirectly) {
  void startServer().catch((err: unknown) => {
    console.error('The board could not raise its carrier:', err);
    process.exit(1);
  });
}
