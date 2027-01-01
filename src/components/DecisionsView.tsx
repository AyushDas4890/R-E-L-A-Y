// Decisions: what conversations agreed on, who owns making it happen, by when, and whether it happened. Each one
// links back to its conversation and, when a pipeline item does the work, to that item; it is done when the
// item finishes. Built on Astryx. The server applies every rule (server/decisionRuntime.ts).
import { useEffect, useState, type ComponentProps } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Token } from '@astryxdesign/core/Token';
import { Selector } from '@astryxdesign/core/Selector';
import { TextInput } from '@astryxdesign/core/TextInput';
import { TextArea } from '@astryxdesign/core/TextArea';
import { DateInput } from '@astryxdesign/core/DateInput';
import { Card } from '@astryxdesign/core/Card';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { List, ListItem } from '@astryxdesign/core/List';
import { Collapsible } from '@astryxdesign/core/Collapsible';
import { ScrollableArea } from '@astryxdesign/core/ScrollableArea';
import { ToggleButton, ToggleButtonGroup } from '@astryxdesign/core/ToggleButton';
import { useRelayCtx } from '../ctx.ts';
import { channelLabel } from '../format.tsx';
import {
  DECISION_FILTERS, DECISION_LIMITS, decisionOverdue, entryText, matchesDecision, mayChange, passesDecision,
  type Decision, type DecisionEvent, type DecisionFilter,
} from '../decisions.ts';
import { localDay } from '../dbquery.ts';
import { itemFromMessage } from '../pipelineView.ts';
import { isAdmin } from '../premium.ts';
import type { Channel, Message, Snapshot } from '../types.ts';
import { dayName } from '../when.ts';
import { Icon } from './Icon.tsx';
import { FormDialog } from './ui/FormDialog.tsx';
import { PageFrame } from './ui/PageHeader.tsx';

type DateValue = ComponentProps<typeof DateInput>['value'];

// People who can see a channel: its members, or everyone for a public one (the server checks again).
function peopleIn(snap: Snapshot, ch: Channel | undefined) {
  return Object.values(snap.users).filter((u) => !u.bot && !u.inactive && (!ch || ch.kind === 'public' || ch.members.includes(u.id)));
}

export function DecisionsView({ openDecision, onOpened }: { openDecision?: string | null; onOpened?: () => void }) {
  const { snap } = useRelayCtx();
  // Decisions in conversations this person still has (one they left may linger until the next snapshot).
  const all = (snap.decisions ?? []).filter((d) => Object.hasOwn(snap.channels, d.channelId));
  const [filter, setFilter] = useState<DecisionFilter>(() => (openDecision ? 'all' : 'open'));
  const [query, setQuery] = useState('');
  const [recording, setRecording] = useState(false);
  const [focus, setFocus] = useState<string | null>(openDecision ?? null);
  useEffect(() => { if (openDecision) { setFocus(openDecision); setFilter('all'); onOpened?.(); } }, [openDecision, onOpened]);
  const counts = new Map(DECISION_FILTERS.map((f) => [f.value, all.filter((d) => passesDecision(f.value, d, snap.me, localDay())).length]));
  const shown = all.filter((d) => passesDecision(filter, d, snap.me, localDay()) && matchesDecision(d, query))
    .sort((a, b) => Number(b.id === focus) - Number(a.id === focus) || (a.status === 'open' ? 0 : 1) - (b.status === 'open' ? 0 : 1) || (a.due ?? '9999') .localeCompare(b.due ?? '9999') || b.createdAt - a.createdAt);

  return (
    <PageFrame
      title="Decisions"
      description="What your conversations agreed on, who makes it happen and by when."
      actions={<Button variant="primary" label="Record a decision" icon={<Icon n="plus" size={15} />} onClick={() => setRecording(true)} />}
      // With nothing recorded there is nothing to filter.
      toolbar={all.length > 0 ? (
        <HStack gap={2} wrap="wrap" vAlign="center" hAlign="between">
          <ScrollableArea axis="inline" label="Filters" className="pipeline-filters">
            <ToggleButtonGroup label="Show decisions" size="sm" value={filter} onChange={(v) => setFilter(typeof v === 'string' ? (v as DecisionFilter) : 'open')}>
              {DECISION_FILTERS.map((f) => <ToggleButton key={f.value} value={f.value} label={`${f.label} ${counts.get(f.value) ?? 0}`} />)}
            </ToggleButtonGroup>
          </ScrollableArea>
          <TextInput type="search" label="Find a decision" isLabelHidden size="sm" width="min(260px, 100%)" placeholder="Find a decision" hasClear value={query} onChange={setQuery} />
        </HStack>
      ) : undefined}
    >
      {all.length === 0 ? (
        <EmptyState headingLevel={2} icon={<Icon n="gavel" size={24} />} title="No decisions yet"
          description="When a conversation settles something, use “Record decision” on the message. It gets an owner and a due date, and you can see whether it happened."
          actions={<Button label="Record a decision" onClick={() => setRecording(true)} />} />
      ) : shown.length === 0 ? (
        <EmptyState headingLevel={2} title={query ? `No decision matches “${query}”` : 'No decisions here'} description="Try another filter or search."
          actions={<Button label="Show all decisions" onClick={() => { setFilter('all'); setQuery(''); }} />} />
      ) : (
        <VStack gap={3}>
          {shown.map((d) => <DecisionCard key={d.id} d={d} focused={d.id === focus} />)}
        </VStack>
      )}
      {recording && <RecordDecision onClose={() => setRecording(false)} />}
    </PageFrame>
  );
}

