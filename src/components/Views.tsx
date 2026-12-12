import { useMemo, useState, type ReactNode } from 'react';
import { ACTION_LABEL, personAction } from '../connect.ts';
import type { Message } from '../types.ts';
import { useRelayCtx } from '../ctx.ts';
import { channelLabel, RichText, timeLabel } from '../format.tsx';
import { mentionsUser } from '../premium.ts';
import { Avatar } from './Avatar.tsx';
import { Icon } from './Icon.tsx';
import { Dialog } from '@astryxdesign/core/Dialog';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';

type ActivityTab = 'all' | 'mentions' | 'threads' | 'dms';

function Empty({ mark, title, text }: { mark: ReactNode; title: string; text: string }) {
  return (
    <div className="empty">
      <div className="empty-mark" aria-hidden>{mark}</div>
      <h3>{title}</h3>
      <p className="muted">{text}</p>
    </div>
  );
}

function FeedRow({ m, verb }: { m: Message; verb: string }) {
  const { snap, openChannel, openThread } = useRelayCtx();
  const ch = snap.channels[m.channelId];
  return (
    <button className="feed-item" onClick={() => { openChannel(m.channelId); if (m.threadId) openThread(m.threadId); }}>
      <Avatar user={snap.users[m.userId]} size={36} />
      <div className="feed-body">
        <small><b>{snap.users[m.userId]?.name ?? 'Someone'}</b> {verb} {ch ? channelLabel(ch, snap.users, snap.me) : ''} · {timeLabel(m.ts)}</small>
        <RichText text={m.text} users={snap.users} groups={snap.groups} />
      </div>
    </button>
  );
}

