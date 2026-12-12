// What the sidebar shows, worked out without React: the Company rows (only views Relay really has), how many
// spaces show before "Show N more", the color behind each space icon, and the role line on the user card.
import type { Role } from './types.ts';

export type CompanyRow = 'home' | 'tasks' | 'activity' | 'dms' | 'directory' | 'huddles' | 'saved' | 'calendar' | 'workflows' | 'pipelines' | 'decisions' | 'analytics';

export interface CompanyRowInfo {
  id: CompanyRow;
  label: string;
  icon: string;
  badge: number;
  // A count of something happening now (live huddles), drawn differently from unread counts.
  live?: boolean;
}

export interface CompanyCounts {
  admin: boolean;
  updates: number;
  directMessages: number;
  liveHuddles: number;
  flagged: number;
  // Handoffs waiting for one of your teams to accept (src/pipelines.ts).
  handoffs: number;
  // Open decisions you own that are due today or late (src/decisions.ts).
  decisionsDue: number;
}

/** The Company section, in order. Analytics only for admins, because only they can open the admin console. */
export function companyRows(c: CompanyCounts): CompanyRowInfo[] {
  const rows: CompanyRowInfo[] = [
    { id: 'home', label: 'Overview', icon: 'home', badge: 0 },
    { id: 'tasks', label: 'My tasks', icon: 'checkSquare', badge: 0 },
    { id: 'activity', label: 'Updates', icon: 'inbox', badge: c.updates },
    { id: 'dms', label: 'Messages', icon: 'message', badge: c.directMessages },
    { id: 'directory', label: 'People', icon: 'users', badge: 0 },
    { id: 'huddles', label: 'Huddles', icon: 'headphones', badge: c.liveHuddles, live: true },
    { id: 'calendar', label: 'Calendar', icon: 'calendar', badge: 0 },
    { id: 'saved', label: 'Later', icon: 'bookmark', badge: 0 },
    { id: 'workflows', label: 'Workflows', icon: 'zap', badge: 0 },
    { id: 'pipelines', label: 'Pipelines', icon: 'route', badge: c.handoffs },
    { id: 'decisions', label: 'Decisions', icon: 'gavel', badge: c.decisionsDue },
  ];
  if (c.admin) rows.push({ id: 'analytics', label: 'Analytics', icon: 'chart', badge: c.flagged });
  return rows;
}

export const SPACES_SHOWN = 4;

/** The spaces to draw and how many hide behind "Show N more". A hidden space that is open right now still shows. */
export function visibleSpaceIds(ids: string[], expanded: boolean, current: string | null): { shown: string[]; hidden: number } {
  if (expanded || ids.length <= SPACES_SHOWN) return { shown: ids, hidden: 0 };
  const shown = ids.slice(0, SPACES_SHOWN);
  if (current && ids.includes(current) && !shown.includes(current)) shown.push(current);
  return { shown, hidden: ids.length - shown.length };
}

// Pleasant, distinct hues for space icons; the token mixes keep them readable in light and dark themes.
const SPACE_HUES = [145, 200, 38, 265, 330, 175, 15, 230];

/** A stable hue for a space, so its icon keeps its color across reloads and people. */
export function spaceHue(id: string): number {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return SPACE_HUES[h % SPACE_HUES.length];
}

const ROLE_LINE: Record<Role, string> = { owner: 'Workspace Owner', admin: 'Workspace Admin', member: 'Member', guest: 'Guest' };

// A custom role (src/roles.ts) names itself; otherwise the base role does.
export const roleLine = (role: Role | undefined, customName?: string): string => (role !== 'owner' && customName) || ROLE_LINE[role ?? 'member'];

/** The search hint: ⌘K on Apple keyboards, Ctrl K elsewhere. */
export const searchHint = (platform: string): string => (/mac|iphone|ipad|ipod/i.test(platform) ? '⌘K' : 'Ctrl K');

// A page's name in lists. Untitled pages carry when they were last edited (the time today, the day before
// that), so several of them in one tree can be told apart (UI audit D6).
export function pageLabel(page: { title: string; editedAt: number }, locale?: string, now = Date.now()): string {
  if (page.title.trim()) return page.title;
  if (!page.editedAt) return 'Untitled';
  const at = new Date(page.editedAt);
  const today = at.toDateString() === new Date(now).toDateString();
  return `Untitled · ${today ? at.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }) : at.toLocaleDateString(locale, { day: 'numeric', month: 'short' })}`;
}

type Named = { id: string; name: string; handle?: string; bot?: boolean };

// A person's name in lists. When someone else (bots aside) has the same name, their @handle follows it, so
// two people called Mohit can be told apart (UI audit D5). A name nobody shares stays bare.
export function personLabel(user: Named | undefined, users: Record<string, Named>): string {
  if (!user) return 'Unknown';
  const key = user.name.trim().toLowerCase();
  const shared = Object.values(users).some((u) => u.id !== user.id && !u.bot && u.name.trim().toLowerCase() === key);
  return shared && user.handle ? `${user.name} (@${user.handle})` : user.name;
}
