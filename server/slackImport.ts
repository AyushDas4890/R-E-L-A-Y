// Bringing a Slack export into a workspace. The browser opens the zip and sends people, channels and messages in
// batches (src/slackImport.ts); this decides what may be written where. Imported messages have ids that start with
// "slack-", so importing the same export again adds only what is new, and the page can say where they came from.
import { randomUUID } from 'node:crypto';
import { channelSlug } from '../src/channelName.ts';
import { plainCallOuts } from '../src/callouts.ts';
import { IMPORT_LIMITS, type SlackBatchMessage, type SlackChannel, type SlackPerson } from '../src/slackImport.ts';
import type { Channel, Message, User, UserPrefs } from '../src/types.ts';
import { cleanPrefs, withRead } from './prefs.ts';
import { emailKey } from './auth.ts';

export interface ImportDeps {
  db: { users: Record<string, User>; channels: Record<string, Channel>; messages: Message[]; prefs: Record<string, UserPrefs>; settings: { retentionDays: number } };
  color: (n: number) => string;
  maxChannels: number;
  // Whether the importer may open this channel: a name that matches one they can't see must not write into it.
  canSee: (ch: Channel, userId: string) => boolean;
}

interface Session { users: Map<string, string>; channels: Map<string, string>; ids: Set<string>; count: number; touched: Set<string> }
const ID = /^[A-Za-z0-9]{1,24}$/;
const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const list = <T>(v: unknown, max: number): T[] => (Array.isArray(v) ? v.slice(0, max).filter((x) => !!x && typeof x === 'object') : []);
const isImported = (m: Message): boolean => m.id.startsWith('slack-');

