// What the command palette can do, and the small pure helpers behind it. No React, no storage.

export interface Command {
  id: string;
  label: string;
  hint?: string;
  keywords?: string[];
  group: 'Navigate' | 'Create' | 'Preferences' | 'Admin';
  adminOnly?: boolean;
}

const GROUP_ORDER: Command['group'][] = ['Navigate', 'Create', 'Preferences', 'Admin'];

export const COMMANDS: Command[] = [
  // Places carry the names the sidebar uses (PLACE_NAME in sidebar.ts).
  { id: 'go-pages', label: 'Go to Overview', keywords: ['home', 'pages', 'docs', 'wiki', 'notes'], group: 'Navigate' },
  { id: 'go-tasks', label: 'Go to My tasks', keywords: ['todo', 'due', 'work'], group: 'Navigate' },
  { id: 'go-activity', label: 'Go to Inbox', keywords: ['activity', 'updates', 'mentions', 'notifications', 'reactions'], group: 'Navigate' },
  { id: 'go-threads', label: 'Go to Threads', keywords: ['replies', 'follow', 'conversations'], group: 'Navigate' },
  { id: 'go-dms', label: 'Go to Messages', keywords: ['dm', 'dms', 'direct messages'], group: 'Navigate' },
  { id: 'go-people', label: 'Go to People', keywords: ['directory', 'members', 'team'], group: 'Navigate' },
  { id: 'go-calendar', label: 'Go to Calendar', keywords: ['events', 'schedule', 'meetings'], group: 'Navigate' },
  { id: 'go-huddles', label: 'Go to Huddles', keywords: ['calls', 'audio', 'meetings'], group: 'Navigate' },
  { id: 'go-drafts', label: 'Go to Drafts', keywords: ['unsent', 'scheduled', 'send later'], group: 'Navigate' },
  { id: 'go-saved', label: 'Go to Later', keywords: ['bookmarks', 'saved', 'reminders'], group: 'Navigate' },
  { id: 'go-workflows', label: 'Go to Workflows', keywords: ['automation', 'standup', 'templates'], group: 'Navigate' },
  { id: 'go-pipelines', label: 'Go to Pipelines', keywords: ['handoffs', 'stages', 'work items'], group: 'Navigate' },
  { id: 'go-decisions', label: 'Go to Decisions', keywords: ['decided', 'log'], group: 'Navigate' },
  { id: 'go-library', label: 'Go to Templates', keywords: ['library', 'ready-made pages'], group: 'Navigate' },
  { id: 'go-home', label: 'Go to the open channel', keywords: ['channels', 'chat'], group: 'Navigate' },
  { id: 'new-channel', label: 'Create a channel', keywords: ['new', 'add'], group: 'Create' },
  { id: 'new-dm', label: 'New direct message', keywords: ['dm', 'message', 'chat'], group: 'Create' },
  { id: 'invite-people', label: 'Invite people', keywords: ['add', 'members', 'teammates'], group: 'Create' },
  { id: 'set-status', label: 'Set your status', keywords: ['profile', 'away', 'emoji'], group: 'Preferences' },
  { id: 'toggle-density', label: 'Toggle compact layout', keywords: ['density', 'compact', 'comfortable', 'spacing'], group: 'Preferences' },
  { id: 'theme-dark', label: 'Switch to dark theme', keywords: ['theme', 'night', 'appearance'], group: 'Preferences' },
  { id: 'theme-light', label: 'Switch to light theme', keywords: ['theme', 'day', 'appearance'], group: 'Preferences' },
  { id: 'shortcuts', label: 'Keyboard shortcuts', keywords: ['keys', 'hotkeys', 'help'], group: 'Preferences' },
  { id: 'admin-console', label: 'Open the admin console', keywords: ['admin', 'settings', 'manage'], group: 'Admin', adminOnly: true },
];

const byGroup = (a: Command, b: Command) => GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group);

/** `text` cut around the first match of `needle`, on word edges, so a long message shows why it was found. */
export function snippetAround(text: string, needle: string, max = 110): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= max) return flat;
  const at = needle ? flat.toLowerCase().indexOf(needle.toLowerCase()) : -1;
  // Matches near the start keep the start.
  let from = at > max * 0.6 ? at - Math.floor(max * 0.35) : 0;
  if (from > 0) from = flat.indexOf(' ', from) + 1 || from;
  if (at >= 0 && from > at) from = at;
  const cut = flat.slice(from, from + max);
  const end = from + max < flat.length;
  return `${from > 0 ? '… ' : ''}${end ? cut.replace(/\s\S*$/, '') : cut}${end ? ' …' : ''}`;
}

/** `text` in pieces, the ones that match `needle` marked, for drawing search matches. Joined, they are `text` again. */
export function markParts(text: string, needle: string): { text: string; hit: boolean }[] {
  const low = text.toLowerCase();
  const n = needle.trim().toLowerCase();
  // Lowercasing can change a string's length (İ), and then positions no longer line up.
  if (!n || low.length !== text.length) return text ? [{ text, hit: false }] : [];
  const out: { text: string; hit: boolean }[] = [];
  let at = 0;
  for (let i = low.indexOf(n); i >= 0; i = low.indexOf(n, at)) {
    if (i > at) out.push({ text: text.slice(at, i), hit: false });
    out.push({ text: text.slice(i, i + n.length), hit: true });
    at = i + n.length;
  }
  if (at < text.length) out.push({ text: text.slice(at), hit: false });
  return out;
}

// Empty query: everything this person may run, in group order. Otherwise a case-insensitive substring
// match on the label or a keyword, with label matches first; group order holds within each tier.
export function rankCommands(q: string, cmds: Command[], isAdmin: boolean): Command[] {
  const allowed = cmds.filter((c) => isAdmin || !c.adminOnly).sort(byGroup);
  const needle = q.trim().toLowerCase();
  if (!needle) return allowed;
  const labelHits = allowed.filter((c) => c.label.toLowerCase().includes(needle));
  const keywordHits = allowed.filter((c) => !labelHits.includes(c) && (c.keywords ?? []).some((k) => k.toLowerCase().includes(needle)));
  return [...labelHits, ...keywordHits];
}

export interface Recent {
  id: string;
  ts: number;
}

// Moves `id` to the front with a fresh timestamp, drops its older copy and keeps at most `max`.
export function pushRecent(list: Recent[], id: string, now: number, max = 8): Recent[] {
  return [{ id, ts: now }, ...list.filter((r) => r.id !== id)].slice(0, max);
}

// The kind of a recent entry is the part of its id before the first `:` (`p`, `ch`, `u`, `cmd`).
const recentKind = (id: string): string => (id.includes(':') ? id.slice(0, id.indexOf(':')) : '');

// Keeps at most `perKind` entries of each kind and `max` overall, dropping the oldest (the list is newest first),
// so a burst of one kind never evicts another.
export function trimRecent(list: Recent[], perKind = 12, max = 48): Recent[] {
  const seen = new Map<string, number>();
  const out: Recent[] = [];
  for (const r of list) {
    const k = recentKind(r.id);
    const n = seen.get(k) ?? 0;
    if (n >= perKind) continue;
    seen.set(k, n + 1);
    out.push(r);
    if (out.length >= max) break;
  }
  return out;
}
