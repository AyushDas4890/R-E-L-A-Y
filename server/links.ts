// Links that end. A stored file is kept in the workspace data under its storage address, but the storage is
// private: what people get is a link to this server with a signature and an end. The same kind of signature
// decides which pictures from elsewhere the server fetches for someone (see pictures.ts).
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { BUCKET } from './files.ts';

// Links stay the same for this long, so browsers can keep what they loaded. They work for one to two of these.
const WINDOW_MS = 6 * 60 * 60_000;
// An edit can arrive late, from a laptop that slept over a long weekend, and still hold an old link.
const LATE_MS = 7 * 24 * 60 * 60_000;
const PATH = '[0-9a-f-]{36}/[\\w.-]{1,80}';

export interface LinkOptions { secret: string; supabaseUrl?: string; address?: string; now?: () => number; windowMs?: number }
export type Links = ReturnType<typeof createLinks>;

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function createLinks({ secret, supabaseUrl, address, now = Date.now, windowMs = WINDOW_MS }: LinkOptions) {
  const key = createHash('sha256').update(`relay links\n${secret}`).digest();
  const sign = (what: string): string => createHmac('sha256', key).update(what).digest('base64url').slice(0, 22);
  const signed = (what: string, s: string | null): boolean => {
    const good = Buffer.from(sign(what));
    const got = Buffer.from(s ?? '');
    return got.length === good.length && timingSafeEqual(got, good);
  };
  const end = (): number => (Math.floor(now() / windowMs) + 2) * windowMs;
  const running = (e: string | null, late = 0): boolean => /^\d{1,16}$/.test(e ?? '') && Number(e) + late > now();

  const here = address?.replace(/\/+$/, '') ?? '';
  const storage = `${supabaseUrl?.replace(/\/+$/, '') ?? ''}/storage/v1/object/public/${BUCKET}/`;
  const on = !!supabaseUrl && !!here;
  // Only where an address stands on its own, as a file, a cover, a link or one of a list. Never in what people write.
  const storedRe = new RegExp(`((?:"(?:url|cover|link)":)|[[,])"${escapeRe(storage)}(${PATH})"(?=[,\\]}])`, 'g');
  const linkRe = new RegExp(`"${escapeRe(here)}/f/(${PATH})\\?e=(\\d{1,16})&s=([\\w-]{22})"`, 'g');
  const namedRe = new RegExp(`${escapeRe(storage.slice(0, -BUCKET.length - 1))}${BUCKET}/`, 'gi');
  const onlyStored = new RegExp(`^${escapeRe(storage)}(${PATH})$`);

  let madeFor = 0;
  const made = new Map<string, string>();
  function linkTo(path: string): string {
    const e = end();
    if (e !== madeFor || made.size > 20_000) made.clear();
    madeFor = e;
    let link = made.get(path);
    if (!link) made.set(path, link = `${here}/f/${path}?e=${e}&s=${sign(`file\n${path}\n${e}`)}`);
    return link;
  }
  // The address of a stored file that someone else wrote down. It stays readable, but is never signed.
  const unnamed = (json: string): string => json.replace(namedRe, (m) => `${m.slice(0, -BUCKET.length - 1)}${BUCKET.replace('-', '%2D')}/`);

  return {
    address: here,
    // Event text on its way to people.
    out: (json: string): string => (on && json.includes(storage) ? json.replace(storedRe, (_, before: string, path: string) => `${before}"${linkTo(path)}"`) : json),
    // Event text from a person, parsed. A link from this server goes back to the form that is stored.
    in(raw: string): unknown {
      const ev: unknown = JSON.parse(raw);
      // JSON can spell the same text in many ways. Only these can hide, or be, an address of ours.
      if (!on || !/\\[u/]|relay-files|\/f\/[0-9a-f]{8}-/i.test(raw)) return ev;
      const json = JSON.stringify(ev);
      const next = unnamed(json).replace(linkRe, (all, path: string, e: string, s: string) => (running(e, LATE_MS) && signed(`file\n${path}\n${e}`, s) ? `"${storage}${path}"` : all));
      return next === json ? ev : JSON.parse(next);
    },
    // Names, pictures and previews that come from another service.
    foreign: <T>(value: T): T => (on ? JSON.parse(unnamed(JSON.stringify(value))) as T : value),
    // One address, for pages that are sent as HTML.
    file(url: string): string {
      const m = on ? onlyStored.exec(url) : null;
      return m ? linkTo(m[1]) : url;
    },
    // The stored file a link may open, or null.
    fileAt(pathname: string, q: URLSearchParams): string | null {
      const path = new RegExp(`^/f/(${PATH})$`).exec(pathname)?.[1];
      const e = q.get('e');
      return path && running(e) && signed(`file\n${path}\n${e}`, q.get('s')) ? path : null;
    },

    // Lets one person's tabs have pictures fetched for a while.
    imageKey(userId: string): string {
      const who = sign(`who\n${userId}`);
      const e = end();
      return `${e}.${who}.${sign(`images\n${who}\n${e}`)}`;
    },
    // For readers without an account: this picture and no other.
    image(url: string): string {
      const e = end();
      return `${here}/img?e=${e}&s=${sign(`image\n${url}\n${e}`)}&u=${encodeURIComponent(url)}`;
    },
    imageAt(q: URLSearchParams): { url: string; who: string | null } | null {
      const url = q.get('u') ?? '';
      if (!/^https?:\/\//i.test(url) || url.length > 2048) return null;
      const k = q.get('k');
      if (k !== null) {
        const [e, who, s, ...more] = k.split('.');
        return !more.length && running(e) && signed(`images\n${who}\n${e}`, s ?? null) ? { url, who } : null;
      }
      const e = q.get('e');
      return running(e) && signed(`image\n${url}\n${e}`, q.get('s')) ? { url, who: null } : null;
    },
  };
}
