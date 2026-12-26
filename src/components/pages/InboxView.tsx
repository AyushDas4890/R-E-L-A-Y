// The inbox: what needs this person (src/needsYou.ts), what happened on pages they can open (mentions, comments,
// replies, shares, assignments), and the messages about them.
import { useMemo, useState } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Badge } from '@astryxdesign/core/Badge';
import { Token } from '@astryxdesign/core/Token';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { ListItem } from '@astryxdesign/core/List';
import { Tab, TabList } from '@astryxdesign/core/TabList';
import { useRelayCtx } from '../../ctx.ts';
import { localDay } from '../../dbquery.ts';
import type { InboxItem } from '../../types.ts';
import { needsYou, type Need, type NeedKind } from '../../needsYou.ts';
import { actorFromSnapshot } from '../../pipelineView.ts';
import { Avatar } from '../Avatar.tsx';
import { Icon, type IconName } from '../Icon.tsx';
import { PageFrame } from '../ui/PageHeader.tsx';
import { Rows, When } from '../ui/Rows.tsx';
import { ActivityView } from '../Views.tsx';

const NEED: Record<NeedKind, { label: string; color: 'red' | 'orange' | 'yellow' | 'green' | 'blue' | 'gray'; icon: IconName }> = {
  handoff: { label: 'To accept', color: 'orange', icon: 'route' },
  overdue: { label: 'Overdue', color: 'red', icon: 'clock' },
  blocked: { label: 'Blocked', color: 'red', icon: 'flag' },
  dueToday: { label: 'Due today', color: 'yellow', icon: 'calendar' },
  ready: { label: 'Ready', color: 'green', icon: 'check' },
  mention: { label: 'Mention', color: 'blue', icon: 'message' },
  dm: { label: 'Message', color: 'blue', icon: 'message' },
  page: { label: 'Page', color: 'gray', icon: 'file' },
};

const VERB: Record<InboxItem['kind'], string> = {
  mention: 'mentioned you in',
  comment: 'commented on',
  reply: 'replied to you on',
  share: 'shared',
  assigned: 'assigned you to',
  reminder: 'reminder:',
  notify: 'notified you about',
  request: 'asked for access to',
  suggestion: 'suggested an edit on',
};

// What needs this person and how to get to each one; the Overview shows the top of the same list.
export function useNeeds(onOpenPage: (id: string) => void) {
  const { snap, send, openChannel, openThread, openPipelineItem, openDecision } = useRelayCtx();
  const needs = useMemo(() => needsYou({
    me: snap.me, today: localDay(), now: Date.now(), actor: actorFromSnapshot(snap), pipelines: snap.pipelines,
    decisions: snap.decisions ?? [], messages: snap.messages, channels: snap.channels, groups: snap.groups, lastRead: snap.prefs.lastRead, inbox: snap.inbox,
    nameOf: (id) => snap.users[id]?.name ?? 'Someone',
  }), [snap]);
  const openNeed = (n: Need) => {
    const t = n.target;
    if (t.kind === 'item') openPipelineItem(t.id);
    else if (t.kind === 'decision') openDecision(t.id);
    else if (t.kind === 'page') { send({ t: 'inboxRead', id: t.inboxId }); onOpenPage(t.id); }
    else {
      openChannel(t.id);
      if (t.threadId && snap.messages.some((m) => m.id === t.threadId)) openThread(t.threadId);
    }
  };
  return { needs, openNeed };
}

export function NeedRow({ need: n, onOpen }: { need: Need; onOpen: (n: Need) => void }) {
  const { snap } = useRelayCtx();
  const { label, color, icon } = NEED[n.kind];
  return (
    <ListItem
      label={<Text weight="semibold" maxLines={1}>{n.title}</Text>}
      description={n.detail}
      startContent={n.by ? <Avatar user={snap.users[n.by]} size={32} /> : <span className="page-mark" aria-hidden><Icon n={icon} size={16} /></span>}
      endContent={<HStack gap={2} vAlign="center"><span className="page-kind"><Token size="sm" color={color} label={label} /></span>{n.kind === 'dueToday' ? <When text="Today" /> : <When at={n.at} />}</HStack>}
      onClick={() => onOpen(n)}
    />
  );
}

