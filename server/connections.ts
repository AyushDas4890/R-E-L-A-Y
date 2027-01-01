// Connections between people, across every workspace: requests, answers, blocks, and who may DM whom. Pure: the
// caller owns the people document and saves it. See docs/specs/2026-12-teams-connections-roles.md, section 3.
import type { ConnectionsState, PersonHit, PersonState } from '../src/types.ts';

export interface Connection { id: string; from: string; to: string; status: 'pending' | 'accepted'; at: number; answeredAt?: number }
export interface Block { by: string; who: string; at: number }
export interface Profile {
  id: string;
  name: string;
  handle: string;
  // Lowercased, for exact-match search only. Never sent to anyone else.
  emailKey?: string;
  avatarUrl?: string;
  onboarded?: number;
  seen: number;
}
export interface PeopleDoc {
  profiles: Record<string, Profile>;
  connections: Connection[];
  blocks: Block[];
  // When existing DM pairs were turned into connections (once).
  migratedDMs?: number;
}

export const emptyPeople = (): PeopleDoc => ({ profiles: {}, connections: [], blocks: [] });
export const MAX_OPEN_REQUESTS = 50;

// A stored document as this module wants it: unknown rows dropped, profiles keyed safely.
export function cleanPeople(raw: unknown): PeopleDoc {
  const d = (raw && typeof raw === 'object' ? raw : {}) as Partial<PeopleDoc>;
  const profiles: Record<string, Profile> = Object.create(null);
  for (const p of Object.values(d.profiles && typeof d.profiles === 'object' ? d.profiles : {})) {
    if (p && typeof p.id === 'string' && typeof p.handle === 'string') profiles[p.id] = p;
  }
  const str = (v: unknown) => typeof v === 'string' && v.length > 0;
  return {
    profiles,
    connections: (Array.isArray(d.connections) ? d.connections : []).filter((c) => c && str(c.id) && str(c.from) && str(c.to) && (c.status === 'pending' || c.status === 'accepted')),
    blocks: (Array.isArray(d.blocks) ? d.blocks : []).filter((b) => b && str(b.by) && str(b.who)),
    migratedDMs: typeof d.migratedDMs === 'number' ? d.migratedDMs : undefined,
  };
}

const pair = (c: Connection, a: string, b: string) => (c.from === a && c.to === b) || (c.from === b && c.to === a);
export const between = (doc: PeopleDoc, a: string, b: string): Connection | undefined => doc.connections.find((c) => pair(c, a, b));
export const blocked = (doc: PeopleDoc, a: string, b: string): boolean => doc.blocks.some((x) => (x.by === a && x.who === b) || (x.by === b && x.who === a));
export const connected = (doc: PeopleDoc, a: string, b: string): boolean => between(doc, a, b)?.status === 'accepted' && !blocked(doc, a, b);

export type Result = { ok: true; connection?: Connection; notify?: string } | { ok: false; message: string };
const fail = (message: string): Result => ({ ok: false, message });

// Asking to connect. Asking someone who already asked you accepts their request: nobody waits on a request
// both people have made.
export function request(doc: PeopleDoc, from: string, to: string, id: string, now: number): Result {
  if (from === to) return fail('You can’t connect with yourself.');
  if (!doc.profiles[to]) return fail('That person isn’t on Relay.');
  if (blocked(doc, from, to)) return fail('You can’t connect with this person.');
  const existing = between(doc, from, to);
  if (existing?.status === 'accepted') return fail('You’re already connected.');
  if (existing?.from === from) return fail('Your request is already waiting for an answer.');
  if (existing) {
    existing.status = 'accepted';
    existing.answeredAt = now;
    return { ok: true, connection: existing, notify: existing.from };
  }
  if (doc.connections.filter((c) => c.from === from && c.status === 'pending').length >= MAX_OPEN_REQUESTS) return fail(`You have ${MAX_OPEN_REQUESTS} requests waiting. Withdraw some first.`);
  const c: Connection = { id, from, to, status: 'pending', at: now };
  doc.connections.push(c);
  return { ok: true, connection: c, notify: to };
}