// Activity: everything that's about you, with Slack-style tabs.
export function ActivityView({ embedded = false }: { embedded?: boolean } = {}) {
  const { snap } = useRelayCtx();
  const [tab, setTab] = useState<ActivityTab>('all');
  const items = useMemo(() => {
    const myThreads = new Set(snap.messages.filter((m) => m.userId === snap.me && !m.threadId).map((m) => m.id));
    for (const m of snap.messages) if (m.userId === snap.me && m.threadId) myThreads.add(m.threadId);
    const others = snap.messages.filter((m) => m.userId !== snap.me && !m.system);
    const tagged = others.map((m) => {
      const ch = snap.channels[m.channelId];
      const kind: Exclude<ActivityTab, 'all'> | null = mentionsUser(m.text, snap.me, snap.groups)
        ? 'mentions'
        : m.threadId && myThreads.has(m.threadId)
          ? 'threads'
          : ch?.kind === 'dm'
            ? 'dms'
            : null;
      return { m, kind };
    }).filter((x): x is { m: Message; kind: Exclude<ActivityTab, 'all'> } => !!x.kind);
    return tagged.filter((x) => tab === 'all' || x.kind === tab).reverse().slice(0, 100);
  }, [snap.messages, tab]);
  const verbs: Record<ActivityTab, string> = { all: '', mentions: 'mentioned you in', threads: 'replied in a thread in', dms: 'messaged you in' };
  return (
    <>
      <header className="channel-head">
        {!embedded && <div className="channel-title"><h2>Activity</h2></div>}
        <nav className="channel-tabs" aria-label="Activity filters">
          {(['all', 'mentions', 'threads', 'dms'] as ActivityTab[]).map((t) => (
            <button key={t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>{{ all: 'All', mentions: 'Mentions', threads: 'Threads', dms: 'DMs' }[t]}</button>
          ))}
        </nav>
      </header>
      <div className="feed">
        {items.length === 0 && <Empty mark={<Icon n="bell" size={28} />} title="You’re all caught up" text="Mentions, replies to your threads and DMs show up here." />}
        {items.map(({ m, kind }) => <FeedRow key={m.id} m={m} verb={verbs[kind]} />)}
      </div>
    </>
  );
}

export function SavedView() {
  const { snap } = useRelayCtx();
  const saved = snap.messages.filter((m) => snap.saved.includes(m.id)).reverse();
  return (
    <>
      <header className="channel-head"><div className="channel-title"><h2>Later</h2><p className="topic">Messages you saved to come back to</p></div></header>
      <div className="feed">
        {saved.length === 0 && <Empty mark={<Icon n="bookmark" size={28} />} title="Nothing saved yet" text="Hover a message and use the star to keep it here." />}
        {saved.map((m) => <FeedRow key={m.id} m={m} verb="in" />)}
      </div>
    </>
  );
}

// Direct messages: one row per conversation with its latest line.
export function DmsView({ onNew }: { onNew: () => void }) {
  const { snap, openChannel } = useRelayCtx();
  const [grouping, setGrouping] = useState(false);
  const rows = Object.values(snap.channels)
    .filter((c) => c.kind === 'dm')
    .map((c) => ({ c, last: [...snap.messages].reverse().find((m) => m.channelId === c.id && !m.threadId) }))
    .sort((a, b) => (b.last?.ts ?? 0) - (a.last?.ts ?? 0));
  return (
    <>
      <header className="channel-head">
        <div className="channel-head-top">
          <div className="channel-title"><h2>Direct messages</h2></div>
          <div className="head-actions"><button className="ghost-btn" onClick={() => setGrouping(true)}>New group</button><button className="send-btn" onClick={onNew}>New message</button></div>
        </div>
      </header>
      <div className="feed">
        {rows.length === 0 && <Empty mark={<Icon n="message" size={28} />} title="No conversations yet" text="Start one from the People directory." />}
        {rows.map(({ c, last }) => {
          const other = c.members.find((m) => m !== snap.me) ?? snap.me;
          return (
            <button key={c.id} className="feed-item" onClick={() => openChannel(c.id)}>
              {c.members.length > 2 ? <span className="group-dm-mark" aria-hidden><Icon n="users" size={18} /></span> : <Avatar user={snap.users[other]} size={36} online={snap.online.includes(other)} />}
              <div className="feed-body">
                <small><b>{channelLabel(c, snap.users, snap.me)}</b>{last ? ` · ${timeLabel(last.ts)}` : ''}</small>
                <p className="feed-preview">{last ? `${last.userId === snap.me ? 'You: ' : ''}${last.text.replace(/<@[^>]+>/g, '@…').slice(0, 120)}` : 'No messages yet'}</p>
              </div>
            </button>
          );
        })}
      </div>
      {grouping && <NewGroup onClose={() => setGrouping(false)} />}
    </>
  );
}

// Starts a group DM with some of your connections in this workspace (3 to 8 people, you included). The server
// checks the same rule (server/connections.ts mayGroupDM) and opens the new conversation.
const GROUP_MAX = 8;
function NewGroup({ onClose }: { onClose: () => void }) {
  const { snap, send, connections } = useRelayCtx();
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const mine = new Set(connections?.connected.map((p) => p.id) ?? []);
  const people = Object.values(snap.users).filter((u) => u.id !== snap.me && !u.bot && !u.inactive && mine.has(u.id)).sort((a, b) => a.name.localeCompare(b.name));
  const toggle = (id: string, on: boolean) => setPicked((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; });
  const ok = picked.size >= 2 && picked.size <= GROUP_MAX - 1;
  const start = () => { if (ok) { send({ t: 'openGroupDM', userIds: [...picked] }); onClose(); } };
  return (
    <Dialog isOpen onOpenChange={(o) => { if (!o) onClose(); }} width={440} purpose="form" padding={6} aria-label="New group conversation">
      <VStack gap={4}>
        <VStack gap={1}>
          <Heading level={2}>New group</Heading>
          <Text type="supporting">Pick two to seven of your connections. Only the people you pick can read it.</Text>
        </VStack>
        {people.length < 2
          ? <Text type="supporting">You need at least two connections in this workspace. Connect with people from the People directory.</Text>
          : <VStack gap={2}>{people.map((u) => <CheckboxInput key={u.id} label={u.name} value={picked.has(u.id)} isDisabled={!picked.has(u.id) && picked.size >= GROUP_MAX - 1} onChange={(on) => toggle(u.id, on)} />)}</VStack>}
        <HStack gap={2} hAlign="end">
          <Button label="Cancel" onClick={onClose} />
          <Button variant="primary" label={ok ? `Start group of ${picked.size + 1}` : 'Start group'} isDisabled={!ok} onClick={start} />
        </HStack>
      </VStack>
    </Dialog>
  );
}

// People directory: everyone in the workspace, searchable, one click to DM.
export function DirectoryView({ onMessage }: { onMessage: (userId: string) => void }) {
  const { snap, connections } = useRelayCtx();
  const [q, setQ] = useState('');
  const people = Object.values(snap.users)
    .filter((u) => !u.bot && !u.inactive && (u.name + ' ' + u.title).toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => a.name.localeCompare(b.name));
  return (
    <>
      <header className="channel-head">
        <div className="channel-title"><h2>People</h2><p className="topic">{Object.values(snap.users).filter((u) => !u.bot && !u.inactive).length} members of {snap.workspace.name}</p></div>
      </header>
      <div className="feed">
        <input className="dir-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name or title" aria-label="Search people" />
        <div className="people-grid">
          {people.map((u) => (
            <div key={u.id} className="person-card">
              <Avatar user={u} size={64} online={snap.online.includes(u.id)} />
              <strong>{u.name}{u.id === snap.me ? ' (you)' : ''}</strong>
              <small className="muted">{u.title || (u.role && u.role !== 'member' ? u.role : 'Member')}</small>
              {u.status.text && <small>{u.status.emoji} {u.status.text}</small>}
              {u.handle && <small className="muted">@{u.handle}</small>}
              {u.id !== snap.me && (() => {
                // Colleagues are DMed once connected; until then the button asks to connect (src/connect.ts).
                const next = personAction(connections, snap.me, u.id);
                return <button className="ghost-btn" disabled={next.kind === 'requested'} onClick={() => onMessage(u.id)}>{ACTION_LABEL[next.kind]}</button>;
              })()}
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

export function HuddlesView() {
  const { snap, send, openChannel } = useRelayCtx();
  return (
    <>
      <header className="channel-head"><div className="channel-title"><h2>Huddles</h2><p className="topic">Live conversations happening now</p></div></header>
      <div className="feed">
        {snap.huddles.length === 0 && <Empty mark={<Icon n="headphones" size={28} />} title="No huddles right now" text="Start one from any channel with the headphones button or /huddle." />}
        {snap.huddles.map((h) => {
          const ch = snap.channels[h.channelId];
          if (!ch) return null;
          const joined = h.participants.includes(snap.me);
          return (
            <div key={h.channelId} className="huddle-card">
              <div className="grow">
                <strong>{channelLabel(ch, snap.users, snap.me)}</strong>
                <div className="huddle-people">{h.participants.map((id) => <Avatar key={id} user={snap.users[id]} size={28} />)}</div>
              </div>
              <button className="ghost-btn" onClick={() => openChannel(ch.id)}>Open</button>
              <button className="send-btn" onClick={() => send({ t: 'huddle', channelId: ch.id, action: joined ? 'leave' : 'join' })}>{joined ? 'Leave' : 'Join'}</button>
            </div>
          );
        })}
      </div>
    </>
  );
}
