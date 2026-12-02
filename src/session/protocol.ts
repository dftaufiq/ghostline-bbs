// Wire protocol: one JSON envelope per frame, never throwing on
// arbitrary input (REQ-3.1 applies at the frame level too).
export type ClientFrame =
  | { mode: 'line'; text: string }
  | { mode: 'key'; key: string }
  | { mode: 'auth'; handle: string; password: string };

export type ServerFrame =
  | { mode: 'out'; text: string }
  | { mode: 'close'; reason: string };

export type DecodedFrame =
  | { ok: true; frame: ClientFrame }
  | { ok: false };

const MAX_TEXT = 4096;

function isString(v: unknown): v is string {
  return typeof v === 'string';
}

export function decodeFrame(raw: unknown): DecodedFrame {
  let parsed: unknown;
  if (isString(raw)) {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return { ok: false };
    }
  } else if (typeof raw === 'object' && raw !== null) {
    parsed = raw;
  } else {
    return { ok: false };
  }

  if (typeof parsed !== 'object' || parsed === null) return { ok: false };
  const env = parsed as Record<string, unknown>;

  switch (env.mode) {
    case 'line':
      if (!isString(env.text) || env.text.length > MAX_TEXT) return { ok: false };
      return { ok: true, frame: { mode: 'line', text: env.text } };
    case 'key':
      if (!isString(env.key) || env.key.length !== 1) return { ok: false };
      return { ok: true, frame: { mode: 'key', key: env.key } };
    case 'auth':
      if (!isString(env.handle) || !isString(env.password)) return { ok: false };
      if (env.handle.length > 64 || env.password.length > 256) return { ok: false };
      return { ok: true, frame: { mode: 'auth', handle: env.handle, password: env.password } };
    default:
      return { ok: false };
  }
}

export function encodeOut(text: string): string {
  const frame: ServerFrame = { mode: 'out', text };
  return JSON.stringify(frame);
}

export function encodeClose(reason: string): string {
  const frame: ServerFrame = { mode: 'close', reason };
  return JSON.stringify(frame);
}