// Only the person asked may answer. Declining removes the request without telling the sender.
export function answer(doc: PeopleDoc, userId: string, id: string, accept: boolean, now: number): Result {
  const c = doc.connections.find((x) => x.id === id);
  if (!c || c.status !== 'pending' || c.to !== userId) return fail('That request is no longer open.');
  if (!accept) {
    doc.connections = doc.connections.filter((x) => x !== c);
    return { ok: true };
  }
  c.status = 'accepted';
  c.answeredAt = now;
  return { ok: true, connection: c, notify: c.from };
}

export function withdraw(doc: PeopleDoc, userId: string, id: string): Result {
  const c = doc.connections.find((x) => x.id === id);
  if (!c || c.status !== 'pending' || c.from !== userId) return fail('That request is no longer open.');
  doc.connections = doc.connections.filter((x) => x !== c);
  return { ok: true };
}

export function remove(doc: PeopleDoc, userId: string, other: string): Result {
  const c = between(doc, userId, other);
  if (!c || c.status !== 'accepted') return fail('You aren’t connected.');
  doc.connections = doc.connections.filter((x) => x !== c);
  return { ok: true };
}

// Blocking ends any connection or request between the two, and stops new ones from either side.
export function setBlock(doc: PeopleDoc, by: string, who: string, on: boolean, now: number): Result {
  if (by === who) return fail('You can’t block yourself.');
  doc.blocks = doc.blocks.filter((b) => !(b.by === by && b.who === who));
  if (on) {
    doc.blocks.push({ by, who, at: now });
    doc.connections = doc.connections.filter((c) => !pair(c, by, who));
  }
  return { ok: true };
}

// The DM rule: yourself and the bot always; teammates (src/connect.ts) and accepted connections, with "DM members"
// in this workspace, no information barrier between you, and nobody blocked.
export function mayDM(doc: PeopleDoc, a: string, b: string, opts: { bot: string; canDM: boolean; barred: boolean; teammates?: boolean }): { ok: true } | { ok: false; message: string } {
  if (a === b || b === opts.bot) return { ok: true };
  if (opts.barred) return { ok: false, message: 'An information barrier blocks DMs with this person.' };
  if (!opts.canDM) return { ok: false, message: 'Your role in this workspace can’t send direct messages.' };
  if (blocked(doc, a, b)) return { ok: false, message: 'You can’t message this person.' };
  if (!opts.teammates && !connected(doc, a, b)) return { ok: false, message: 'Connect with this person first: DMs open once they accept your request.' };
  return { ok: true };
}

export const GROUP_DM_MAX = 8;

// A group DM (3 to 8 people). To start one, the starter must be able to message everyone in it. To start one or
// post in it, nobody in it may have blocked, or be barred from, anyone else in it, and the poster's role must
// allow direct messages. Removing a connection later does not throw anyone out: the group keeps its history.
export function mayGroupDM(
  doc: PeopleDoc, from: string, members: string[],
  opts: { creating: boolean; canDM: boolean; barred: (a: string, b: string) => boolean; teammates?: (a: string, b: string) => boolean },
): { ok: true } | { ok: false; message: string } {
  const all = [...new Set(members)];
  // Three to start one; a group whose people have since left the workspace keeps working for the rest.
  if (opts.creating && all.length < 3) return { ok: false, message: 'A group needs at least three people.' };
  if (all.length > GROUP_DM_MAX) return { ok: false, message: `A group can have up to ${GROUP_DM_MAX} people.` };
  if (!all.includes(from)) return { ok: false, message: 'You aren’t in this group.' };
  if (!opts.canDM) return { ok: false, message: 'Your role in this workspace can’t send direct messages.' };
  for (const a of all) {
    for (const b of all) {
      if (a >= b) continue;
      if (opts.barred(a, b)) return { ok: false, message: 'An information barrier separates people in this group.' };
      if (blocked(doc, a, b)) return { ok: false, message: 'Someone in this group has blocked someone else in it.' };
    }
  }
  if (opts.creating) {
    const stranger = all.find((u) => u !== from && !opts.teammates?.(from, u) && !connected(doc, from, u));
    if (stranger) return { ok: false, message: 'Connect with everyone first: one of them isn’t someone you can message yet.' };
  }
  return { ok: true };
}

