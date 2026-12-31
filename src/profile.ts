// What a person says about themselves in a workspace: the banner, a photo, a few lines and links. Plain helpers, so
// the server, the settings and the tests share the same rules.
import type { ProfileLink, Stint, User } from './types.ts';

// '' is the plain one in the person's own colour. The drawn ones are in src/components/Banner.tsx. The others are pictures
// in public/banners, free for any use: paintings and prints from The Met's Open Access collection (CC0), and photos by NASA.
export type BannerKind = 'drawn' | 'art' | 'space';
export const BANNERS = [
  { id: '', label: 'Your colour', kind: 'drawn' },
  { id: 'day', label: 'Working day', kind: 'drawn' },
  { id: 'hills', label: 'Hills', kind: 'drawn' },
  { id: 'tide', label: 'Tide', kind: 'drawn' },
  { id: 'night', label: 'Night shift', kind: 'drawn' },
  { id: 'shapes', label: 'Shapes', kind: 'drawn' },
  { id: 'arcs', label: 'Arcs', kind: 'drawn' },
  { id: 'code', label: 'Code', kind: 'drawn' },
  { id: 'network', label: 'Network', kind: 'drawn' },
  { id: 'leaves', label: 'Leaves', kind: 'drawn' },
  { id: 'notes', label: 'Sticky notes', kind: 'drawn' },
  { id: 'desert', label: 'Desert', kind: 'drawn' },
  { id: 'metro', label: 'Metro map', kind: 'drawn' },
  { id: 'arcade', label: 'Arcade', kind: 'drawn' },
  { id: 'books', label: 'Bookshelf', kind: 'drawn' },
  { id: 'citrus', label: 'Citrus', kind: 'drawn' },
  { id: 'confetti', label: 'Confetti', kind: 'drawn' },
  { id: 'wave', label: 'The Great Wave', kind: 'art', by: 'Katsushika Hokusai. The Metropolitan Museum of Art' },
  { id: 'fuji', label: 'Storm below Fuji', kind: 'art', by: 'Katsushika Hokusai. The Metropolitan Museum of Art' },
  { id: 'wind', label: 'A gust of wind', kind: 'art', by: 'Katsushika Hokusai, Ejiri in Suruga Province. The Metropolitan Museum of Art' },
  { id: 'cypresses', label: 'Cypresses', kind: 'art', by: 'Vincent van Gogh, Wheat Field with Cypresses. The Metropolitan Museum of Art' },
  { id: 'irises', label: 'Irises', kind: 'art', by: 'Vincent van Gogh. The Metropolitan Museum of Art' },
  { id: 'oxbow', label: 'The Oxbow', kind: 'art', by: 'Thomas Cole. The Metropolitan Museum of Art' },
  { id: 'cliffs', label: 'Cosmic Cliffs', kind: 'space', by: 'NASA, ESA, CSA, STScI (Webb)' },
  { id: 'galaxy', label: 'Milky Way', kind: 'space', by: 'NASA, JPL-Caltech, ESA, CXC, STScI' },
  { id: 'eagle', label: 'Eagle Nebula', kind: 'space', by: 'NASA, JPL-Caltech (WISE)' },
  { id: 'citylights', label: 'City lights', kind: 'space', by: 'NASA, from the space station' },
  { id: 'saturn', label: 'Saturn', kind: 'space', by: 'NASA, JPL-Caltech, Space Science Institute (Cassini)' },
  { id: 'sunrise', label: 'Orbital sunrise', kind: 'space', by: 'NASA, from the space station' },
] as const satisfies readonly { id: string; label: string; kind: BannerKind; by?: string }[];
export type BannerId = (typeof BANNERS)[number]['id'];

export const PROFILE_LIMITS = { name: 40, title: 80, bio: 200, pronouns: 24, place: 48, links: 3, link: 300, work: 4, study: 3, stint: 60, skills: 12, skill: 28, pictureBytes: 3 * 1024 * 1024 } as const;
// The size a picture is cut to in the browser before it is sent.
export const PICTURES = { cover: { w: 1600, h: 400 }, photo: { w: 512, h: 512 } } as const;
export type PictureKind = keyof typeof PICTURES;