function DecisionCard({ d, focused }: { d: Decision; focused: boolean }) {
  const { snap, send, openChannel, openThread, openPipelineItem } = useRelayCtx();
  const op = (ev: Omit<DecisionEvent, 't' | 'id'>) => send({ t: 'decision', id: d.id, ...ev });
  const ch = snap.channels[d.channelId];
  const editable = mayChange(d, snap.me, isAdmin(snap.users[snap.me]));
  const item = d.itemId ? snap.pipelines.items.find((i) => i.id === d.itemId) : undefined;
  const nameOf = (id: string) => snap.users[id]?.name ?? 'Someone';
  const [editing, setEditing] = useState(false);
  const [dropping, setDropping] = useState(false);
  const [why, setWhy] = useState('');
  const openSource = () => {
    openChannel(d.channelId);
    if (d.source && snap.messages.some((x) => x.id === d.source!.threadId)) openThread(d.source.threadId);
  };
  // Items it can be tracked by: active ones in pipelines this person sees.
  const items = snap.pipelines.items.filter((i) => i.state === 'active' || i.id === d.itemId);
  const pipelineName = (pid: string) => snap.pipelines.pipelines.find((p) => p.id === pid)?.name ?? '';
  return (
    <Card padding={4} className={focused ? 'decision-focus' : undefined}>
      <VStack gap={3}>
        <VStack gap={1}>
          <HStack gap={2} hAlign="between" vAlign="start">
            <Heading level={2} className="page-section page-names">{d.title}</Heading>
            <HStack gap={1}>
              {decisionOverdue(d, localDay()) && <Token size="sm" color="red" label="Overdue" />}
              {!d.owner && d.status === 'open' && <Token size="sm" color="yellow" label="No owner" />}
              <Token size="sm" color={d.status === 'done' ? 'green' : d.status === 'dropped' ? 'gray' : 'blue'} label={d.status === 'done' ? 'Done' : d.status === 'dropped' ? 'Dropped' : 'Open'} />
            </HStack>
          </HStack>
          <Text type="supporting">In {ch ? (ch.kind === 'dm' ? channelLabel(ch, snap.users, snap.me) : `#${ch.name}`) : 'a conversation'} · recorded by {nameOf(d.createdBy)} on {new Date(d.createdAt).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}</Text>
        </VStack>
        {d.detail && d.detail !== d.title && <Text as="p">{d.detail.replace(/<@([\w-]+)>/g, (_, id: string) => `@${nameOf(id)}`)}</Text>}
        {editing && editable && d.status === 'open' ? (
          <HStack gap={3} wrap="wrap" vAlign="end">
            <Selector label="Owner" hasClear placeholder="Nobody yet" options={peopleIn(snap, ch).map((u) => ({ value: u.id, label: u.name }))} value={d.owner ?? null}
              onChange={(v: string | null) => op({ op: 'update', owner: v ?? null })} />
            <DateInput label="Due" value={d.due as DateValue} onChange={(v) => op({ op: 'update', due: v ?? null })} />
            <Selector label="Tracked in Pipelines" hasClear placeholder={items.length ? 'Not tracked' : 'No items you can see'} isDisabled={!items.length}
              options={items.map((i) => ({ value: i.id, label: `${i.title} (${pipelineName(i.pipelineId)})` }))} value={item ? item.id : null}
              onChange={(v: string | null) => op({ op: 'link', itemId: v ?? null })} />
            <Button size="sm" variant="ghost" label="Close" onClick={() => setEditing(false)} />
          </HStack>
        ) : (
          <HStack gap={4} wrap="wrap" vAlign="center">
            <Text><Text color="secondary">Owner</Text> {d.owner ? nameOf(d.owner) : 'Nobody yet'}</Text>
            <Text><Text color="secondary">Due</Text> {d.due ? dayName(d.due, localDay()) : 'No date'}</Text>
            {d.itemId && <Text><Text color="secondary">Tracked by</Text> {item ? item.title : 'a pipeline item you can’t see'}</Text>}
          </HStack>
        )}
        <HStack gap={2} wrap="wrap">
          {editable && d.status === 'open' && <Button size="sm" label="Mark done" icon={<Icon n="check" size={14} />} onClick={() => op({ op: 'status', status: 'done' })} />}
          {editable && d.status === 'open' && !editing && <Button size="sm" variant="ghost" label="Edit" aria-label={`Edit ${d.title}`} onClick={() => setEditing(true)} />}
          {editable && d.status === 'open' && <Button size="sm" variant="ghost" label="Drop" onClick={() => setDropping(true)} />}
          {editable && d.status !== 'open' && <Button size="sm" label="Reopen" onClick={() => op({ op: 'status', status: 'open' })} />}
          {ch && <Button size="sm" variant="ghost" label="Open the conversation" onClick={openSource} />}
          {item && <Button size="sm" variant="ghost" label="Open the item" onClick={() => openPipelineItem(item.id)} />}
        </HStack>
        {dropping && (
          <HStack gap={2} vAlign="end" wrap="wrap">
            <TextInput label="Why is it dropped?" value={why} onChange={setWhy} onEnter={() => { if (why.trim()) { op({ op: 'status', status: 'dropped', note: why.trim() }); setDropping(false); } }} />
            <Button size="sm" label="Drop it" isDisabled={!why.trim()} onClick={() => { op({ op: 'status', status: 'dropped', note: why.trim() }); setDropping(false); }} />
            <Button size="sm" variant="ghost" label="Cancel" onClick={() => setDropping(false)} />
          </HStack>
        )}
        <Collapsible defaultIsOpen={false} trigger={<Text type="supporting" size="sm">History ({d.history.length})</Text>}>
          <List density="compact">
            {[...d.history].reverse().map((e, i) => <ListItem key={i} label={entryText(e, nameOf)} description={new Date(e.at).toLocaleString()} />)}
          </List>
        </Collapsible>
      </VStack>
    </Card>
  );
}

