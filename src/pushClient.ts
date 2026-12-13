// This browser's side of push notifications (server/push.ts, public/sw.js): register the service worker,
// and turn push on or off for the workspace that is open. The server keeps one subscription per browser.
import type { ClientEvent } from './types.ts';

export const pushSupported = (): boolean =>
  typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

// Registered on every load: the worker only shows notifications and caches nothing.
export function registerServiceWorker(): void {
  if (!('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => { void navigator.serviceWorker.register('/sw.js').catch(() => undefined); });
}

// The server's public key, or null when push is off there.
export async function pushKey(): Promise<string | null> {
  try {
    const r = await fetch('/api/push-key', { cache: 'no-store' });
    if (!r.ok) return null;
    const { key } = (await r.json()) as { key: string | null };
    return key || null;
  } catch {
    return null;
  }
}

const keyBytes = (b64: string): ArrayBuffer => {
  const s = atob((b64 + '='.repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(s.length));
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out.buffer;
};

export async function currentSubscription(): Promise<PushSubscription | null> {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.getRegistration('/');
  return (await reg?.pushManager.getSubscription()) ?? null;
}

// Asks for permission if needed, subscribes this browser and tells the server. Returns what happened.
export async function enablePush(send: (ev: ClientEvent) => void): Promise<'on' | 'denied' | 'unavailable'> {
  if (!pushSupported()) return 'unavailable';
  const key = await pushKey();
  if (!key) return 'unavailable';
  const permission = Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission;
  if (permission !== 'granted') return 'denied';
  const reg = (await navigator.serviceWorker.getRegistration('/')) ?? (await navigator.serviceWorker.register('/sw.js'));
  await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) }));
  send({ t: 'pushSubscribe', sub: sub.toJSON() });
  return 'on';
}

export async function disablePush(send: (ev: ClientEvent) => void): Promise<void> {
  const sub = await currentSubscription();
  if (!sub) return;
  send({ t: 'pushUnsubscribe', endpoint: sub.endpoint });
  await sub.unsubscribe().catch(() => undefined);
}

// Signing out ends this browser's subscription with the push service, so nothing meant for this person reaches
// whoever signs in next. Every workspace drops the dead subscription the next time it tries it.
export async function endPushOnSignOut(): Promise<void> {
  const sub = await currentSubscription().catch(() => null);
  await sub?.unsubscribe().catch(() => undefined);
}

// A browser with push on tells each workspace it opens, so the switch means the same everywhere.
export async function resendPush(send: (ev: ClientEvent) => void): Promise<void> {
  if (!pushSupported() || Notification.permission !== 'granted') return;
  const sub = await currentSubscription().catch(() => null);
  if (sub) send({ t: 'pushSubscribe', sub: sub.toJSON() });
}
