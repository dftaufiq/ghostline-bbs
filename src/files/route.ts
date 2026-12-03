// HTTP /files/:name route. Serves catalogue downloads as attachments.
// Defence in depth: strict name allowlist, resolved-prefix check, realpath
// check against the real directory (symlink escape), regular files only.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createReadStream } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';

const PREFIX = '/files/';
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const NOT_FOUND = '404 — that file is not in my archive. Neither am I, strictly.\n';
const BROKEN = 'The line hisses. Something broke on my end. I will look into it.\n';

function notFound(res: ServerResponse, head: boolean): void {
  res.writeHead(404, {
    'content-type': 'text/plain; charset=utf-8',
    'x-content-type-options': 'nosniff',
  });
  res.end(head ? undefined : NOT_FOUND);
}

/** Decoded file name for a raw request URL, or null if it is not acceptable. */
function parseName(rawUrl: string): string | null {
  const path = rawUrl.split(/[?#]/, 1)[0] ?? '';
  if (!path.startsWith(PREFIX)) return null;
  let name: string;
  try {
    name = decodeURIComponent(path.slice(PREFIX.length));
  } catch {
    return null;
  }
  return NAME_RE.test(name) ? name : null;
}

/** True when the request is for /files/...; the response is then ours. */
export function isFileRequest(req: IncomingMessage): boolean {
  return (req.url ?? '').split(/[?#]/, 1)[0]?.startsWith(PREFIX) ?? false;
}

/** Handle a /files/ request. Returns true if the request was handled. */
export function handleFileRequest(
  req: IncomingMessage,
  res: ServerResponse,
  filesDir: string,
): boolean {
  if (!isFileRequest(req)) return false;
  const method = req.method ?? 'GET';
  if (method !== 'GET' && method !== 'HEAD') {
    res.writeHead(405, {
      allow: 'GET, HEAD',
      'content-type': 'text/plain; charset=utf-8',
    });
    res.end('Read-only archive. I do not take deliveries.\n');
    return true;
  }
  const head = method === 'HEAD';
  void serve(req, res, filesDir, head).catch(() => {
    if (res.headersSent) {
      res.destroy();
      return;
    }
    res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
    res.end(head ? undefined : BROKEN);
  });
  return true;
}

async function serve(
  req: IncomingMessage,
  res: ServerResponse,
  filesDir: string,
  head: boolean,
): Promise<void> {
  const name = parseName(req.url ?? '');
  if (name === null) return notFound(res, head);

  const dir = resolve(filesDir);
  const file = resolve(dir, name);
  if (!file.startsWith(dir + sep)) return notFound(res, head);

  let real: string;
  let size: number;
  try {
    real = await realpath(file);
    const realDir = await realpath(dir);
    if (!real.startsWith(realDir + sep)) return notFound(res, head);
    const st = await stat(real);
    if (!st.isFile()) return notFound(res, head);
    size = st.size;
  } catch {
    return notFound(res, head);
  }

  const type =
    extname(name).toLowerCase() === '.txt'
      ? 'text/plain; charset=utf-8'
      : 'application/octet-stream';
  const headers = {
    'content-type': type,
    'content-disposition': `attachment; filename="${name}"`,
    'content-length': String(size),
    'x-content-type-options': 'nosniff',
  };
  if (head) {
    res.writeHead(200, headers);
    res.end();
    return;
  }
  const stream = createReadStream(real);
  stream.once('error', () => {
    if (res.headersSent) res.destroy();
    else {
      res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
      res.end(BROKEN);
    }
  });
  stream.once('open', () => {
    res.writeHead(200, headers);
    stream.pipe(res);
  });
  res.once('close', () => stream.destroy());
}
