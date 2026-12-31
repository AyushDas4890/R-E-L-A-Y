import { useMemo, useState } from 'react';
import { ACTION_LABEL, personAction } from '../connect.ts';
import type { Message, User } from '../types.ts';
import { useRelayCtx } from '../ctx.ts';
import { channelLabel, RichText } from '../format.tsx';
import { isFor } from '../callouts.ts';
import { gistOf } from '../premium.ts';
import { Avatar } from './Avatar.tsx';
import { ProfileDialog } from './ProfileCard.tsx';
import { Icon } from './Icon.tsx';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Badge } from '@astryxdesign/core/Badge';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { DropdownMenu } from '@astryxdesign/core/DropdownMenu';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { ListItem } from '@astryxdesign/core/List';
import { ScrollableArea } from '@astryxdesign/core/ScrollableArea';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Token } from '@astryxdesign/core/Token';
import { ToggleButton, ToggleButtonGroup } from '@astryxdesign/core/ToggleButton';
import { FormDialog } from './ui/FormDialog.tsx';
import { PageFrame } from './ui/PageHeader.tsx';
import { Rows, When } from './ui/Rows.tsx';

type ActivityTab = 'all' | 'mentions' | 'threads' | 'dms';
const ACTIVITY_TABS: { id: ActivityTab; label: string }[] = [{ id: 'all', label: 'All' }, { id: 'mentions', label: 'Mentions' }, { id: 'threads', label: 'Threads' }, { id: 'dms', label: 'Direct' }];

// One message as a row: who, where, the first lines of it, and when. Opens it in its conversation.
function MessageRow({ m, verb, onRemove }: { m: Message; verb: string; onRemove?: () => void }) {
  const { snap, openChannel, openThread } = useRelayCtx();
  const ch = snap.channels[m.channelId];
  // Someone's own direct message says who it is from already.
  const where = !ch ? 'in a conversation' : ch.kind !== 'dm' ? `in #${ch.name}` : ch.members.length > 2 ? `in ${channelLabel(ch, snap.users, snap.me)}` : m.userId === snap.me ? `to ${channelLabel(ch, snap.users, snap.me)}` : verb ? '' : 'in your messages';
  return (
    <ListItem
      align="start"
      label={<Text maxLines={1}><Text weight="semibold">{snap.users[m.userId]?.name ?? 'Someone'}</Text> <Text color="secondary">{verb} {where}</Text></Text>}
      description={<span className="page-quote"><RichText text={m.text || gistOf(m, snap.users) || (m.files?.length ? 'Sent a file' : '')} users={snap.users} groups={snap.groups} /></span>}
      startContent={<Avatar user={snap.users[m.userId]} size={32} />}
      endContent={(
        <HStack gap={1} vAlign="center">
          <When at={m.ts} />
          {onRemove && <IconButton size="sm" variant="ghost" label="Remove from Later" tooltip="Remove from Later" icon={<Icon n="check" size={15} />} onClick={onRemove} />}
        </HStack>
      )}
      onClick={() => { openChannel(m.channelId); if (m.threadId) openThread(m.threadId); }}
    />
  );
}