export function createSlackImport({ db, color, maxChannels, canSee }: ImportDeps) {
  const sessions = new Map<string, Session>();

  function personFor(p: SlackPerson): string {
    const email = str(p.email, 200).includes('@') ? emailKey(str(p.email, 200)) : '';
    if (email) {
      const here = Object.values(db.users).find((u) => !u.bot && !u.inactive && u.email && emailKey(u.email) === email);
      if (here) return here.id;
    }
    const id = `slack-${p.id}`;
    // Someone who can't sign in: a name on messages until a person with that (confirmed) email joins.
    const was = db.users[id];
    db.users[id] = {
      id, name: str(p.name, 40) || 'Slack member', color: was?.color ?? color(Object.keys(db.users).length), title: str(p.title, 80), status: { emoji: '', text: '' },
      role: 'member', inactive: true, imported: { channels: was?.imported?.channels ?? [], ...(email ? { email } : {}) },
    };
    return id;
  }

  function channelFor(c: SlackChannel, s: Session, importer: string, now: number): string | null {
    const slug = channelSlug(str(c.name, 80)) || 'slack-channel';
    const named = (name: string) => Object.values(db.channels).find((x) => x.kind !== 'dm' && x.name === name);
    const kind = c.private === true ? 'private' : 'public';
    // The same name is the same channel, when it is as open as the one in Slack. Otherwise what was private there would
    // become public here, or the other way round.
    const fits = (x: Channel | undefined) => !!x && x.kind === kind && !x.archived && !x.roles?.length && canSee(x, importer) && (kind === 'public' || x.members.includes(importer));
    let ch = named(slug);
    for (let n = 1; ch && !fits(ch); n += 1) ch = named(channelSlug(`${slug.slice(0, 32)}-slack${n > 1 ? n : ''}`)) ?? undefined;
    if (!ch) {
      if (Object.values(db.channels).filter((x) => x.kind !== 'dm').length >= maxChannels) return null;
      let name = slug;
      for (let n = 1; named(name); n += 1) name = `${slug.slice(0, 32)}-slack${n > 1 ? n : ''}`;
      ch = { id: randomUUID(), name, topic: str(c.topic, 250), kind, members: [importer], createdAt: now, createdBy: importer };
      db.channels[ch.id] = ch;
    }
    for (const slackId of Array.isArray(c.members) ? c.members.slice(0, 5000) : []) {
      const uid = s.users.get(String(slackId));
      if (!uid) continue;
      const u = db.users[uid];
      if (u.imported) {
        if (!u.imported.channels.includes(ch.id)) u.imported.channels.push(ch.id);
      } else if (!ch.members.includes(uid) && u.role !== 'guest') ch.members.push(uid);
    }
    s.touched.add(ch.id);
    return ch.id;
  }

  /** The first step: who and which channels. Returns how many of each were understood. */
  function start(importer: string, people: unknown, channels: unknown, now: number): { people: number; channels: number } | string {
    const s: Session = { users: new Map(), channels: new Map(), ids: new Set(db.messages.filter(isImported).map((m) => m.id)), count: 0, touched: new Set() };
    s.count = s.ids.size;
    for (const p of list<SlackPerson>(people, IMPORT_LIMITS.people)) if (ID.test(p.id)) s.users.set(p.id, personFor(p));
    for (const c of list<SlackChannel>(channels, IMPORT_LIMITS.channels)) {
      const id = ID.test(c.id) ? channelFor(c, s, importer, now) : null;
      if (id) s.channels.set(c.id, id);
    }
    if (!s.channels.size) return 'There are no channels to import in that file.';
    sessions.set(importer, s);
    return { people: s.users.size, channels: s.channels.size };
  }

  /** One batch of one channel's messages. Returns how many were new. */
  function add(importer: string, slackChannel: unknown, messages: unknown, now: number): number | string {
    const s = sessions.get(importer);
    const channelId = typeof slackChannel === 'string' ? s?.channels.get(slackChannel) : undefined;
    if (!s || !channelId || !db.channels[channelId]) return 'That import was interrupted. Start it again: what came in already is not added twice.';
    const oldest = db.settings.retentionDays > 0 ? now - db.settings.retentionDays * 86_400_000 : 0;
    const idOf = (ts: string) => `slack-${slackChannel}-${ts}`;
    let added = 0;
    for (const raw of list<SlackBatchMessage>(messages, IMPORT_LIMITS.batch)) {
      if (s.count >= IMPORT_LIMITS.messages) break;
      const ts = str(raw.ts, 24);
      const at = Math.floor(Number(ts) * 1000);
      const userId = s.users.get(String(raw.user));
      if (!/^\d{9,11}\.\d{1,6}$/.test(ts) || at > now || at < oldest || !userId || s.ids.has(idOf(ts))) continue;
      // People named in the text by their Slack id.
      const text = plainCallOuts(str(raw.text, 8000).replace(/<@([A-Za-z0-9]{1,24})>/g, (_, id: string) => (s.users.has(id) ? `<@${s.users.get(id)}>` : '@someone')));
      if (!text) continue;
      const parent = typeof raw.thread === 'string' && raw.thread !== ts ? idOf(raw.thread) : undefined;
      const reactions: Record<string, string[]> = Object.fromEntries(list<{ emoji: string; users: string[] }>(raw.reactions, 30)
        .filter((r) => typeof r.emoji === 'string' && r.emoji.length > 0 && r.emoji.length <= 16 && Array.isArray(r.users))
        .map((r) => [r.emoji, [...new Set(r.users.slice(0, 500).map((u) => s.users.get(String(u))).filter((u): u is string => !!u))]] as [string, string[]])
        .filter(([, who]) => who.length > 0));
      db.messages.push({ id: idOf(ts), channelId, userId, text, ts: at, reactions, ...(parent && s.ids.has(parent) ? { threadId: parent } : {}), ...(raw.edited === true ? { edited: true } : {}) });
      s.ids.add(idOf(ts));
      s.count += 1;
      added += 1;
    }
    return added;
  }

  /** The end: messages in order of time, and nobody finds years of history marked as unread. */
  function finish(importer: string, now: number): { channels: string[] } | null {
    const s = sessions.get(importer);
    if (!s) return null;
    sessions.delete(importer);
    // In place: other parts of the server hold this same list only for the length of one event.
    db.messages.sort((a, b) => a.ts - b.ts);
    for (const u of Object.values(db.users)) {
      if (u.bot || u.inactive) continue;
      let prefs = cleanPrefs(db.prefs[u.id]);
      for (const id of s.touched) if (prefs.lastRead[id] === undefined) prefs = withRead(prefs, id, now);
      db.prefs[u.id] = prefs;
    }
    return { channels: [...s.touched] };
  }

  /** Someone joined with the (confirmed) email of a person from an import: what that person wrote becomes theirs. */
  function claim(userId: string, email: string | null): string[] {
    if (!email) return [];
    const joined: string[] = [];
    for (const ghost of Object.values(db.users).filter((u) => u.imported?.email === emailKey(email))) {
      const mention = `<@${ghost.id}>`;
      for (const m of db.messages) {
        if (!isImported(m)) continue;
        if (m.userId === ghost.id) m.userId = userId;
        if (m.text.includes(mention)) m.text = m.text.replaceAll(mention, `<@${userId}>`);
        for (const [emoji, who] of Object.entries(m.reactions)) if (who.includes(ghost.id)) m.reactions[emoji] = [...new Set(who.map((u) => (u === ghost.id ? userId : u)))];
      }
      for (const id of ghost.imported!.channels) {
        const ch = db.channels[id];
        if (!ch || ch.archived || ch.members.includes(userId)) continue;
        ch.members.push(userId);
        joined.push(id);
      }
      delete db.users[ghost.id];
    }
    return joined;
  }

  return { start, add, finish, claim };
}
