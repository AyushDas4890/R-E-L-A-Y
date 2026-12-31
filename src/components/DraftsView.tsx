// What someone wrote but hasn't sent: drafts, which wait in this browser (src/unsent.ts), and messages that go out
// later, which wait on the server.
import { clockOptions } from '../personal.ts';
import { useSyncExternalStore } from 'react';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { Heading } from '@astryxdesign/core/Heading';
import { HStack } from '@astryxdesign/core/HStack';
import { IconButton } from '@astryxdesign/core/IconButton';
import { ListItem } from '@astryxdesign/core/List';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import { useRelayCtx } from '../ctx.ts';
import { confirmDialog } from '../dialogs.ts';
import { channelLabel, RichText } from '../format.tsx';
import { decodeMentions, encodeMentions } from '../mentions.ts';
import { canPost, gistOf } from '../premium.ts';
import type { Scheduled } from '../types.ts';
import { addToDraft, draftsVersion, dropDraft, listDrafts, onDrafts } from '../unsent.ts';
import { Icon } from './Icon.tsx';
import { PageFrame } from './ui/PageHeader.tsx';
import { Rows, When } from './ui/Rows.tsx';

const later = (at: number) => new Date(at).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', ...clockOptions() });

export function DraftsView() {
  const { snap, send, openChannel, loadThread } = useRelayCtx();
  useSyncExternalStore(onDrafts, draftsVersion);
  const drafts = listDrafts(snap.workspace.id);
  const scheduled = [...snap.scheduled].sort((a, b) => a.at - b.at);
  const place = (channelId: string) => {
    const ch = snap.channels[channelId];
    return !ch ? 'A conversation you can’t open now' : `${ch.kind === 'dm' ? '' : '#'}${channelLabel(ch, snap.users, snap.me)}`;
  };
  const open = (channelId: string, threadId?: string) => {
    if (!snap.channels[channelId]) return;
    openChannel(channelId);
    if (threadId) loadThread(threadId);
  };
  const discard = async (channelId: string, threadId?: string) => {
    if (await confirmDialog({ title: 'Delete this draft?', message: 'It can’t be brought back.', confirmLabel: 'Delete', danger: true })) dropDraft(snap.workspace.id, channelId, threadId);
  };
  const cancel = async (s: Scheduled) => {
    if (await confirmDialog({ title: 'Cancel this message?', message: 'It won’t be sent, and its text is deleted.', confirmLabel: 'Cancel message', cancelLabel: 'Keep it', danger: true })) send({ t: 'unschedule', id: s.id });
  };
  // Back into the composer, below anything already written there.
  const edit = (s: Scheduled) => {
    const { text, mentions } = decodeMentions(s.text, snap.users, snap.groups);
    // A name at the very end gets the space it has after being picked; without it the composer offers names again.
    addToDraft(snap.workspace.id, s.channelId, { text: mentions.some((m) => text.endsWith(m.label)) ? `${text} ` : text, mentions });
    send({ t: 'unschedule', id: s.id });
    openChannel(s.channelId);
  };
  // Reminders wait in the conversation with Relay Bot: they are its words, not a message to change.
  const editable = (s: Scheduled) => {
    const ch = snap.channels[s.channelId];
    return !!ch && !(ch.kind === 'dm' && ch.members.includes('relaybot')) && canPost(ch, snap.users[snap.me]) && (ch.kind === 'dm' || ch.members.includes(snap.me));
  };
  return (
    <PageFrame title="Drafts" description="Messages you haven’t sent yet, and the ones set to go out later.">
      {!drafts.length && !scheduled.length
        ? <EmptyState headingLevel={2} icon={<Icon n="pencil" size={24} />} title="No drafts" description="Start a message and leave it: it waits here, in this browser, until you send it or sign out." />
        : (
          <VStack gap={6}>
            {drafts.length > 0 && (
              <VStack gap={2}>
                <Heading level={2}>Drafts</Heading>
                <Rows label="Drafts">
                  {drafts.map((d) => {
                    const parent = d.threadId ? snap.messages.find((m) => m.id === d.threadId) : undefined;
                    const files = d.files.length ? d.files.map((f) => f.name).join(', ') : '';
                    return (
                      <ListItem
                        key={`${d.channelId}/${d.threadId ?? ''}`}
                        align="start"
                        label={<Text maxLines={1}><Text weight="semibold">{place(d.channelId)}</Text>{d.threadId && <Text color="secondary"> Thread{parent ? `: ${gistOf(parent, snap.users).slice(0, 80)}` : ''}</Text>}</Text>}
                        description={<span className="page-quote"><RichText text={encodeMentions(d.text, d.mentions ?? []) || files} users={snap.users} groups={snap.groups} /></span>}
                        startContent={<Icon n={d.threadId ? 'reply' : 'pencil'} size={16} />}
                        endContent={(
                          <HStack gap={1} vAlign="center">
                            <When at={d.at} />
                            <IconButton size="sm" variant="ghost" label="Delete draft" tooltip="Delete draft" icon={<Icon n="trash" size={15} />} onClick={() => void discard(d.channelId, d.threadId)} />
                          </HStack>
                        )}
                        onClick={() => open(d.channelId, d.threadId)}
                      />
                    );
                  })}
                </Rows>
              </VStack>
            )}
            {scheduled.length > 0 && (
              <VStack gap={2}>
                <Heading level={2}>Scheduled</Heading>
                <Rows label="Scheduled messages">
                  {scheduled.map((s) => (
                    <ListItem
                      key={s.id}
                      align="start"
                      label={<Text maxLines={1}><Text weight="semibold">{place(s.channelId)}</Text></Text>}
                      description={<span className="page-quote"><RichText text={s.text} users={snap.users} groups={snap.groups} /></span>}
                      startContent={<Icon n="clock" size={16} />}
                      endContent={(
                        <HStack gap={1} vAlign="center">
                          <When text={later(s.at)} />
                          {editable(s) && <IconButton size="sm" variant="ghost" label="Edit" tooltip="Edit: back to your drafts" icon={<Icon n="pencil" size={15} />} onClick={() => edit(s)} />}
                          <IconButton size="sm" variant="ghost" label="Cancel message" tooltip="Cancel message" icon={<Icon n="trash" size={15} />} onClick={() => void cancel(s)} />
                        </HStack>
                      )}
                      onClick={() => open(s.channelId)}
                    />
                  ))}
                </Rows>
              </VStack>
            )}
          </VStack>
        )}
    </PageFrame>
  );
}
