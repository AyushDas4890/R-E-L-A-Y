// Rules for audio and screen clips recorded in the composer, kept apart from React so they can be tested.
// Clips travel inline in one message, so they are recorded at a bitrate that keeps a 30-second screen clip
// well under the 4 MB per-file limit, and recording stops on its own before a clip would go over it.

export const CLIP_LIMIT_BYTES = 4 * 1024 * 1024;
// Stop a little early: the last chunk and the container add a few kilobytes after the stop.
export const CLIP_STOP_BYTES = Math.floor(CLIP_LIMIT_BYTES * 0.92);
export const CLIP_MAX_SECONDS = 120;
// About 0.95 Mbit/s together, so 30 seconds is roughly 3.6 MB.
export const SCREEN_VIDEO_BITS = 880_000;
export const CLIP_AUDIO_BITS = 64_000;

const SCREEN_TYPES = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'];
const AUDIO_TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];

/** The first container this browser can record, or '' to let MediaRecorder choose. */
export function pickClipType(kind: 'audio' | 'screen', supported: (type: string) => boolean): string {
  return (kind === 'audio' ? AUDIO_TYPES : SCREEN_TYPES).find((t) => supported(t)) ?? '';
}

/**
 * The type a finished clip is saved and played with: codec parameters dropped. They are not needed to play
 * the file, and a list like `codecs=vp8,opus` puts a comma inside the data URL's header.
 */
export const baseType = (type: string, kind: 'audio' | 'screen'): string =>
  type.split(';')[0].trim().toLowerCase() || (kind === 'audio' ? 'audio/webm' : 'video/webm');

export function clipName(kind: 'audio' | 'screen', type: string, now: number): string {
  const ext = type.endsWith('/mp4') ? 'mp4' : type.endsWith('/ogg') ? 'ogg' : 'webm';
  return `${kind}-clip-${now}.${ext}`;
}

/** "0:07", "1:30": the recording timer. */
export function clipClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Why recording should stop by itself now, or '' to keep going. */
export function clipStopReason(bytes: number, seconds: number): '' | 'size' | 'time' {
  if (bytes >= CLIP_STOP_BYTES) return 'size';
  if (seconds >= CLIP_MAX_SECONDS) return 'time';
  return '';
}
