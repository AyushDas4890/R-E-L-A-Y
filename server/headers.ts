// What the browser may load and talk to on the app's own pages. The hosted UI gets the same policy from
// vercel.json; headers.test.ts checks that the two agree and that the inline script's hash is current.
import { createHash } from 'node:crypto';

// The one inline script in index.html paints the stored theme before anything else loads.
export function inlineScriptHashes(html: string): string[] {
  // Browsers hash the text after turning CRLF into LF.
  const text = html.replace(/\r\n/g, '\n');
  return [...text.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => `'sha256-${createHash('sha256').update(m[1]).digest('base64')}'`);
}

// `media` is where pictures, sound and video may come from besides the app itself: the Relay server and the
// storage. Pictures from anywhere else go through the server, so that their sites don't learn who is reading.
export function appPolicy(html: string, connect: string[], media: string[]): string {
  return [
    "default-src 'self'",
    ["script-src 'self'", ...inlineScriptHashes(html)].join(' '),
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdnjs.cloudflare.com",
    "font-src 'self' data: https://fonts.gstatic.com https://cdnjs.cloudflare.com",
    ["img-src 'self'", ...media, 'data: blob:'].join(' '),
    ["media-src 'self'", ...media, 'data: blob:'].join(' '),
    ["connect-src 'self'", ...connect].join(' '),
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

// Supabase sign-in and its live channel.
export const supabaseSources = (url: string | undefined): string[] => {
  try {
    // A local Supabase runs on plain http.
    const { origin, host, protocol } = new URL(url ?? '');
    return [origin, `${protocol === 'http:' ? 'ws' : 'wss'}://${host}`];
  } catch {
    return [];
  }
};