const line = (v: unknown, max: number): string | undefined => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : undefined);

export function validZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

// An address someone typed, with https:// added when they left it out; '' when it can't be one.
export function cleanLink(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const text = raw.trim();
  if (!text || text.length > PROFILE_LIMITS.link || /\s/.test(text)) return '';
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(text) && !/^[\w.-]+:\d/.test(text) ? text : `https://${text}`);
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.hostname.includes('.') && !url.username && !url.password ? url.href : '';
  } catch {
    return '';
  }
}

const SITES: Record<string, string> = { 'github.com': 'GitHub', 'linkedin.com': 'LinkedIn', 'x.com': 'X', 'twitter.com': 'X', 'instagram.com': 'Instagram', 'youtube.com': 'YouTube', 'medium.com': 'Medium', 'dribbble.com': 'Dribbble', 'behance.net': 'Behance', 'huggingface.co': 'Hugging Face', 'kaggle.com': 'Kaggle', 'gitlab.com': 'GitLab' };
// "GitHub" for a profile there, otherwise the site's own address.
export function linkName(href: string): string {
  try {
    const host = new URL(href).hostname.replace(/^www\./, '');
    return SITES[host] ?? SITES[host.split('.').slice(-2).join('.')] ?? host;
  } catch {
    return href;
  }
}

export const FIRST_YEAR = 1960;
const year = (v: unknown, top: number): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= FIRST_YEAR && v <= top ? v : null);

// Jobs or courses that say something, the running ones first, then the latest.
export function cleanStints(raw: unknown, max: number, now = new Date()): Stint[] {
  const top = now.getFullYear() + 10;
  return (Array.isArray(raw) ? raw.slice(0, 20) : [])
    .flatMap((r): Stint[] => {
      const s = (r && typeof r === 'object' ? r : {}) as Record<string, unknown>;
      const what = line(s.what, PROFILE_LIMITS.stint) ?? '';
      const where = line(s.where, PROFILE_LIMITS.stint) ?? '';
      const from = year(s.from, top);
      if ((!what && !where) || from === null) return [];
      const to = year(s.to, top);
      return [{ what, where, from, to: to === null ? null : Math.max(from, to) }];
    })
    .sort((a, b) => (b.to ?? Infinity) === (a.to ?? Infinity) ? b.from - a.from : (b.to ?? Infinity) > (a.to ?? Infinity) ? 1 : -1)
    .slice(0, max);
}

// Each once, whatever the capitals, as first written.
export function cleanSkills(raw: unknown): string[] {
  const seen = new Map<string, string>();
  for (const v of Array.isArray(raw) ? raw.slice(0, 60) : []) {
    const s = line(v, PROFILE_LIMITS.skill);
    if (s && !seen.has(s.toLowerCase())) seen.set(s.toLowerCase(), s);
  }
  return [...seen.values()].slice(0, PROFILE_LIMITS.skills);
}

export const yearsOf = (s: Stint): string => (s.to === s.from ? `${s.from}` : `${s.from} to ${s.to ?? 'now'}`);

// Teammates who list a skill too.
export const alsoKnow = (skill: string, users: Record<string, User>, except: string): User[] => Object.values(users)
  .filter((u) => u.id !== except && !u.bot && !u.inactive && u.skills?.some((s) => s.toLowerCase() === skill.toLowerCase()))
  .sort((a, b) => a.name.localeCompare(b.name));

