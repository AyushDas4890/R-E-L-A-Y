import { createHmac, randomUUID } from 'node:crypto';
import type { IceServer } from '../src/types.ts';

// Relay (TURN) servers for huddles. Two people whose networks block direct calls (most mobile networks,
// many offices) can only talk through one. A browser has to know the relay's password to use it, so every tab
// in a huddle gets one of its own, which ends when the tab leaves the huddle and in any case after a few hours.

type Env = Record<string, string | undefined>;

// Long calls get a new password well before the old one ends.
const TTL_SECONDS = 4 * 60 * 60;
export const RENEW_MS = 3 * 60 * 60 * 1000;

// What one tab got: the servers with its password, and how to end that.
export interface Grant { servers: IceServer[]; at: number; end: () => void }

const isUrl = (u: unknown): u is string => typeof u === 'string' && /^(stun|stuns|turn|turns):[^\s]{1,200}$/.test(u);

// Keeps what is usable from an answer we do not control. Browsers refuse port 53, and wait for it.
export function cleanIce(raw: unknown): IceServer[] {
  const list = (raw as { iceServers?: unknown } | null)?.iceServers;
  const out: IceServer[] = [];
  for (const s of (Array.isArray(list) ? list : list ? [list] : []) as Record<string, unknown>[]) {
    const urls = (Array.isArray(s?.urls) ? s.urls : [s?.urls]).filter(isUrl).filter((u) => !/:53(\?|$)/.test(u));
    if (!urls.length) continue;
    out.push({ urls, ...(typeof s.username === 'string' ? { username: s.username } : {}), ...(typeof s.credential === 'string' ? { credential: s.credential } : {}) });
  }
  return out;
}

export function createIce(env: Env, fetcher: typeof fetch = fetch, now: () => number = Date.now) {
  const own = (env.TURN_URLS ?? '').split(',').map((u) => u.trim()).filter(isUrl);
  const secret = env.TURN_SECRET?.trim();
  // One password for everyone, for ever. Works with any relay, but someone who left can go on using it.
  const fixed: IceServer[] = own.length && !secret ? [{ urls: own, username: env.TURN_USERNAME ?? '', credential: env.TURN_CREDENTIAL ?? '' }] : [];
  const keyId = env.CLOUDFLARE_TURN_KEY_ID?.trim();
  const apiToken = env.CLOUDFLARE_TURN_API_TOKEN?.trim();
  const cloudflare = !!keyId && !!apiToken;
  const call = (what: string, body?: object) => fetcher(`https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(keyId!)}/credentials/${what}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${apiToken}`, 'content-type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(8000),
  });

  async function end(users: string[]): Promise<void> {
    for (const user of users) {
      // Once more after a moment; after that the password ends by itself.
      for (const pause of [0, 5000]) {
        if (pause) await new Promise((r) => setTimeout(r, pause).unref());
        const ok = await call(`${encodeURIComponent(user)}/revoke`).then((res) => res.ok, () => false);
        if (ok) break;
        if (pause) console.warn('huddle relay: a password could not be ended early');
      }
    }
  }

  return {
    fixed,
    // Whether tabs get a password of their own here.
    personal: cloudflare || (!!secret && own.length > 0),
    // A password for one tab, or null when the relay service does not answer.
    issue: async (): Promise<Grant | null> => {
      const at = now();
      if (secret && own.length) {
        // The scheme coturn calls `use-auth-secret`: the relay checks the password by itself and drops it in time.
        const username = `${Math.floor(at / 1000) + TTL_SECONDS}:${randomUUID().slice(0, 8)}`;
        return { servers: [{ urls: own, username, credential: createHmac('sha1', secret).update(username).digest('base64') }], at, end: () => undefined };
      }
      if (!cloudflare) return null;
      try {
        const res = await call('generate-ice-servers', { ttl: TTL_SECONDS });
        if (!res.ok) throw new Error(`status ${res.status}`);
        const servers = cleanIce(await res.json());
        if (!servers.length) throw new Error('no servers in the answer');
        const users = [...new Set(servers.map((s) => s.username).filter((u) => u !== undefined))];
        return { servers, at, end: () => void end(users) };
      } catch (err) {
        console.warn('huddle relay: no new password', (err as Error).message);
        return null;
      }
    },
  };
}