export function stateOf(doc: PeopleDoc, me: string, other: string): PersonState {
  const c = between(doc, me, other);
  if (!c) return 'none';
  if (c.status === 'accepted') return 'connected';
  return c.from === me ? 'outgoing' : 'incoming';
}

export const hitOf = (doc: PeopleDoc, me: string, p: Profile): PersonHit => ({ id: p.id, name: p.name, handle: p.handle, avatarUrl: p.avatarUrl, state: stateOf(doc, me, p.id) });

// Finding people: by @handle or name (start of any word), or by a whole email address. A partial email finds
// nobody, so addresses can't be fished for. Blocked people, either way, never show.
export function search(doc: PeopleDoc, me: string, q: string, hidden: Set<string>, limit = 20): PersonHit[] {
  const query = q.trim().toLowerCase();
  if (!query) return [];
  const isEmail = query.includes('@') && !query.startsWith('@');
  const handle = query.replace(/^@/, '');
  const scored: { p: Profile; score: number }[] = [];
  for (const p of Object.values(doc.profiles)) {
    if (p.id === me || hidden.has(p.id) || blocked(doc, me, p.id)) continue;
    let score = 0;
    if (isEmail) score = p.emailKey === query ? 4 : 0;
    else if (p.handle === handle) score = 3;
    else if (p.handle.startsWith(handle)) score = 2;
    else if (!query.startsWith('@') && p.name.toLowerCase().split(/\s+/).some((w) => w.startsWith(query))) score = 1;
    if (score) scored.push({ p, score });
  }
  return scored.sort((x, y) => y.score - x.score || x.p.name.localeCompare(y.p.name)).slice(0, limit).map(({ p }) => hitOf(doc, me, p));
}

// The pairs that already share a DM with messages in it become connections, once, so no conversation that was
// going on goes quiet when the rule starts. Returns how many were added.
export function connectExistingDMs(doc: PeopleDoc, pairs: [string, string][], newId: () => string, now: number): number {
  let added = 0;
  for (const [a, b] of pairs) {
    if (a === b || between(doc, a, b) || blocked(doc, a, b)) continue;
    doc.connections.push({ id: newId(), from: a, to: b, status: 'accepted', at: now, answeredAt: now });
    added += 1;
  }
  doc.migratedDMs = now;
  return added;
}

// Everything the Connections page shows for one person. Requests and blocks name people by their profile only.
export function connectionsFor(doc: PeopleDoc, me: string): ConnectionsState {
  const hit = (id: string): PersonHit => {
    const p = doc.profiles[id];
    return p ? hitOf(doc, me, p) : { id, name: 'Someone', handle: '', state: stateOf(doc, me, id) };
  };
  const mine = doc.connections.filter((c) => c.from === me || c.to === me);
  const other = (c: Connection) => (c.from === me ? c.to : c.from);
  const byName = (a: PersonHit, b: PersonHit) => a.name.localeCompare(b.name);
  const profile = doc.profiles[me];
  return {
    connected: mine.filter((c) => c.status === 'accepted').map((c) => hit(other(c))).sort(byName),
    incoming: mine.filter((c) => c.status === 'pending' && c.to === me).map((c) => ({ id: c.id, person: hit(c.from), at: c.at })),
    outgoing: mine.filter((c) => c.status === 'pending' && c.from === me).map((c) => ({ id: c.id, person: hit(c.to), at: c.at })),
    blocked: doc.blocks.filter((b) => b.by === me).map((b) => hit(b.who)).sort(byName),
    me: { id: me, handle: profile?.handle ?? '', onboarded: profile?.onboarded ?? 0 },
  };
}
