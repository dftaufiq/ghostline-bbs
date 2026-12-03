// Minimal typed in-process event bus. The SysOp agent (module 5) and the
// party line (module 3) subscribe; emitters never depend on consumers.
import type { Events } from './types.js';

type Handler<K extends keyof Events> = (payload: Events[K]) => void;

type HandlerMap = { [K in keyof Events]: Set<Handler<K>> };

const handlers: HandlerMap = {
  USER_JOINED: new Set(),
  USER_LEFT: new Set(),
  LOGIN: new Set(),
  LOGOFF: new Set(),
  POST_CREATED: new Set(),
  REPLY_CREATED: new Set(),
  RESUME: new Set(),
  CHAT_JOINED: new Set(),
  CHAT_LEFT: new Set(),
  PAGE_SYSOP: new Set(),
  RUN_FINISHED: new Set(),
};

export function on<K extends keyof Events>(kind: K, fn: Handler<K>): void {
  handlers[kind].add(fn);
}

export function off<K extends keyof Events>(kind: K, fn: Handler<K>): void {
  handlers[kind].delete(fn);
}

export function emit<K extends keyof Events>(kind: K, payload: Events[K]): void {
  for (const fn of handlers[kind]) {
    try {
      fn(payload);
    } catch {
      // An observer's failure must never break the caller's line.
    }
  }
}
