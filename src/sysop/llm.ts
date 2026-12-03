// Optional LLM mode (sysop-agent task 11; REQ-6.1). With no SYSOP_LLM_*
// variables set this module is a passthrough: no network, no keys. When
// enabled it rewords the rule engine's already-decided text (greetings,
// bulletin prose, page responses) and nothing else. It never decides an
// action and never touches moderation notices or log lines. Any failure,
// bad answer, or timeout returns the deterministic text unchanged.
import { readFileSync } from 'node:fs';

export type RewordKind = 'greeting' | 'bulletin' | 'page';

export interface Reworder {
  readonly enabled: boolean;
  /** Never rejects and never throws: the original text is the fallback. */
  reword(text: string, kind: RewordKind): Promise<string>;
}

/** The default: no network, same text back. */
export const PASSTHROUGH: Reworder = {
  enabled: false,
  reword: (text) => Promise.resolve(text),
};

/** Hard ceiling on how long a rewording may take (REQ-6.1). */
export const MAX_TIMEOUT_MS = 5_000;
const MAX_REPLY_CHARS = 2_000;

type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal },
) => Promise<{ ok: boolean; json(): Promise<unknown> }>;

export interface LlmConfig {
  api: string;
  model: string;
  /** Read from SYSOP_LLM_KEYFILE at boot; never logged. */
  key: string | null;
}

/** A bearer key may travel over https, or over http only to this machine. */
function isSafeForKey(api: string): boolean {
  const u = new URL(api);
  if (u.protocol === 'https:') return true;
  const host = u.hostname.replace(/^\[|\]$/g, '');
  return host === 'localhost' || host === '::1' || /^127\.\d+\.\d+\.\d+$/.test(host);
}

/** Enabled only by SYSOP_LLM_ENABLED=1 plus an http(s) SYSOP_LLM_API. */
export function llmConfigFromEnv(env: NodeJS.ProcessEnv = process.env): LlmConfig | null {
  if (env.SYSOP_LLM_ENABLED !== '1') return null;
  const api = env.SYSOP_LLM_API?.trim() ?? '';
  try {
    const u = new URL(api);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  } catch {
    return null;
  }
  let key: string | null = null;
  const keyfile = env.SYSOP_LLM_KEYFILE?.trim();
  if (keyfile !== undefined && keyfile.length > 0) {
    try {
      key = readFileSync(keyfile, 'utf8').trim() || null;
    } catch {
      key = null; // no key: fine for local endpoints; the endpoint will say if not
    }
  }
  if (key !== null && !isSafeForKey(api)) {
    console.warn('[sysop-agent] LLM key ignored: refusing to send it over plain http to a non-loopback host.');
    key = null;
  }
  const model = env.SYSOP_LLM_MODEL?.trim();
  return { api, model: model !== undefined && model.length > 0 ? model : 'default', key };
}

const TONE: Record<RewordKind, string> = {
  greeting: 'Reword this welcome message for a new caller. Keep it under 70 words.',
  bulletin: 'Reword this nightly bulletin. Keep every number, name, and paragraph break.',
  page: 'Reword this one-line reply. Keep it a single line under 60 characters.',
};

const SYSTEM =
  'You are The SysOp of GhostLine BBS, a deceased 1990s bulletin board operator who is still on ' +
  'duty. Voice: dry, deadpan, warm to newcomers. Reword only. Do not add facts, names, emoji, ' +
  'or modern slang, and do not mention being an AI. Reply with the reworded text alone.';

export function effectiveTimeoutMs(ms: number | undefined): number {
  if (ms === undefined || !Number.isFinite(ms) || ms <= 0) return MAX_TIMEOUT_MS;
  return Math.min(ms, MAX_TIMEOUT_MS);
}

export function createReworder(
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl: FetchLike | undefined = globalThis.fetch as unknown as FetchLike | undefined,
  timeoutMs?: number,
): Reworder {
  const cfg = llmConfigFromEnv(env);
  if (cfg === null || fetchImpl === undefined) return PASSTHROUGH;
  const limit = effectiveTimeoutMs(timeoutMs);

  async function call(text: string, kind: RewordKind, signal: AbortSignal): Promise<string> {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (cfg!.key !== null) headers.authorization = `Bearer ${cfg!.key}`;
    const res = await fetchImpl!(cfg!.api, {
      method: 'POST',
      headers,
      signal,
      body: JSON.stringify({
        model: cfg!.model,
        messages: [
          { role: 'system', content: `${SYSTEM} ${TONE[kind]}` },
          { role: 'user', content: text },
        ],
      }),
    });
    if (!res.ok) return text;
    const data = (await res.json()) as { choices?: { message?: { content?: unknown } }[] };
    const content = data?.choices?.[0]?.message?.content;
    if (typeof content !== 'string') return text;
    const out = content.trim();
    return out.length === 0 || out.length > MAX_REPLY_CHARS ? text : out;
  }

  return {
    enabled: true,
    async reword(text, kind) {
      const ctrl = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const deadline = new Promise<string>((resolve) => {
        timer = setTimeout(() => {
          ctrl.abort();
          resolve(text);
        }, limit);
      });
      try {
        return await Promise.race([call(text, kind, ctrl.signal).catch(() => text), deadline]);
      } catch {
        return text;
      } finally {
        if (timer !== undefined) clearTimeout(timer);
      }
    },
  };
}
