import './env-first.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request, type Server } from 'node:http';
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { handleFileRequest } from '../../src/files/route.js';
import { startServer } from '../../src/server.js';

const SECRET = 'TOP-SECRET-OUTSIDE-CONTENT';
const BODY = 'Look on my works, ye Mighty, and despair!\n';

const root = mkdtempSync(join(tmpdir(), 'fileroute-'));
const dir = join(root, 'files');
mkdirSync(dir);
writeFileSync(join(dir, 'POEM.TXT'), BODY);
writeFileSync(join(dir, 'DATA.BIN'), Buffer.from([0, 1, 2, 255]));
mkdirSync(join(dir, 'SUBDIR'));
writeFileSync(join(root, 'secret.txt'), SECRET);
symlinkSync(join(root, 'secret.txt'), join(dir, 'LINK.TXT'));

let server: Server | undefined;
async function base(): Promise<number> {
  if (!server) {
    const s = createServer((req, res) => {
      if (!handleFileRequest(req, res, dir)) {
        res.writeHead(418);
        res.end('not mine');
      }
    });
    await new Promise<void>((r) => s.listen(0, r));
    server = s;
  }
  return (server.address() as AddressInfo).port;
}

after(() => {
  server?.closeAllConnections();
  server?.close();
  rmSync(root, { recursive: true, force: true });
});

interface Reply {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: Buffer;
}

function raw(port: number, path: string, method = 'GET'): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () =>
        resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }),
      );
    });
    req.on('error', reject);
    req.end();
  });
}

test('valid file: exact bytes and headers', async () => {
  const r = await raw(await base(), '/files/POEM.TXT');
  assert.equal(r.status, 200);
  assert.equal(r.body.toString('utf8'), BODY);
  assert.equal(r.headers['content-type'], 'text/plain; charset=utf-8');
  assert.equal(r.headers['content-disposition'], 'attachment; filename="POEM.TXT"');
  assert.equal(r.headers['content-length'], String(Buffer.byteLength(BODY)));
  assert.equal(r.headers['x-content-type-options'], 'nosniff');
});

test('non-txt file is octet-stream', async () => {
  const r = await raw(await base(), '/files/DATA.BIN?x=1');
  assert.equal(r.status, 200);
  assert.equal(r.headers['content-type'], 'application/octet-stream');
  assert.deepEqual([...r.body], [0, 1, 2, 255]);
});

test('HEAD: headers, no body', async () => {
  const r = await raw(await base(), '/files/POEM.TXT', 'HEAD');
  assert.equal(r.status, 200);
  assert.equal(r.body.length, 0);
  assert.equal(r.headers['content-length'], String(Buffer.byteLength(BODY)));
  assert.equal(r.headers['content-disposition'], 'attachment; filename="POEM.TXT"');
});

const HOSTILE = [
  '/files/../secret.txt',
  '/files/../package.json',
  '/files/%2e%2e%2fsecret.txt',
  '/files/..%2Fsecret.txt',
  '/files/..%2F..%2Fsecret',
  '/files/%2F..%2F',
  '/files/%2Fetc%2Fpasswd',
  '/files/..\\secret.txt',
  '/files/..%5Csecret.txt',
  '/files/%5C..%5Csecret.txt',
  '/files/POEM.TXT%00.png',
  '/files/%00',
  '/files/%252e%252e%252fsecret.txt',
  '/files/%2e%2e',
  '/files/.hidden',
  '/files/%ZZ',
  '/files/%E0%A4%A',
  '/files/x/../../secret.txt',
  '/files/POEM.TXT/',
  '/files/',
  '/files/' + 'A'.repeat(65),
];

test('traversal and malformed names: 404, nothing leaked', async () => {
  const port = await base();
  for (const p of HOSTILE) {
    const r = await raw(port, p);
    assert.equal(r.status, 404, p);
    const text = r.body.toString('utf8');
    assert.ok(!text.includes(SECRET) && !text.includes(BODY), p);
    assert.equal(r.headers['content-disposition'], undefined, p);
  }
});

test('symlink pointing outside the directory: 404, no leak', async () => {
  const r = await raw(await base(), '/files/LINK.TXT');
  assert.equal(r.status, 404);
  assert.ok(!r.body.toString('utf8').includes(SECRET));
});

test('missing name and directory name: 404', async () => {
  const port = await base();
  assert.equal((await raw(port, '/files/NOPE.TXT')).status, 404);
  assert.equal((await raw(port, '/files/SUBDIR')).status, 404);
});

test('POST is 405 with Allow', async () => {
  const r = await raw(await base(), '/files/POEM.TXT', 'POST');
  assert.equal(r.status, 405);
  assert.equal(r.headers['allow'], 'GET, HEAD');
});

test('non-/files paths are left alone', async () => {
  const r = await raw(await base(), '/index.html');
  assert.equal(r.status, 418);
});

test('startServer routes /files/ through the handler', async () => {
  const srv = await startServer({ port: 0 });
  try {
    const real = await raw(srv.port, '/files/GHSTRULE.TXT');
    assert.equal(real.status, 200);
    assert.deepEqual(real.body, readFileSync(join('public', 'files', 'GHSTRULE.TXT')));
    assert.match(String(real.headers['content-disposition']), /^attachment/);
    const miss = await raw(srv.port, '/files/NOSUCH.TXT');
    assert.equal(miss.status, 404);
    assert.match(miss.body.toString('utf8'), /archive/);
    assert.equal(miss.headers['x-content-type-options'], 'nosniff');
    const bad = await raw(srv.port, '/files/..%2Fpackage.json');
    assert.equal(bad.status, 404);
    assert.match(bad.body.toString('utf8'), /archive/);
    assert.equal((await raw(srv.port, '/files/ANY.TXT', 'POST')).status, 405);
  } finally {
    await srv.stop();
  }
});