// Records a decision: from a message (its first line suggests the title, the message is the detail), or from the
// Decisions page in a conversation you pick.
export function RecordDecision({ message, onClose }: { message?: Message; onClose: () => void }) {
  const { snap, send } = useRelayCtx();
  const [made] = useState(() => (message ? itemFromMessage(message.text, snap.users, snap.groups) : { title: '', notes: '' }));
  const channels = Object.values(snap.channels).filter((c) => c.kind !== 'dm');
  const [channelId, setChannelId] = useState(message?.channelId ?? channels.find((c) => c.id === 'general')?.id ?? channels[0]?.id ?? '');
  const ch = snap.channels[channelId];
  const [title, setTitle] = useState(made.title);
  const [owner, setOwner] = useState<string | null>(null);
  const [due, setDue] = useState<string | null>(null);
  const problem = !title.trim() ? 'Say what was decided.' : title.trim().length > DECISION_LIMITS.title ? `Use ${DECISION_LIMITS.title} characters or fewer.` : !ch ? 'Pick a conversation.' : '';
  const record = () => {
    if (problem) return;
    send({ t: 'decision', op: 'create', title: title.trim(), owner, due, ...(message ? { messageId: message.id } : { channelId }) });
    onClose();
  };
  return (
    <FormDialog title="Record a decision" onClose={onClose}>
      <VStack gap={4}>
        <Text type="supporting">{message ? 'The message is kept with it, and a reply under the message says it was recorded.' : 'It belongs to a conversation: everyone in it can see the decision.'}</Text>
        {!message && <Selector label="Conversation" options={channels.map((c) => ({ value: c.id, label: `#${c.name}` }))} value={channelId} onChange={setChannelId} />}
        <TextArea label="What was decided" hasAutoFocus value={title} rows={2} onChange={setTitle} description={problem && title ? problem : undefined} />
        <Selector label="Owner" hasClear placeholder="Who makes it happen?" options={peopleIn(snap, ch).map((u) => ({ value: u.id, label: u.name }))} value={owner} onChange={setOwner} />
        <DateInput label="Due" value={due as DateValue} onChange={(v) => setDue(v ?? null)} />
        <HStack gap={2} hAlign="end">
          <Button variant="ghost" label="Cancel" onClick={onClose} />
          <Button variant="primary" label="Record" isDisabled={!!problem} onClick={record} />
        </HStack>
      </VStack>
    </FormDialog>
  );
}
