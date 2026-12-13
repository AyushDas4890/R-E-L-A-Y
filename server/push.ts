// Push notifications: a mention or a DM reaches someone's phone or desktop while no Relay tab is open, through
// the browser's push service (Web Push, VAPID). Off unless RELAY_VAPID_PUBLIC_KEY and RELAY_VAPID_PRIVATE_KEY
// are set (make a pair with `npx web-push generate-vapid-keys`). The same rules as email decide who gets one
// (server/notifications.ts), minus the email address. Tests: server/push.test.ts.
import webpush from 'web-push';
import { plainText } from '../src/premium.ts';
import type { Channel, Message, User, UserPrefs } from '../src/types.ts';

export interface PushSub { endpoint: string; keys: { p256dh: string; auth: string }; at: number }
export const MAX_SUBS = 5;

// A subscription from a browser, checked: an https endpoint and the two keys, nothing else kept.
export function cleanSub(raw: unknown, now: number): PushSub | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  const endpoint = typeof r.endpoint === 'string' && r.endpoint.length <= 1000 ? r.endpoint : '';
  let ok = false;
  try {
    ok = new URL(endpoint).protocol === 'https:';
  } catch { /* not a URL */ }
  const b64 = (v: unknown, min: number, max: number) => typeof v === 'string' && v.length >= min && v.length <= max && /^[A-Za-z0-9_-]+=*$/.test(v);
  if (!ok || !b64(r.keys?.p256dh, 40, 200) || !b64(r.keys?.auth, 10, 60)) return null;
  return { endpoint, keys: { p256dh: r.keys!.p256dh as string, auth: r.keys!.auth as string }, at: now };
}

// Adds a subscription to someone's list: a browser that subscribes again replaces its old entry, and only the
// newest few are kept.
export function addSub(list: PushSub[], sub: PushSub): PushSub[] {
  return [...list.filter((s) => s.endpoint !== sub.endpoint), sub].slice(-MAX_SUBS);
}

export function mayPush(user: User | undefined, prefs: UserPrefs, channelId: string, now: number): boolean {
  return !!user && !user.inactive && !user.bot && prefs.levels[channelId] !== 'mute' && prefs.dndUntil <= now;
}

// What the notification says. One tag per conversation, so a burst of messages shows as one notification.
export function pushPayload(m: Message, ch: Channel, users: Record<string, User>, workspaceId: string): { title: string; body: string; tag: string; url: string } {
  const from = users[m.userId]?.name ?? 'Someone';
  const where = ch.kind === 'dm' ? (ch.members.length > 2 ? `${from} in a group` : from) : `${from} in #${ch.name}`;
  const text = plainText(m.text, users).replace(/\s+/g, ' ').trim();
  return {
    title: where,
    body: (text || (m.files?.length ? 'Sent a file' : 'New message')).slice(0, 180),
    tag: `relay-${ch.id}`,
    url: `/?ws=${encodeURIComponent(workspaceId)}&channel=${encodeURIComponent(ch.id)}`,
  };
}

export interface Pusher {
  on: boolean;
  publicKey: string;
  // Resolves to false when the subscription is gone for good (the browser unsubscribed): drop it.
  send: (sub: PushSub, payload: object) => Promise<boolean>;
}

export function createPusher(env: NodeJS.ProcessEnv): Pusher {
  const publicKey = env.RELAY_VAPID_PUBLIC_KEY?.trim() ?? '';
  const privateKey = env.RELAY_VAPID_PRIVATE_KEY?.trim() ?? '';
  const subject = env.RELAY_VAPID_SUBJECT?.trim() || 'mailto:admin@relay.invalid';
  if (!publicKey || !privateKey) return { on: false, publicKey: '', send: async () => true };
  try {
    webpush.setVapidDetails(subject, publicKey, privateKey);
  } catch (err) {
    console.warn('Push notifications are off: the VAPID keys are not valid.', err instanceof Error ? err.message : err);
    return { on: false, publicKey: '', send: async () => true };
  }
  return {
    on: true,
    publicKey,
    send: async (sub, payload) => {
      try {
        await webpush.sendNotification(sub, JSON.stringify(payload), { TTL: 3600, urgency: 'normal' });
        return true;
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) return false;
        console.warn('push failed:', status ?? (err instanceof Error ? err.message : err));
        return true;
      }
    },
  };
}
