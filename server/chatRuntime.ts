// The chat features that sit around a message: forwarding, links to it, threads someone follows, marking unread,
// polls, a workspace's own emoji and archiving a channel. The server decides each one; the page only asks.
// See docs/specs/2026-12-competitor-gaps.md.
import { randomUUID } from 'node:crypto';
import { emojiName, EMOJI_TYPES, MAX_EMOJI, MAX_EMOJI_BYTES, type CustomEmoji } from '../src/customEmoji.ts';
import { cleanPoll, myVotes, tally, vote, type Votes } from '../src/polls.ts';
import { threadsOf } from '../src/threads.ts';
import type { Permission } from '../src/roles.ts';
import type { Channel, ClientEvent, FileAttachment, ForwardNote, Message, ServerEvent, User, UserGroup, UserPrefs } from '../src/types.ts';
import { cleanUpload, decodeDataUrl } from './files.ts';
import { fromMessage } from './history.ts';
import { cleanPrefs, withThread, withUnread } from './prefs.ts';

export interface ChatDeps {
  db: {
    users: Record<string, User>;
    channels: Record<string, Channel>;
    messages: Message[];
    groups: UserGroup[];
    prefs: Record<string, UserPrefs>;
    votes: Record<string, Votes>;
    emoji: CustomEmoji[];
    meta: { threadsAt?: number };
  };
  canSee: (ch: Channel, userId: string) => boolean;
  mayPost: (ch: Channel, userId: string) => boolean;
  allowed: (userId: string, perm: Permission) => boolean;
  post: (channelId: string, userId: string, text: string, extra: Partial<Message>) => Message | null;
  system: (channelId: string, text: string) => void;
  threadIn: (channelId: string, threadId: unknown) => string | undefined;
  toChannel: (ch: Channel, ev: ServerEvent) => void;
  toUser: (userId: string, ev: ServerEvent) => void;
  toAll: (ev: ServerEvent) => void;
  setPrefs: (userId: string, next: UserPrefs) => void;
  offload: (file: FileAttachment) => Promise<FileAttachment>;
  leaveCalls: (channelId: string) => void;
  audit: (actor: string, action: string, detail: string) => void;
  // Keeps a copy for a legal hold before a message changes.
  preserve: (m: Message) => void;
  persist: () => void;
}

const MAX_THREADS = 60;
const REPLIES_SHOWN = 3;
// A thread longer than this opens at its newest replies.
const MAX_REPLIES = 1000;
const EVENTS = new Set<string>(['forward', 'openMessage', 'openThread', 'peekMessage', 'threads', 'threadFollow', 'threadRead', 'markUnread', 'pollCreate', 'vote', 'pollClose', 'emojiAdd', 'emojiRemove', 'archive']);
// What an archived channel no longer takes. Posting is refused by canPost.
const FROZEN = new Set<string>(['canvas', 'listItem', 'react', 'pin', 'join', 'addMember', 'channelEdit', 'channelPolicy', 'channelRoles', 'edit', 'fileSummary', 'vote', 'pollClose', 'decision']);

// These name a message; which channel that is in is for the server to look up, never for the page to say.
const BY_MESSAGE = new Set<string>(['react', 'pin', 'edit', 'fileSummary', 'vote', 'pollClose']);