// The Inbox's Messages tab: everything people said to you, with filters.
export function ActivityView() {
  const { snap } = useRelayCtx();
  const [tab, setTab] = useState<ActivityTab>('all');
  const items = useMemo(() => {
    const myThreads = new Set(snap.messages.filter((m) => m.userId === snap.me && !m.threadId).map((m) => m.id));
    for (const m of snap.messages) if (m.userId === snap.me && m.threadId) myThreads.add(m.threadId);
    const others = snap.messages.filter((m) => m.userId !== snap.me && !m.system);
    const tagged = others.map((m) => {
      const ch = snap.channels[m.channelId];
      const kind: Exclude<ActivityTab, 'all'> | null = isFor(m, ch, snap.me, snap.groups)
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
  const verbs: Record<ActivityTab, string> = { all: '', mentions: 'mentioned you', threads: 'replied in a thread', dms: 'messaged you' };
  return (
    <VStack gap={2}>
      <ScrollableArea axis="inline" label="Filters" className="pipeline-filters">
        <ToggleButtonGroup label="Show messages" size="sm" value={tab} onChange={(v) => setTab(typeof v === 'string' ? (v as ActivityTab) : 'all')}>
          {ACTIVITY_TABS.map((t) => <ToggleButton key={t.id} value={t.id} label={t.label} />)}
        </ToggleButtonGroup>
      </ScrollableArea>
      {items.length === 0
        ? <EmptyState headingLevel={2} icon={<Icon n="message" size={24} />} title="No messages about you yet" description="Mentions, replies to your threads and direct messages show up here." />
        : <Rows label="Messages about you">{items.map(({ m, kind }) => <MessageRow key={m.id} m={m} verb={verbs[kind]} />)}</Rows>}
    </VStack>
  );
}

export function SavedView() {
  const { snap, send } = useRelayCtx();
  const saved = snap.messages.filter((m) => snap.saved.includes(m.id)).reverse();
  return (
    <PageFrame title="Later" description="Messages you saved to come back to.">
      {saved.length === 0
        ? <EmptyState headingLevel={2} icon={<Icon n="bookmark" size={24} />} title="Nothing saved yet" description="Point at a message and press its star to keep it here until you are done with it." />
        : <Rows label="Saved messages">{saved.map((m) => <MessageRow key={m.id} m={m} verb="" onRemove={() => send({ t: 'save', id: m.id })} />)}</Rows>}
    </PageFrame>
  );
}

// Direct messages: one row per conversation with its latest line.
export function DmsView({ onNew }: { onNew: () => void }) {
  const { snap, openChannel } = useRelayCtx();
  const [grouping, setGrouping] = useState(false);
  const rows = useMemo(() => {
    const last = new Map<string, Message>();
    const unread = new Map<string, number>();
    for (const m of snap.messages) {
      if (snap.channels[m.channelId]?.kind !== 'dm') continue;
      if (!m.threadId) last.set(m.channelId, m);
      if (m.userId !== snap.me && !m.system && m.ts > (snap.prefs.lastRead[m.channelId] ?? 0)) unread.set(m.channelId, (unread.get(m.channelId) ?? 0) + 1);
    }
    return Object.values(snap.channels).filter((c) => c.kind === 'dm')
      .map((c) => ({ c, last: last.get(c.id), unread: unread.get(c.id) ?? 0 }))
      .sort((a, b) => (b.last?.ts ?? 0) - (a.last?.ts ?? 0));
  }, [snap.messages, snap.channels, snap.prefs.lastRead, snap.me]);
  const preview = (m: Message) => `${m.userId === snap.me ? 'You: ' : ''}${m.text.replace(/<@([\w-]+)>/g, (_m, id: string) => `@${snap.users[id]?.name ?? 'someone'}`).slice(0, 160) || (m.files?.length ? 'Sent a file' : '')}`;
  return (
    <PageFrame
      title="Messages"
      description="Your direct and group conversations, newest first."
      actions={<><Button label="New group" onClick={() => setGrouping(true)} /><Button variant="primary" label="New message" icon={<Icon n="plus" size={15} />} onClick={onNew} /></>}
    >
      {rows.length === 0 && <EmptyState headingLevel={2} icon={<Icon n="message" size={24} />} title="No conversations yet" description="Pick someone from People to start one." actions={<Button label="Find someone" onClick={onNew} />} />}
      {rows.length > 0 && (
        <Rows label="Conversations">
          {rows.map(({ c, last, unread }) => {
            const other = c.members.find((m) => m !== snap.me) ?? snap.me;
            return (
              <ListItem
                key={c.id}
                label={<Text weight={unread ? 'semibold' : 'medium'} maxLines={1}>{channelLabel(c, snap.users, snap.me)}</Text>}
                description={<Text type="supporting" color={unread ? 'primary' : 'secondary'} maxLines={1}>{last ? preview(last) : 'No messages yet'}</Text>}
                startContent={c.members.length > 2 ? <span className="group-dm-mark" aria-hidden><Icon n="users" size={18} /></span> : <Avatar user={snap.users[other]} size={36} online={snap.online.includes(other)} />}
                endContent={<HStack gap={2} vAlign="center">{unread > 0 && <Badge label={<>{unread}<span className="sr-only"> unread</span></>} variant="info" />}{last && <When at={last.ts} />}</HStack>}
                onClick={() => openChannel(c.id)}
              />
            );
          })}
        </Rows>
      )}
      {grouping && <NewGroup onClose={() => setGrouping(false)} />}
    </PageFrame>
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
    <FormDialog title="New group" width={440} onClose={onClose}>
      <VStack gap={4}>
        <VStack gap={1}>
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
    </FormDialog>
  );
}

const PEOPLE_STEP = 100;
const ROLE_NAME: Partial<Record<NonNullable<User['role']>, string>> = { owner: 'Owner', admin: 'Admin', guest: 'Guest' };

// People directory: everyone in the workspace, searchable, one click to DM.
export function DirectoryView({ onMessage }: { onMessage: (userId: string) => void }) {
  const { snap, connections } = useRelayCtx();
  const [q, setQ] = useState('');
  const everyone = useMemo(() => Object.values(snap.users).filter((u) => !u.bot && !u.inactive).sort((a, b) => a.name.localeCompare(b.name)), [snap.users]);
  const needle = q.trim().toLowerCase().replace(/^@/, '');
  const people = everyone.filter((u) => `${u.name}\n${u.title}\n${u.handle ?? ''}\n${(u.skills ?? []).join('\n')}`.toLowerCase().includes(needle));
  const [shown, setShown] = useState<string | null>(null);
  const online = new Set(snap.online);
  // Hundreds of rows at once make the page slow to open; searching covers everyone either way.
  const [limit, setLimit] = useState(PEOPLE_STEP);
  return (
    <PageFrame
      title="People"
      description={`${everyone.length} ${everyone.length === 1 ? 'person' : 'people'} in ${snap.workspace.name}, ${everyone.filter((u) => online.has(u.id)).length} online.`}
      toolbar={<HStack gap={3} vAlign="center" wrap="wrap"><TextInput type="search" label="Search people" isLabelHidden width="min(360px, 100%)" placeholder="Search by name, title or skill" hasClear value={q} onChange={setQ} />{needle && <Text type="supporting" role="status">{people.length} found</Text>}</HStack>}
    >
      {people.length === 0 ? (
        <EmptyState headingLevel={2} icon={<Icon n="users" size={24} />} title={`Nobody matches “${q.trim()}”`} description="Try part of a name, a job title or a skill." actions={<Button label="Show everyone" onClick={() => setQ('')} />} />
      ) : (
        <VStack gap={4}>
          <Rows label="People">
            {people.slice(0, limit).map((u) => {
              // Colleagues are DMed once connected; until then the button asks to connect (src/connect.ts).
              const next = personAction(connections, snap.me, u.id);
              const role = (u.role && ROLE_NAME[u.role]) ?? snap.roles.find((r) => !r.builtIn && r.id === u.customRole)?.name;
              const status = `${u.status.emoji} ${u.status.text}`.trim();
              // Why they were found, when it wasn't for their name or title.
              const skills = needle ? (u.skills ?? []).filter((s) => s.toLowerCase().includes(needle)) : [];
              return (
                <ListItem
                  key={u.id}
                  className="person-row"
                  onClick={() => setShown(u.id)}
                  label={<HStack gap={2} vAlign="center"><Text weight="medium" maxLines={1}>{u.name}</Text>{u.id === snap.me && <Token size="sm" label="You" />}{role && <Token size="sm" color="gray" label={role} />}</HStack>}
                  description={<Text type="supporting" maxLines={1}>{[u.title, u.handle && `@${u.handle}`, ...skills].filter(Boolean).join(' · ')}{status && <span className="person-status-inline"> · {status}</span>}</Text>}
                  startContent={<Avatar user={u} size={36} online={online.has(u.id)} />}
                  endContent={(
                    <HStack gap={3} vAlign="center">
                      <Text type="supporting" maxLines={1} className="person-status">{status || (online.has(u.id) ? 'Online' : '')}</Text>
                      <span className="person-action">{u.id !== snap.me && <Button size="sm" width="100%" variant={next.kind === 'accept' ? 'primary' : 'secondary'} label={ACTION_LABEL[next.kind]} aria-label={`${ACTION_LABEL[next.kind]}: ${u.name}`} isDisabled={next.kind === 'requested'} onClick={() => onMessage(u.id)} />}</span>
                    </HStack>
                  )}
                />
              );
            })}
          </Rows>
          {people.length > limit && <HStack gap={3} hAlign="center" vAlign="center"><Text type="supporting">Showing {limit} of {people.length}</Text><Button size="sm" label="Show more" onClick={() => setLimit(limit + PEOPLE_STEP)} /></HStack>}
        </VStack>
      )}
      {shown && <ProfileDialog userId={shown} onClose={() => setShown(null)} />}
    </PageFrame>
  );
}

export function HuddlesView() {
  const { snap, send, openChannel } = useRelayCtx();
  const live = snap.huddles.filter((h) => snap.channels[h.channelId]);
  const busy = new Set(live.map((h) => h.channelId));
  const channels = Object.values(snap.channels).filter((c) => c.kind !== 'dm' && c.members.includes(snap.me) && !busy.has(c.id)).sort((a, b) => a.name.localeCompare(b.name));
  const start = (primary: boolean) => channels.length > 0 && (
    <DropdownMenu
      button={{ label: 'Start a huddle', variant: primary ? 'primary' : 'secondary', icon: <Icon n="headphones" size={15} /> }}
      alignment="end"
      items={channels.map((c) => ({ label: `#${c.name}`, onClick: () => send({ t: 'huddle', channelId: c.id, action: 'join' }) }))}
    />
  );
  return (
    <PageFrame title="Huddles" description="Live voice conversations happening now." actions={live.length > 0 ? start(false) : undefined}>
      {live.length === 0 ? (
        <EmptyState headingLevel={2} icon={<Icon n="headphones" size={24} />} title="No huddles right now" description="Start one in a channel, and anyone in that channel can join." actions={start(true) || undefined} />
      ) : (
        <Rows label="Live huddles">
          {live.map((h) => {
            const ch = snap.channels[h.channelId];
            const joined = h.participants.includes(snap.me);
            const names = h.participants.map((id) => (id === snap.me ? 'You' : snap.users[id]?.name ?? 'Someone'));
            return (
              <ListItem
                key={h.channelId}
                label={<Text weight="medium" maxLines={1}>{ch.kind === 'dm' ? channelLabel(ch, snap.users, snap.me) : `#${ch.name}`}</Text>}
                description={names.length > 4 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : names.join(', ')}
                startContent={<span className="page-mark" aria-hidden><Icon n="headphones" size={16} /></span>}
                endContent={(
                  <HStack gap={2} vAlign="center">
                    <span className="page-kind huddle-people" aria-hidden>{h.participants.slice(0, 4).map((id) => <Avatar key={id} user={snap.users[id]} size={24} />)}</span>
                    <Button size="sm" variant={joined ? 'secondary' : 'primary'} label={joined ? 'Leave' : 'Join'} onClick={() => send({ t: 'huddle', channelId: ch.id, action: joined ? 'leave' : 'join' })} />
                  </HStack>
                )}
                onClick={() => openChannel(ch.id)}
              />
            );
          })}
        </Rows>
      )}
    </PageFrame>
  );
}
