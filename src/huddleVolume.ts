// Per-person huddle volume, set by each listener for themselves (nobody else hears the change), like
// Discord's user volume. 0-200%: up to 100% the audio element's own volume does it; above that the
// sound goes through a Web Audio gain node, because element volume stops at 1.

export const MAX_VOLUME = 2;

export interface LocalVoice {
  volume: number;
  // "Mute for me": silent here, remembered apart from the volume so unmuting brings the old level back.
  muted: boolean;
}

export const DEFAULT_VOICE: LocalVoice = { volume: 1, muted: false };

export function clampVolume(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return 1;
  return Math.min(MAX_VOLUME, Math.max(0, Math.round(n * 100) / 100));
}

export interface Playback {
  elementVolume: number;
  elementMuted: boolean;
  // Gain for the boost path, or null when the element plays the sound by itself.
  gain: number | null;
}

/** How one person's voice should play here. The boost path mutes the element so the sound isn't heard twice. */
export function playback(voice: LocalVoice, deafened: boolean): Playback {
  const volume = clampVolume(voice.volume);
  if (deafened || voice.muted || volume === 0) return { elementVolume: Math.min(volume, 1), elementMuted: true, gain: null };
  if (volume <= 1) return { elementVolume: volume, elementMuted: false, gain: null };
  return { elementVolume: 1, elementMuted: true, gain: volume };
}

export const volumeLabel = (v: number): string => `${Math.round(clampVolume(v) * 100)}%`;

/** Reads the saved settings (user id -> voice), dropping anything malformed. */
export function readVoices(raw: string | null): Record<string, LocalVoice> {
  if (!raw) return {};
  let data: unknown;
  try { data = JSON.parse(raw); } catch { return {}; }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
  const out: Record<string, LocalVoice> = Object.create(null);
  for (const [id, v] of Object.entries(data as Record<string, unknown>)) {
    if (!v || typeof v !== 'object' || id === '__proto__' || id === 'constructor' || id === 'prototype') continue;
    const x = v as Record<string, unknown>;
    out[id] = { volume: clampVolume(x.volume), muted: x.muted === true };
  }
  return out;
}

/** Saved settings without entries that are back at the defaults. */
export function writeVoices(voices: Record<string, LocalVoice>): string {
  const keep: Record<string, LocalVoice> = {};
  for (const [id, v] of Object.entries(voices)) if (v.volume !== 1 || v.muted) keep[id] = v;
  return JSON.stringify(keep);
}