export function createChat(deps: ChatDeps) {
  const { db } = deps;
  const channelOf = (id: unknown): Channel | undefined => (typeof id === 'string' && Object.hasOwn(db.channels, id) ? db.channels[id] : undefined);
  // A message this person can open, with its channel.
  function seen(id: unknown, userId: string): { m: Message; ch: Channel } | null {
    const m = typeof id === 'string' ? db.messages.find((x) => x.id === id) : undefined;
    const ch = m && channelOf(m.channelId);
    return m && ch && deps.canSee(ch, userId) ? { m, ch } : null;
  }
  const since = () => db.meta.threadsAt ?? 0;
  const votesFor = (messages: Message[], userId: string): Record<string, string[]> => {
    const out: Record<string, string[]> = {};
    for (const m of messages) {
      const mine = m.poll ? myVotes(db.votes[m.id], userId) : [];
      if (mine.length) out[m.id] = mine;
    }
    return out;
  };

  function threadsFor(userId: string): Extract<ServerEvent, { t: 'threads' }> {
    const visible = db.messages.filter((m) => { const ch = channelOf(m.channelId); return !!ch && !ch.archived && deps.canSee(ch, userId); });
    const list = threadsOf(visible, userId, cleanPrefs(db.prefs[userId]).threads, db.groups, since()).slice(0, MAX_THREADS);
    return { t: 'threads', threads: list.map((x) => ({ parent: x.parent, replies: x.replies.slice(-REPLIES_SHOWN), count: x.replies.length, unread: x.unread })) };
  }

  // Everyone who can read `to` must already be able to open `from`: a forward never shows someone a message they
  // could not see. `reader` is asked too, as they may see less than the rest.
  function openToReaders(from: Channel, to: Channel, reader: string): boolean {
    const readers = Object.values(db.users).filter((u) => !u.bot && !u.inactive && deps.canSee(to, u.id)).map((u) => u.id);
    return [reader, ...readers].every((u) => deps.canSee(from, u));
  }

  // Messages were deleted: their votes go, and so do the copies that were forwarded elsewhere.
  function removed(gone: Message[]): void {
    const ids = new Set(gone.map((m) => m.id));
    for (const id of ids) delete db.votes[id];
    for (const m of db.messages) {
      if (!m.forwarded || m.forwarded.gone) continue;
      const gone = ids.has(m.forwarded.id);
      if (!gone && !(m.forwarded.note && ids.has(m.forwarded.note.id))) continue;
      deps.preserve(m);
      const { note, ...kept } = m.forwarded;
      if (!gone) m.forwarded = kept;
      else m.forwarded = { ...(note && !ids.has(note.id) ? { note } : {}), id: m.forwarded.id, channelId: m.forwarded.channelId, userId: m.forwarded.userId, ts: m.forwarded.ts, text: '', gone: true };
      const ch = channelOf(m.channelId);
      if (ch) deps.toChannel(ch, { t: 'message', message: m });
    }
  }

  // Someone's account was erased: their votes go, and copies of their messages lose the name.
  function forget(userId: string, ghost: string): void {
    for (const m of db.messages) {
      if (m.forwarded?.userId === userId) m.forwarded.userId = ghost;
      if (m.forwarded?.note?.userId === userId) m.forwarded.note.userId = ghost;
      const votes = m.poll && db.votes[m.id];
      if (!m.poll || !votes || !Object.values(votes).some((who) => who.includes(userId))) continue;
      db.votes[m.id] = Object.fromEntries(Object.entries(votes).map(([o, who]) => [o, who.filter((u) => u !== userId)]));
      m.poll = tally(m.poll, db.votes[m.id]);
    }
    for (const e of db.emoji) if (e.by === userId) e.by = ghost;
  }

  /** Why an event can't go ahead because its channel is archived, or null. */
  function frozen(ev: ClientEvent, userId: string): string | null {
    const e = ev as { t: string; channelId?: unknown; id?: unknown; messageId?: unknown; action?: unknown };
    if (!FROZEN.has(e.t) && !(e.t === 'huddle' && e.action === 'join')) return null;
    const about = BY_MESSAGE.has(e.t) ? e.id : e.t === 'decision' && typeof e.messageId === 'string' ? e.messageId : undefined;
    const ch = !BY_MESSAGE.has(e.t) && about === undefined ? channelOf(e.channelId) : channelOf(db.messages.find((m) => m.id === about)?.channelId);
    // Someone who can't see it hears nothing about it here; the event itself is refused further on.
    return ch?.archived && deps.canSee(ch, userId) ? `#${ch.name} is archived. Bring it back to change anything in it.` : null;
  }

  /** Handles one event. Returns false for events that aren't chat's; a string is a message for the person. */
  async function handle(userId: string, ev: ClientEvent): Promise<boolean | string> {
    if (!EVENTS.has(ev.t)) return false;
    const guest = db.users[userId]?.role === 'guest';
    switch (ev.t) {
      case 'forward': {
        const from = seen(ev.id, userId);
        const to = channelOf(ev.channelId);
        if (!from || !to || !deps.canSee(to, userId) || from.m.system || from.m.poll) return 'That message can’t be forwarded.';
        if (!deps.mayPost(to, userId)) return 'You can’t post there.';
        if (!openToReaders(from.ch, to, userId)) return 'Some people there can’t see where this message is from, so it can’t be forwarded to them.';
        // Forwarding a forward passes on the original, with its own author and time, and what was written with it.
        const again = from.m.forwarded && !(from.m.forwarded.gone && from.m.text) ? from.m.forwarded : undefined;
        const src = again ?? from.m;
        let said: ForwardNote | undefined;
        if (again) {
          const origin = seen(again.id, userId);
          if (again.gone || !origin || !openToReaders(origin.ch, to, userId)) return 'That message can’t be forwarded.';
          said = from.m.text ? { id: from.m.id, channelId: from.ch.id, userId: from.m.userId, text: from.m.text } : again.note;
          const there = said && seen(said.id, userId);
          if (!there || !openToReaders(there.ch, to, userId)) said = undefined;
        }
        deps.post(to.id, userId, typeof ev.note === 'string' ? ev.note.trim() : '', {
          forwarded: { id: src.id, channelId: src.channelId, userId: src.userId, ts: src.ts, text: src.text, ...(src.files?.length ? { files: src.files } : {}), ...(said ? { note: said } : {}) },
        });
        return true;
      }
      case 'openMessage': {
        const at = seen(ev.id, userId);
        if (!at) return 'That message was deleted, or it is in a place you can’t open.';
        const top = at.m.threadId ? db.messages.find((m) => m.id === at.m.threadId) ?? at.m : at.m;
        const page = fromMessage(db.messages, top);
        if (!page) return 'That message is too far back to open here. Try searching for it.';
        deps.toUser(userId, { t: 'messageAt', id: at.m.id, channelId: at.ch.id, ...(at.m.threadId ? { threadId: at.m.threadId } : {}), ...page, votes: votesFor(page.messages, userId) });
        return true;
      }
      case 'openThread': {
        const at = seen(ev.id, userId);
        if (!at || at.m.threadId) return 'That thread was deleted, or it is in a place you can’t open.';
        const messages = [at.m, ...db.messages.filter((m) => m.threadId === at.m.id).slice(-MAX_REPLIES)];
        deps.toUser(userId, { t: 'thread', messages, votes: votesFor(messages, userId) });
        return true;
      }
      case 'peekMessage': {
        if (typeof ev.id === 'string') deps.toUser(userId, { t: 'messagePeek', id: ev.id, message: seen(ev.id, userId)?.m ?? null });
        return true;
      }
      case 'threads':
        deps.toUser(userId, threadsFor(userId));
        return true;
      case 'threadFollow': {
        const at = seen(ev.id, userId);
        if (!at || at.m.threadId || typeof ev.on !== 'boolean') return true;
        deps.setPrefs(userId, withThread(cleanPrefs(db.prefs[userId]), at.m.id, { follow: ev.on }));
        return true;
      }
      case 'threadRead': {
        const at = seen(ev.id, userId);
        if (at && !at.m.threadId) deps.setPrefs(userId, withThread(cleanPrefs(db.prefs[userId]), at.m.id, { read: Date.now() }));
        return true;
      }
      case 'markUnread': {
        const at = seen(ev.id, userId);
        if (!at) return true;
        const prefs = cleanPrefs(db.prefs[userId]);
        deps.setPrefs(userId, at.m.threadId && !at.m.inChannel
          ? withThread(prefs, at.m.threadId, { read: at.m.ts - 1, follow: true })
          : withUnread(prefs, at.ch.id, at.m.ts - 1));
        return true;
      }
      case 'pollCreate': {
        const ch = channelOf(ev.channelId);
        if (!ch || !deps.mayPost(ch, userId)) return 'You can’t post there.';
        const poll = cleanPoll(ev, () => randomUUID().slice(0, 8));
        if (typeof poll === 'string') return poll;
        const m = deps.post(ch.id, userId, '', { poll, threadId: deps.threadIn(ch.id, ev.threadId) });
        if (m) db.votes[m.id] = {};
        deps.persist();
        return true;
      }
      case 'vote': {
        const at = seen(ev.id, userId);
        if (!at?.m.poll || typeof ev.option !== 'string') return true;
        if (at.m.poll.closed) return 'This poll is closed.';
        const next = vote(at.m.poll, db.votes[at.m.id] ?? {}, ev.option, userId);
        if (!next) return true;
        db.votes[at.m.id] = next;
        at.m.poll = tally(at.m.poll, next);
        deps.toChannel(at.ch, { t: 'message', message: at.m });
        deps.toUser(userId, { t: 'voted', id: at.m.id, options: myVotes(next, userId) });
        deps.persist();
        return true;
      }
      case 'pollClose': {
        const at = seen(ev.id, userId);
        if (!at?.m.poll || at.m.poll.closed) return true;
        if (at.m.userId !== userId && !deps.allowed(userId, 'deleteMessages')) return 'Only the person who made the poll can close it.';
        at.m.poll = { ...at.m.poll, closed: true };
        deps.toChannel(at.ch, { t: 'message', message: at.m });
        deps.persist();
        return true;
      }
      case 'emojiAdd': {
        if (guest || !deps.allowed(userId, 'uploadFiles')) return 'Your role in this workspace can’t add emoji.';
        const name = emojiName(ev.name);
        if (name.length < 2) return 'Give the emoji a name of at least two letters or numbers.';
        if (db.emoji.some((e) => e.name === name)) return `:${name}: is taken. Pick another name.`;
        if (db.emoji.length >= MAX_EMOJI) return `A workspace can have up to ${MAX_EMOJI} emoji.`;
        const file = cleanUpload(ev.file);
        // The picture's own type counts, not the one the page claims.
        const type = file?.dataUrl ? /^data:([^;,]+)/i.exec(file.dataUrl)?.[1].toLowerCase() ?? '' : '';
        if (!file?.dataUrl || !EMOJI_TYPES.includes(type)) return 'Use a PNG, GIF, WebP or JPEG picture.';
        if (decodeDataUrl(file.dataUrl).length > MAX_EMOJI_BYTES) return 'That picture is over 256 KB. Use a smaller one.';
        const stored = await deps.offload({ ...file, type, name: `${name}.${type.slice(6)}` });
        // Someone may have taken the name while the picture was on its way.
        if (db.emoji.some((e) => e.name === name)) return `:${name}: is taken. Pick another name.`;
        db.emoji.push({ name, url: stored.url ?? stored.dataUrl ?? '', by: userId, at: Date.now() });
        deps.audit(userId, 'emoji.add', `:${name}:`);
        deps.toAll({ t: 'emoji', emoji: db.emoji });
        deps.persist();
        return true;
      }
      case 'emojiRemove': {
        const e = db.emoji.find((x) => x.name === ev.name);
        if (!e) return true;
        if (e.by !== userId && !deps.allowed(userId, 'manageWorkspace')) return 'Only the person who added it, or an admin, can remove an emoji.';
        db.emoji = db.emoji.filter((x) => x !== e);
        deps.audit(userId, 'emoji.remove', `:${e.name}:`);
        deps.toAll({ t: 'emoji', emoji: db.emoji });
        deps.persist();
        return true;
      }
      case 'archive': {
        const ch = channelOf(ev.channelId);
        if (!ch || ch.kind === 'dm' || !deps.canSee(ch, userId) || typeof ev.on !== 'boolean' || ev.on === !!ch.archived) return true;
        if (!deps.allowed(userId, 'manageWorkspace') && ch.createdBy !== userId) return 'Only the person who made this channel, or an admin, can do that.';
        if (ch.id === 'general') return '#general is where everyone starts, so it stays open.';
        if (ev.on) {
          // Calls end first: their notes still belong in the channel.
          deps.leaveCalls(ch.id);
          deps.system(ch.id, `<@${userId}> archived this channel.`);
          ch.archived = { by: userId, at: Date.now() };
        } else {
          delete ch.archived;
          deps.system(ch.id, `<@${userId}> brought this channel back.`);
        }
        deps.toChannel(ch, { t: 'channel', channel: ch });
        deps.audit(userId, ev.on ? 'channel.archive' : 'channel.restore', `#${ch.name}`);
        deps.persist();
        return true;
      }
    }
    return true;
  }

  return { handle, frozen, removed, forget, votesFor, since };
}
