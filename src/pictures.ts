// Where the browser gets a picture. One from elsewhere on the web comes through the Relay server: loaded from
// its own address it would tell that site who is reading. The app's content policy refuses every other way.
export function createPictures(server: string, own: string[]) {
  let key = '';
  return {
    // From the server, a few times a day. True when there was another key before: links to files, which this tab
    // got along with it, are getting old too.
    setKey(next: string): boolean {
      const newer = !!key && key !== next;
      key = next;
      return newer;
    },
    src(url: string | undefined): string | undefined {
      if (!url) return undefined;
      if (/^(data:image\/|blob:)/i.test(url)) return url;
      if (!/^https?:\/\//i.test(url)) return undefined;
      if ([server, ...own].some((o) => url.startsWith(`${o}/`))) return url;
      return key ? `${server}/img?k=${encodeURIComponent(key)}&u=${encodeURIComponent(url)}` : undefined;
    },
  };
}

const origin = (url: string | undefined): string | undefined => {
  try { return new URL(url ?? '').origin; } catch { return undefined; }
};
const env = import.meta.env ?? {};
// Set VITE_WS_URL when the UI is hosted apart from the server (e.g. UI on Vercel).
const server = origin(env.VITE_WS_URL?.replace(/^ws/i, 'http')) ?? globalThis.location?.origin ?? '';
const storage = origin(env.VITE_SUPABASE_URL);
export const pictures = createPictures(server, storage ? [storage] : []);
