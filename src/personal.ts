// How Relay behaves for one person in one browser: the clock, the Enter key, text size, motion, and which microphone,
// speaker and camera huddles start with. Kept in this browser, like the look (appearance.ts).
import { useSyncExternalStore } from 'react';

export interface Personal {
  enterSends: boolean;
  previews: boolean;
  clock: 'auto' | '12' | '24';
  textSize: 's' | 'm' | 'l' | 'xl';
  motion: 'auto' | 'less';
  underline: boolean;
  // Device ids, or '' for the browser's default.
  mic: string;
  speaker: string;
  camera: string;
}
export const DEFAULTS: Personal = { enterSends: true, previews: true, clock: 'auto', textSize: 'm', motion: 'auto', underline: false, mic: '', speaker: '', camera: '' };
const KEY = 'relay.personal';

// What was stored, with anything missing or unknown at its default.
export function readPersonal(raw: string | null): Personal {
  let v: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(raw ?? '{}');
    if (parsed && typeof parsed === 'object') v = parsed as Record<string, unknown>;
  } catch { /* not ours any more */ }
  const one = <T extends string>(x: unknown, list: readonly T[], or: T): T => (list.includes(x as T) ? (x as T) : or);
  const id = (x: unknown) => (typeof x === 'string' && x.length <= 200 ? x : '');
  return {
    enterSends: v.enterSends !== false,
    previews: v.previews !== false,
    clock: one(v.clock, ['auto', '12', '24'], 'auto'),
    textSize: one(v.textSize, ['s', 'm', 'l', 'xl'], 'm'),
    motion: one(v.motion, ['auto', 'less'], 'auto'),
    underline: v.underline === true,
    mic: id(v.mic), speaker: id(v.speaker), camera: id(v.camera),
  };
}

const load = (): Personal => {
  try { return readPersonal(globalThis.localStorage?.getItem(KEY) ?? null); } catch { return DEFAULTS; }
};
let now = load();
const listeners = new Set<() => void>();
function paint(): void {
  const root = globalThis.document?.documentElement;
  if (!root) return;
  root.dataset.textSize = now.textSize;
  root.dataset.motion = now.motion;
  root.dataset.underline = now.underline ? 'on' : 'off';
}
paint();

export const personal = (): Personal => now;
export function setPersonal(patch: Partial<Personal>): void {
  now = { ...now, ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(now)); } catch { /* storage blocked: it lasts until the page is loaded again */ }
  paint();
  for (const l of listeners) l();
}
const listen = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const usePersonal = (): Personal => useSyncExternalStore(listen, personal, personal);

// Another tab changed it.
globalThis.window?.addEventListener?.('storage', (e) => { if (e.key === KEY) { now = readPersonal(e.newValue); paint(); for (const l of listeners) l(); } });

// Less movement, by this setting or the device's own.
export const calm = (): boolean => now.motion === 'less' || !!globalThis.window?.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

// For Intl and toLocaleString: hours and minutes on the clock they chose.
export const clockOptions = (): Intl.DateTimeFormatOptions => ({ hour: 'numeric', minute: '2-digit', ...(now.clock === 'auto' ? {} : now.clock === '12' ? { hour12: true } : { hourCycle: 'h23' }) });
