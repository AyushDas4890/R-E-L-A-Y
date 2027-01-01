// What someone typed in search, taken apart: the words, and filters such as from:ann, in:launch, has:file,
// before:2027-01-31, after:yesterday. Shared by the server, which searches everything a person can see, and the
// palette, which searches what the tab has loaded.
import type { Channel, Message, User } from './types.ts';
import { messageMatches } from './findWork.ts';

export const HAS = ['file', 'image', 'link', 'poll', 'pin', 'reaction'] as const;
export type Has = (typeof HAS)[number];
export interface SearchQuery {
  text: string;
  from: string[];
  in: string[];
  has: Has[];
  // Only messages before / from this moment on.
  before?: number;
  after?: number;
  filtered: boolean;
}

const DAY = 86_400_000;
const FILTER = /(^|\s)(from|in|has|before|after):(?:"([^"]*)"|(\S+))/gi;

// The start of a day on the asker's clock, whose offset is in minutes behind UTC (as getTimezoneOffset gives it).
function dayStart(word: string, now: number, tzOffset: number): number | undefined {
  const local = new Date(now - tzOffset * 60_000);
  const today = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  const w = word.toLowerCase();
  if (w === 'today') return today + tzOffset * 60_000;
  if (w === 'yesterday') return today - DAY + tzOffset * 60_000;
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(w);
  if (!m) return undefined;
  const at = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return new Date(at).getUTCDate() === Number(m[3]) ? at + tzOffset * 60_000 : undefined;
}

export function parseSearch(q: string, now = Date.now(), tzOffset = new Date().getTimezoneOffset()): SearchQuery {
  const out: SearchQuery = { text: '', from: [], in: [], has: [], filtered: false };
  const rest = q.replace(FILTER, (whole, lead: string, key: string, quoted: string | undefined, plain: string | undefined) => {
    const value = (quoted ?? plain ?? '').trim();
    const name = value.replace(/^[@#]/, '').toLowerCase();
    const k = key.toLowerCase();
    if (!name) return whole;
    if (k === 'from') out.from.push(name);
    else if (k === 'in') out.in.push(name);
    else if (k === 'has') {
      const has = HAS.find((h) => h === name.replace(/s$/, ''));
      // Not a filter we know ("has:been"): then it is just a word.
      if (!has) return whole;
      out.has.push(has);
    } else {
      const at = dayStart(value, now, tzOffset);
      if (at === undefined) return whole;
      if (k === 'before') out.before = at;
      else out.after = at;
    }
    out.filtered = true;
    return lead;
  });
  out.text = rest.replace(/\s+/g, ' ').trim();
  return out;
}

const LINK = /https?:\/\//i;
const hasIt: Record<Has, (m: Message) => boolean> = {
  file: (m) => !!m.files?.length,
  image: (m) => !!m.files?.some((f) => f.type.startsWith('image/')),
  link: (m) => LINK.test(m.text),
  poll: (m) => !!m.poll,
  pin: (m) => !!m.pinned,
  reaction: (m) => Object.keys(m.reactions).length > 0,
};

/** Whether a name someone typed means this person: their handle, or the start of their name or of any part of it. */
export function isNamed(u: User | undefined, name: string): boolean {
  if (!u) return false;
  const full = u.name.toLowerCase();
  return u.handle?.toLowerCase() === name || full.startsWith(name) || full.split(/\s+/).some((w) => w.startsWith(name));
}

/** A test for messages. Who may see them is for the caller to check. */
export function searchFilter(q: SearchQuery, users: Record<string, User>, channels: Record<string, Channel>, me: string): (m: Message) => boolean {
  const lower = q.text.toLowerCase();
  // Looked up once per person and place, not once per message.
  const people = q.from.map((name) => new Set(name === 'me' ? [me] : Object.values(users).filter((u) => isNamed(u, name)).map((u) => u.id)));
  const places = q.in.map((name) => new Set(Object.values(channels)
    .filter((c) => (c.kind === 'dm' ? name === 'dm' || c.members.some((id) => id !== me && isNamed(users[id], name)) : c.name === name || c.name.startsWith(name)))
    .map((c) => c.id)));
  return (m) => messageMatches(m, lower)
    && people.every((set) => set.has(m.userId)) && places.every((set) => set.has(m.channelId)) && q.has.every((h) => hasIt[h](m))
    && (q.before === undefined || m.ts < q.before) && (q.after === undefined || m.ts >= q.after);
}

/** The filter being typed at the end of the query, for suggestions: "plan from:an" is { key: 'from', part: 'an' }. */
export function openFilter(q: string): { key: 'from' | 'in' | 'has'; part: string; start: number } | null {
  const m = /(^|\s)(from|in|has):([^\s"]*)$/i.exec(q);
  return m ? { key: m[2].toLowerCase() as 'from' | 'in' | 'has', part: m[3].replace(/^[@#]/, '').toLowerCase(), start: m.index + m[1].length } : null;
}
