// "Needs you": out of everything happening, the few things only this person can move, most urgent first. Work
// other people are waiting on comes before work that is late, which comes before things to read. Everything
// else stays in the ordinary feeds. Pure, so the Activity view and its tests share it.
import type { Decision } from './decisions.ts';
import { stageOf, waitingFor, type Actor, type PipelineState } from './pipelines.ts';
import { dayText } from './pipelineView.ts';
import { isFor } from './callouts.ts';
import type { Channel, InboxItem, Message, UserGroup } from './types.ts';

export type NeedKind = 'handoff' | 'overdue' | 'blocked' | 'dueToday' | 'ready' | 'mention' | 'dm' | 'page';
export type NeedTarget =
  | { kind: 'item'; id: string }
  | { kind: 'decision'; id: string }
  | { kind: 'channel'; id: string; threadId?: string }
  | { kind: 'page'; id: string; inboxId: string };
// `by` is the person behind it, for the rows that come from someone (messages, mentions, pages).
export interface Need { key: string; kind: NeedKind; title: string; detail: string; at: number; target: NeedTarget; by?: string }

// Lower comes first.
const RANK: Record<NeedKind, number> = { handoff: 0, overdue: 1, blocked: 2, dueToday: 3, ready: 4, mention: 5, dm: 5, page: 6 };
const READY_FOR_MS = 2 * 86_400_000;

export interface NeedsInput {
  me: string;
  today: string;
  now: number;
  actor: Actor;
  pipelines: PipelineState;
  decisions: Decision[];
  messages: Message[];
  channels: Record<string, Channel>;
  groups: UserGroup[];
  lastRead: Record<string, number>;
  inbox: InboxItem[];
  nameOf: (userId: string) => string;
}

export function needsYou(x: NeedsInput): Need[] {
  const out: Need[] = [];
  const pipelineOf = (id: string) => x.pipelines.pipelines.find((p) => p.id === id);
  for (const item of x.pipelines.items) {
    const p = pipelineOf(item.pipelineId);
    if (!p || p.archived || item.state !== 'active') continue;
    const where = `${p.name} · ${stageOf(p, item.stageId)?.name ?? ''}`;
    const target: NeedTarget = { kind: 'item', id: item.id };
    if (item.handoff && waitingFor(p, item, x.actor)) {
      out.push({ key: `handoff-${item.id}`, kind: 'handoff', title: item.title, detail: `Waiting for your team to accept it into ${stageOf(p, item.handoff.to)?.name ?? 'the next stage'} (${p.name})`, at: item.handoff.at, target });
    }
    if (item.assignee !== x.me) continue;
    if (item.due && item.due < x.today) out.push({ key: `overdue-${item.id}`, kind: 'overdue', title: item.title, detail: `Yours, due ${dayText(item.due)} · ${where}`, at: Date.parse(item.due), target });
    else if (item.due === x.today) out.push({ key: `today-${item.id}`, kind: 'dueToday', title: item.title, detail: `Yours, due today · ${where}`, at: Date.parse(item.due), target });
    if (item.blocked) out.push({ key: `blocked-${item.id}`, kind: 'blocked', title: item.title, detail: `Yours, blocked: “${item.blocked.reason}” · ${where}`, at: item.blocked.at, target });
    const last = item.timeline.at(-1);
    if (last?.kind === 'ready' && x.now - last.at < READY_FOR_MS) out.push({ key: `ready-${item.id}`, kind: 'ready', title: item.title, detail: `Ready: everything it needed first is finished · ${where}`, at: last.at, target });
  }
  for (const d of x.decisions) {
    if (d.status !== 'open' || d.owner !== x.me || !d.due || d.due > x.today || !Object.hasOwn(x.channels, d.channelId)) continue;
    const target: NeedTarget = { kind: 'decision', id: d.id };
    out.push(d.due < x.today
      ? { key: `decision-${d.id}`, kind: 'overdue', title: d.title, detail: `Your decision to carry out, due ${dayText(d.due)}`, at: Date.parse(d.due), target }
      : { key: `decision-${d.id}`, kind: 'dueToday', title: d.title, detail: 'Your decision to carry out, due today', at: Date.parse(d.due), target });
  }
  // Unread mentions (one row per conversation, the newest first) and unread DMs. Bots' own updates are covered
  // by the rows above, so they don't count twice.
  const unread = new Map<string, { kind: 'mention' | 'dm'; count: number; last: Message }>();
  for (const m of x.messages) {
    const ch = Object.hasOwn(x.channels, m.channelId) ? x.channels[m.channelId] : undefined;
    if (!ch || m.userId === x.me || m.system || m.pipelineItem || m.decision || m.ts <= (x.lastRead[ch.id] ?? 0)) continue;
    const kind = ch.kind === 'dm' ? 'dm' : isFor(m, ch, x.me, x.groups) ? 'mention' : null;
    if (!kind) continue;
    const prev = unread.get(ch.id);
    unread.set(ch.id, { kind, count: (prev?.count ?? 0) + 1, last: m });
  }
  for (const [channelId, u] of unread) {
    const ch = x.channels[channelId];
    const from = x.nameOf(u.last.userId);
    const title = u.kind === 'dm' ? `${from} messaged you` : `${from} mentioned you in #${ch.name}`;
    const detail = `${u.count > 1 ? `${u.count} unread · ` : ''}${u.last.text.replace(/<@([\w-]+)>/g, (_m, id: string) => `@${x.nameOf(id)}`).replace(/<!g:[\w-]+>/g, '@group').replace(/<!(channel|here)>/g, '@$1').slice(0, 140)}`;
    out.push({ key: `${u.kind}-${channelId}`, kind: u.kind, title, detail, at: u.last.ts, by: u.last.userId, target: { kind: 'channel', id: channelId, threadId: u.last.threadId } });
  }
  for (const i of x.inbox) {
    if (i.read || i.archived || !['mention', 'assigned', 'request', 'reply'].includes(i.kind) || !i.pageId) continue;
    const what = i.kind === 'mention' ? 'mentioned you on a page' : i.kind === 'assigned' ? 'assigned you on a page' : i.kind === 'reply' ? 'replied to you on a page' : 'asked for access to a page';
    out.push({ key: `page-${i.id}`, kind: 'page', title: `${x.nameOf(i.by)} ${what}`, detail: i.text.replace(/@\[([\w-]+)\]/g, (_m, id: string) => `@${x.nameOf(id)}`).slice(0, 140), at: i.at, by: i.by, target: { kind: 'page', id: i.pageId, inboxId: i.id } });
  }
  // Most urgent kind first; within work, the oldest first (it has waited longest); within reading, the newest.
  return out.sort((a, b) => RANK[a.kind] - RANK[b.kind] || (RANK[a.kind] >= RANK.mention ? b.at - a.at : a.at - b.at));
}