export function InboxView({ onOpen }: { onOpen: (id: string) => void }) {
  const { snap } = useRelayCtx();
  const [tab, setTab] = useState<'needs' | 'updates' | 'messages'>('needs');
  const { needs, openNeed } = useNeeds(onOpen);
  const unread = snap.inbox.filter((i) => !i.read).length;
  return (
    <PageFrame
      title="Inbox"
      description="What is waiting on you, and what people said to you or about your work."
      tabs={(
        <TabList value={tab} onChange={(v) => setTab(v as typeof tab)} aria-label="Inbox">
          <Tab value="needs" label="Needs you" endContent={needs.length > 0 ? <Badge label={needs.length} /> : undefined} />
          <Tab value="updates" label="Page updates" endContent={unread > 0 ? <Badge label={unread} /> : undefined} />
          <Tab value="messages" label="Messages" />
        </TabList>
      )}
    >
      {tab === 'messages' ? <ActivityView /> : tab === 'updates' ? <PageUpdates onOpen={onOpen} unread={unread} /> : needs.length === 0 ? (
        <EmptyState headingLevel={2} icon={<Icon n="check" size={24} />} title="Nothing needs you right now"
          description="Handoffs to accept, late or blocked work, decisions that are due, and unread mentions and messages show up here, most urgent first." />
      ) : (
        <Rows label="Needs you">{needs.map((n) => <NeedRow key={n.key} need={n} onOpen={openNeed} />)}</Rows>
      )}
    </PageFrame>
  );
}

function PageUpdates({ onOpen, unread }: { onOpen: (id: string) => void; unread: number }) {
  const { snap, send } = useRelayCtx();
  const items = [...snap.inbox].reverse();
  const title = (pageId: string): string => {
    const [pid, rid] = pageId.split('.');
    const n = snap.pages.find((p) => p.id === pid);
    return rid ? `a row in ${n?.title || 'Untitled'}` : n?.title || 'a page';
  };
  if (items.length === 0) return (
    <EmptyState headingLevel={2} icon={<Icon n="file" size={24} />} title="No page updates"
      description="Mentions, comments, replies, shares and assignments on pages show up here." />
  );
  return (
    <VStack gap={2}>
      <HStack gap={2} hAlign="between" vAlign="center" wrap="wrap">
        <Text type="supporting">{unread ? `${unread} unread` : 'All read'}</Text>
        <HStack gap={2}>
          <Button size="sm" variant="ghost" label="Mark all as read" isDisabled={unread === 0} onClick={() => send({ t: 'inboxRead', id: 'all' })} />
          <Button size="sm" variant="ghost" label="Archive all" onClick={() => send({ t: 'inboxArchive', id: 'all' })} />
        </HStack>
      </HStack>
      <Rows label="Page updates">
        {items.map((i) => {
          const who = snap.users[i.by]?.name ?? 'Someone';
          const line = i.pageId ? `${who} ${VERB[i.kind]} ${title(i.pageId)}${i.kind === 'share' ? ' with you' : ''}` : `${who} ${i.text}`;
          const quote = i.pageId && i.text && i.kind !== 'share' && i.kind !== 'assigned' ? i.text.replace(/@\[([A-Za-z0-9_-]+)\]/g, (_m, id: string) => `@${snap.users[id]?.name ?? 'someone'}`) : undefined;
          return (
            <ListItem
              key={i.id}
              label={<Text weight={i.read ? 'normal' : 'semibold'} color={i.read ? 'secondary' : 'primary'} maxLines={2}>{line}</Text>}
              description={quote}
              startContent={<HStack gap={2} vAlign="center"><i className={`page-dot ${i.read ? '' : 'on'}`} role="img" aria-label={i.read ? 'Read' : 'Unread'} /><Avatar user={snap.users[i.by]} size={32} /></HStack>}
              endContent={<HStack gap={1} vAlign="center"><When at={i.at} /><IconButton size="sm" variant="ghost" label="Archive" tooltip="Archive" icon={<Icon n="inbox" size={15} />} onClick={() => send({ t: 'inboxArchive', id: i.id })} /></HStack>}
              // A read note with no page behind it has nowhere to go.
              onClick={i.pageId || !i.read ? () => { if (!i.read) send({ t: 'inboxRead', id: i.id }); if (i.pageId) onOpen(i.pageId); } : undefined}
            />
          );
        })}
      </Rows>
    </VStack>
  );
}
