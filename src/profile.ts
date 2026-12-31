// What a person says about themselves in a workspace: the banner, a photo, a few lines and links. Plain helpers, so
// the server, the settings and the tests share the same rules.
import type { ProfileLink, User } from './types.ts';

// Drawn by src/components/Banner.tsx. '' is the plain one in the person's own colour.
export const BANNERS = [
  { id: '', label: 'Your colour' },
  { id: 'day', label: 'Working day' },
  { id: 'hills', label: 'Hills' },
  { id: 'tide', label: 'Tide' },
  { id: 'night', label: 'Night shift' },
  { id: 'shapes', label: 'Shapes' },
  { id: 'arcs', label: 'Arcs' },
  { id: 'code', label: 'Code' },
  { id: 'network', label: 'Network' },
  { id: 'leaves', label: 'Leaves' },
  { id: 'notes', label: 'Sticky notes' },
] as const;
export type BannerId = (typeof BANNERS)[number]['id'];

export const PROFILE_LIMITS = { name: 40, title: 80, bio: 200, pronouns: 24, place: 48, links: 3, link: 300, pictureBytes: 3 * 1024 * 1024 } as const;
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

export type ProfileText = Partial<Pick<User, 'bio' | 'pronouns' | 'place' | 'tz' | 'cover'>> & { links?: ProfileLink[] };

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
  return out;
}

export interface ProfileStep { id: 'photo' | 'banner' | 'title' | 'bio' | 'place' | 'links'; label: string; done: boolean }
export const profileSteps = (u: User): ProfileStep[] => [
  { id: 'photo', label: 'Add a photo', done: !!(u.photo?.url || u.avatarUrl) },
  { id: 'banner', label: 'Pick a banner', done: !!u.cover },
  { id: 'title', label: 'Say what you do', done: !!u.title.trim() },
  { id: 'bio', label: 'Write a short bio', done: !!u.bio },
  { id: 'place', label: 'Add where you are', done: !!u.place },
  { id: 'links', label: 'Link your work', done: !!u.links?.length },
];

// "4:05 PM", and how far that is from the reader: "3 h ahead", "same time as you".
export function localTime(tz: string, now: Date, mine?: string): { time: string; gap: string } | null {
  if (!tz || !validZone(tz)) return null;
  const minutes = (zone?: string): number => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(now).map((x) => [x.type, Number(x.value)]));
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) / 60_000;
  };
  const diff = minutes(tz) - minutes(mine);
  const h = Math.abs(diff) / 60;
  return {
    time: new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(now),
    gap: diff === 0 ? 'same time as you' : `${Number.isInteger(h) ? h : h.toFixed(2).replace(/0$/, '')} h ${diff > 0 ? 'ahead of' : 'behind'} you`,
  };
}
