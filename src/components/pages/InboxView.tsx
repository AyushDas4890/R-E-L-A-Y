// The inbox: what happened on pages you can open (mentions, comments, replies, shares, assignments),
// next to the existing messages activity.
import { useMemo, useState } from 'react';
import { useRelayCtx } from '../../ctx.ts';
import type { InboxItem } from '../../types.ts';
import { needsYou, type Need, type NeedKind } from '../../needsYou.ts';
import { actorFromSnapshot } from '../../pipelineView.ts';
import { ActivityView } from '../Views.tsx';

const NEED_LABEL: Record<NeedKind, string> = {
  handoff: 'Your team to accept', overdue: 'Overdue', blocked: 'Blocked', dueToday: 'Due today', ready: 'Ready', mention: 'Mention', dm: 'Message', page: 'Page',
};

const VERB: Record<InboxItem['kind'], string> = {
  mention: 'mentioned you in',
  comment: 'commented on',
  reply: 'replied to you on',
  share: 'shared with you',
  assigned: 'assigned you',
  reminder: 'reminder:',
  notify: 'notified you about',
  request: 'asked for access to',
  suggestion: 'suggested an edit on',
};
const ago = (t: number): string => {
  const m = Math.round((Date.now() - t) / 60_000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h} hr ago` : new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};

export function InboxView({ onOpen }: { onOpen: (id: string) => void }) {
  const { snap, send, openChannel, openThread, openPipelineItem, openDecision } = useRelayCtx();
  const [tab, setTab] = useState<'needs' | 'updates' | 'messages'>('needs');
  const needs = useMemo(() => needsYou({
    me: snap.me, today: new Date().toISOString().slice(0, 10), now: Date.now(), actor: actorFromSnapshot(snap), pipelines: snap.pipelines,
    decisions: snap.decisions ?? [], messages: snap.messages, channels: snap.channels, groups: snap.groups, lastRead: snap.prefs.lastRead, inbox: snap.inbox,
    nameOf: (id) => snap.users[id]?.name ?? 'Someone',
  }), [snap]);
  const openNeed = (n: Need) => {
    const t = n.target;
    if (t.kind === 'item') openPipelineItem(t.id);
    else if (t.kind === 'decision') openDecision(t.id);
    else if (t.kind === 'page') { send({ t: 'inboxRead', id: t.inboxId }); onOpen(t.id); }
    else {
      openChannel(t.id);
      if (t.threadId && snap.messages.some((m) => m.id === t.threadId)) openThread(t.threadId);
    }
  };
  const items = [...snap.inbox].reverse();
  const unread = items.filter((i) => !i.read).length;
  const title = (pageId: string): string => {
    const [pid, rid] = pageId.split('.');
    const n = snap.pages.find((p) => p.id === pid);
    return rid ? `a row in ${n?.title || 'Untitled'}` : n?.title || 'a page';
  };
  return (
    <>
      <header className="channel-head">
        <div className="channel-title"><h2>Inbox</h2></div>
        <nav className="channel-tabs" aria-label="Inbox">
          <button className={tab === 'needs' ? 'on' : ''} onClick={() => setTab('needs')}>Needs you{needs.length > 0 ? ` (${needs.length})` : ''}</button>
          <button className={tab === 'updates' ? 'on' : ''} onClick={() => setTab('updates')}>Page updates{unread > 0 ? ` (${unread})` : ''}</button>
          <button className={tab === 'messages' ? 'on' : ''} onClick={() => setTab('messages')}>Messages</button>
        </nav>
      </header>
      {tab === 'needs' ? (
        <div className="feed inbox-list needs-list">
          {needs.length === 0 && <div className="empty-card"><p><b>Nothing needs you right now</b></p><p className="muted">Handoffs your team has to accept, your late or blocked work, decisions you own that are due, and unread mentions and messages show up here, most urgent first.</p></div>}
          {needs.map((n) => (
            <div key={n.key} className="inbox-item unread">
              <button className="inbox-main" onClick={() => openNeed(n)}>
                <span className={`need-kind need-${n.kind}`}>{NEED_LABEL[n.kind]}</span>
                <span><b>{n.title}</b><small className="inbox-text">{n.detail}</small></span>
                <time className="muted">{ago(n.at)}</time>
              </button>
            </div>
          ))}
        </div>
      ) : tab === 'messages' ? <ActivityView embedded /> : (
        <div className="feed inbox-list">
          {items.length > 0 && (
            <div className="inbox-tools">
              <button className="ghost-btn" disabled={unread === 0} onClick={() => send({ t: 'inboxRead', id: 'all' })}>Mark all as read</button>
              <button className="ghost-btn" onClick={() => send({ t: 'inboxArchive', id: 'all' })}>Archive all</button>
            </div>
          )}
          {items.length === 0 && <div className="empty-card"><p><b>You’re all caught up</b></p><p className="muted">Mentions, comments, replies, shares and assignments on pages show up here.</p></div>}
          {items.map((i) => (
            <div key={i.id} className={`inbox-item ${i.read ? '' : 'unread'}`}>
              <button className="inbox-main" disabled={!i.pageId && !!i.read} onClick={() => { if (!i.read) send({ t: 'inboxRead', id: i.id }); if (i.pageId) onOpen(i.pageId); }}>
                <span className="inbox-dot" aria-hidden />
                <span><b>{snap.users[i.by]?.name ?? 'Someone'}</b> {i.pageId ? <>{VERB[i.kind]} <b>{title(i.pageId)}</b></> : i.text}{i.text && i.kind !== 'share' && i.kind !== 'assigned' ? <small className="inbox-text">{i.text.replace(/@\[([A-Za-z0-9_-]+)\]/g, (_m, id: string) => `@${snap.users[id]?.name ?? 'someone'}`)}</small> : null}</span>
                <time className="muted">{ago(i.at)}</time>
              </button>
              <button className="icon-btn" aria-label="Archive" onClick={() => send({ t: 'inboxArchive', id: i.id })}>✕</button>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
