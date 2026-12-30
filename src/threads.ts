// Which threads someone follows and which of them have something new. Pure, so the server, the Threads view and the
// sidebar badge agree. Someone follows a thread they started, answered or were mentioned in, until they say otherwise.
import { mentionsUser } from './premium.ts';
import type { Message, ThreadPrefs, UserGroup } from './types.ts';

export interface ThreadSummary { parent: Message; replies: Message[]; unread: number; last: number }

export function follows(parent: Message, replies: Message[], me: string, prefs: ThreadPrefs | undefined, groups: UserGroup[]): boolean {
  const said = prefs?.follow[parent.id];
  if (said !== undefined) return said;
  return [parent, ...replies].some((m) => m.userId === me || (!m.system && mentionsUser(m.text, me, groups)));
}

/** Replies from other people after the last look. `since` is when threads began to be tracked: what is older counts as read. */
export function unreadReplies(replies: Message[], me: string, parentId: string, prefs: ThreadPrefs | undefined, since: number): number {
  const seen = Math.max(prefs?.read[parentId] ?? 0, since);
  return replies.filter((r) => r.userId !== me && !r.system && r.ts > seen).length;
}

/** The followed threads among these messages: unread ones first, then the latest reply first. */
export function threadsOf(messages: Message[], me: string, prefs: ThreadPrefs | undefined, groups: UserGroup[], since: number): ThreadSummary[] {
  const byParent = new Map<string, Message[]>();
  for (const m of messages) {
    if (!m.threadId) continue;
    const list = byParent.get(m.threadId);
    if (list) list.push(m);
    else byParent.set(m.threadId, [m]);
  }
  const out: ThreadSummary[] = [];
  for (const parent of messages) {
    const replies = parent.threadId ? undefined : byParent.get(parent.id);
    if (!replies || parent.system || !follows(parent, replies, me, prefs, groups)) continue;
    replies.sort((a, b) => a.ts - b.ts);
    out.push({ parent, replies, unread: unreadReplies(replies, me, parent.id, prefs, since), last: replies[replies.length - 1].ts });
  }
  return out.sort((a, b) => Number(b.unread > 0) - Number(a.unread > 0) || b.last - a.last);
}
