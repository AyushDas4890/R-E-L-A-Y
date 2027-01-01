// Every thread someone follows, the ones with something new first. The server sends the list, because threads can be
// older than the messages this tab has.
import { useEffect, useState } from 'react';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { ListItem } from '@astryxdesign/core/List';
import { Text } from '@astryxdesign/core/Text';
import { Badge } from '@astryxdesign/core/Badge';
import { useRelayCtx } from '../ctx.ts';
import { channelLabel } from '../format.tsx';
import { gistOf } from '../premium.ts';
import type { ServerEvent } from '../types.ts';
import { Avatar } from './Avatar.tsx';
import { Icon } from './Icon.tsx';
import { InboxTabs } from './ui/InboxTabs.tsx';
import { PageFrame } from './ui/PageHeader.tsx';
import { Rows, When } from './ui/Rows.tsx';

type Threads = Extract<ServerEvent, { t: 'threads' }>['threads'];

export function ThreadsView() {
  const { snap, send, listen, loadThread, online } = useRelayCtx();
  const [threads, setThreads] = useState<Threads | null>(null);
  useEffect(() => listen((ev) => { if (ev.t === 'threads') setThreads(ev.threads); }), [listen]);
  // Asked again when a reply arrives, or when what is followed or read changes.
  const replies = snap.messages.reduce((n, m) => n + (m.threadId ? 1 : 0), 0);
  useEffect(() => {
    if (!online) return;
    const t = setTimeout(() => send({ t: 'threads' }), threads ? 250 : 0);
    return () => clearTimeout(t);
  }, [replies, snap.prefs.threads, online, send]);
  return (
    <PageFrame title="Inbox" description="Threads you started, answered or were mentioned in." tabs={<InboxTabs value="threads" />}>
      {!threads ? <div className="part-wait" role="status" aria-label="Loading" />
        : threads.length === 0 ? <EmptyState headingLevel={2} icon={<Icon n="message" size={24} />} title="No threads yet" description="Reply to a message in a thread, or follow one, and it shows up here." />
        : (
          <Rows label="Threads you follow">
            {threads.map(({ parent, replies: last, count, unread }) => {
              const ch = snap.channels[parent.channelId];
              const newest = last[last.length - 1];
              return (
                <ListItem
                  key={parent.id}
                  align="start"
                  label={<Text weight={unread ? 'semibold' : 'medium'} maxLines={1}>{gistOf(parent, snap.users) || 'Shared a file'}</Text>}
                  description={(
                    <span className="thread-row">
                      <span>{snap.users[parent.userId]?.name ?? 'Someone'} in {ch ? `${ch.kind === 'dm' ? '' : '#'}${channelLabel(ch, snap.users, snap.me)}` : 'a conversation'} · {count} {count === 1 ? 'reply' : 'replies'}</span>
                      {newest && <span><b>{snap.users[newest.userId]?.name ?? 'Someone'}:</b> {gistOf(newest, snap.users).slice(0, 160) || 'Shared a file'}</span>}
                    </span>
                  )}
                  startContent={<Avatar user={snap.users[parent.userId]} size={32} />}
                  endContent={<span className="thread-row-end">{newest && <When at={newest.ts} />}{unread > 0 && <Badge label={`${unread} new`} />}</span>}
                  onClick={() => loadThread(parent.id)}
                />
              );
            })}
          </Rows>
        )}
    </PageFrame>
  );
}
