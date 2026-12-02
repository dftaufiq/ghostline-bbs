// GhostLine BBS bootstrap: one process, one port. HTTP serves the static
// front-end; the WebSocket carries the terminal. The DB opens and seeds
// itself on first boot.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import { getDb } from './data/db.js';
import { appendLog } from './data/sysopLog.js';
import { acceptConnection, type Connection } from './session/connection.js';

const PORT = Number(process.env.PORT ?? 3000);
const PUBLIC_DIR = 'public';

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

function main(): void {
  // Open (and seed) storage before we accept a single caller.
  getDb();

  const http = createServer((req, res) => {
    try {
      serveStatic(req, res);
    } catch {
      res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('The line hisses. Something broke on my end.\n');
    }
  });

  const wss = new WebSocketServer({ server: http, path: '/term' });

  const connections = new WeakMap<WebSocket, Connection>();

  wss.on('connection', (socket: WebSocket) => {
    const conn = acceptConnection(socket);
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
    socket.on('error', () => {
      // Socket-level failures end the line quietly; the connection object
      // has already logged what it could.
      try {
        socket.close();
      } catch {
        /* already gone */
      }
    });
  });

  http.listen(PORT, () => {
    appendLog('SYSTEM', `GhostLine BBS raised the carrier on port ${PORT}.`);
    console.log(`GhostLine BBS listening on http://localhost:${PORT}`);
  });
}

main();
