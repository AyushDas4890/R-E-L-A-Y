// Small guards against hostile or careless clients, kept free of sockets so they can be tested alone.
import type http from 'node:http';

// A lookup table for ids that come from clients. A plain object answers `table['__proto__']` and
// `table['constructor']` with JavaScript's own internals, and writing to those changes every object in
// the process. One without a prototype only ever holds what was put in it.
export function table<T>(from?: Record<string, T>): Record<string, T> {
  return Object.assign(Object.create(null) as Record<string, T>, from);
}

// The path of a request, or null when it makes no sense. `new URL` throws on targets such as `//`, and an
// exception in a request handler takes the whole server down.
export function pathOf(target: string | undefined): string | null {
  try {
    return new URL(target ?? '/', 'http://localhost').pathname;
  } catch {
    return null;
  }
}

// Who a request comes from, for rate limits only: behind a proxy every socket has the proxy's address, so
// the forwarded one is preferred. It can be made up, which lets a caller dodge a limit but nothing more.
export function callerOf(req: http.IncomingMessage): string {
  const forwarded = req.headers['x-forwarded-for'];
  const first = (Array.isArray(forwarded) ? forwarded[0] : forwarded)?.split(',')[0].trim();
  return (first || req.socket.remoteAddress || '?').slice(0, 64);
}

// At most `max` hits per key in each window.
export function createLimiter(max: number, windowMs: number, now: () => number = Date.now): (key: string) => boolean {
  const hits = new Map<string, { n: number; at: number }>();
  return (key) => {
    const t = now();
    if (hits.size > 5000) for (const [k, h] of hits) if (t - h.at > windowMs) hits.delete(k);
    if (hits.size > 20_000) hits.clear();
    const hit = hits.get(key);
    if (!hit || t - hit.at > windowMs) {
      hits.set(key, { n: 1, at: t });
      return true;
    }
    hit.n += 1;
    return hit.n <= max;
  };
}

// What an event costs against a socket's allowance. Typing and clicking cost 1; events that make the
// server fetch, search or copy a lot cost more.
const COSTS: Record<string, number> = table({
  auth: 10, renew: 10, send: 2, search: 4, unfurl: 10, pageUpload: 10, fileSummary: 20, calendarFeed: 5, pageDuplicate: 40, dbCreate: 10,
  createWorkspace: 60, createChannel: 5, export: 60, analytics: 20, pageCreate: 2, pageHistory: 4, huddle: 3, refresh: 60,
  peopleSearch: 4, connect: 5, setHandle: 10, roleSave: 5, channelRoles: 10, pipeline: 3, decision: 3, messageSearch: 4,
  boardHistory: 4, boardKeep: 10, boardRestore: 10, boardTasks: 10, boardAi: 20, boardSummon: 10,
  myTasks: 5, calendarLink: 5, openGroupDM: 5, pushSubscribe: 5, dbSubItems: 5,
  slackImport: 10, undelete: 2,
  forward: 3, openMessage: 10, openThread: 5, peekMessage: 2, threads: 5, pollCreate: 5, vote: 2, emojiAdd: 10, archive: 5,
});
export const costOf = (type: string): number => COSTS[type] ?? 1;

export interface Bucket { take: (cost: number) => boolean }
export function createBucket(burst: number, perSec: number, now: () => number = Date.now): Bucket {
  let tokens = burst;
  let at = now();
  return {
    take(cost) {
      const t = now();
      tokens = Math.min(burst, tokens + ((t - at) / 1000) * perSec);
      at = t;
      if (tokens < cost) return false;
      tokens -= cost;
      return true;
    },
  };
}

// How far each tab's numbered changes got, so one that is sent again after a dropped connection counts once.
const TALLY_MS = 60 * 60 * 1000;
export function createTally(now: () => number = Date.now) {
  const seen = new Map<string, { n: number; at: number }>();
  return {
    last: (tab: string): number => seen.get(tab)?.n ?? 0,
    // False when this change was already taken in.
    take(tab: string, n: number): boolean {
      const t = now();
      const had = seen.get(tab);
      if (had && n <= had.n) return false;
      // Kept in the order of use, so the oldest come first.
      seen.delete(tab);
      seen.set(tab, { n, at: t });
      for (const [k, v] of seen) {
        if (t - v.at < TALLY_MS && seen.size <= 20_000) break;
        seen.delete(k);
      }
      return true;
    },
  };
}

// Ids accepted from name-only dev sign-in. They end up as object keys and file names.
export const isDevUserId = (id: string): boolean => /^[A-Za-z0-9_-]{1,64}$/.test(id) && !(id in Object.prototype);