// What teammates call their skills, the most common first: picking one of these keeps a team to the same words.
export function skillIdeas(users: Record<string, User>, have: string[], typed = '', max = 6): string[] {
  const mine = new Set(have.map((s) => s.toLowerCase()));
  const count = new Map<string, { name: string; n: number }>();
  for (const u of Object.values(users)) for (const s of u.skills ?? []) {
    const k = s.toLowerCase();
    if (mine.has(k) || !k.includes(typed.trim().toLowerCase())) continue;
    count.set(k, { name: count.get(k)?.name ?? s, n: (count.get(k)?.n ?? 0) + 1 });
  }
  return [...count.values()].sort((a, b) => b.n - a.n || a.name.localeCompare(b.name)).slice(0, max).map((c) => c.name);
}

export type ProfileText = Partial<Pick<User, 'bio' | 'pronouns' | 'place' | 'tz' | 'cover' | 'work' | 'study' | 'skills'>> & { links?: ProfileLink[] };

// The parts of a change that may be stored. A field that wasn't sent stays as it is. A cover is only ever one of ours
// here: a picture comes as an upload, so nobody can point other people's browsers at an address of their choosing.
export function cleanProfile(ev: Record<string, unknown>): ProfileText {
  const out: ProfileText = {};
  const bio = typeof ev.bio === 'string' ? ev.bio.replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim().slice(0, PROFILE_LIMITS.bio) : undefined;
  if (bio !== undefined) out.bio = bio;
  const pronouns = line(ev.pronouns, PROFILE_LIMITS.pronouns);
  if (pronouns !== undefined) out.pronouns = pronouns;
  const place = line(ev.place, PROFILE_LIMITS.place);
  if (place !== undefined) out.place = place;
  if (typeof ev.tz === 'string' && ev.tz.length <= 64 && (!ev.tz || validZone(ev.tz))) out.tz = ev.tz;
  if (typeof ev.cover === 'string' && (ev.cover === '' || BANNERS.some((b) => b.id && ev.cover === `preset:${b.id}`))) out.cover = ev.cover;
  if (Array.isArray(ev.links)) out.links = [...new Set(ev.links.slice(0, 10).map(cleanLink).filter(Boolean))].slice(0, PROFILE_LIMITS.links).map((href) => ({ href }));
  if (Array.isArray(ev.work)) out.work = cleanStints(ev.work, PROFILE_LIMITS.work);
  if (Array.isArray(ev.study)) out.study = cleanStints(ev.study, PROFILE_LIMITS.study);
  if (Array.isArray(ev.skills)) out.skills = cleanSkills(ev.skills);
  return out;
}

export interface ProfileStep { id: 'photo' | 'banner' | 'title' | 'bio' | 'work' | 'skills' | 'place' | 'links'; label: string; done: boolean }
export const profileSteps = (u: User): ProfileStep[] => [
  { id: 'photo', label: 'Add a photo', done: !!(u.photo?.url || u.avatarUrl) },
  { id: 'banner', label: 'Pick a banner', done: !!u.cover },
  { id: 'title', label: 'Say what you do', done: !!u.title.trim() },
  { id: 'bio', label: 'Write a short bio', done: !!u.bio },
  { id: 'work', label: 'Add your experience', done: !!u.work?.length },
  { id: 'skills', label: 'List your skills', done: !!u.skills?.length },
  { id: 'place', label: 'Add where you are', done: !!u.place },
  { id: 'links', label: 'Link your work', done: !!u.links?.length },
];

// "4:05 PM", and how far that is from the reader: "3 h ahead", "same time as you".
export function localTime(tz: string, now: Date, mine?: string, clock: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit' }): { time: string; gap: string } | null {
  if (!tz || !validZone(tz)) return null;
  const minutes = (zone?: string): number => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(now).map((x) => [x.type, Number(x.value)]));
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) / 60_000;
  };
  const diff = minutes(tz) - minutes(mine);
  const h = Math.abs(diff) / 60;
  return {
    time: new Intl.DateTimeFormat('en-US', { timeZone: tz, ...clock }).format(now),
    gap: diff === 0 ? 'same time as you' : `${Number.isInteger(h) ? h : h.toFixed(2).replace(/0$/, '')} h ${diff > 0 ? 'ahead of' : 'behind'} you`,
  };
}
