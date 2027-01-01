// My tasks: everything assigned to you, wherever it lives (database rows, channel lists, pipeline items and
// decisions), grouped by when it is due. Tick one to mark it done where it lives; open one to go to it.
// The list is worked out in src/myTasks.ts; database rows come from the server, which checks access.
import { useEffect, useState } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { ListItem } from '@astryxdesign/core/List';
import { Skeleton } from '@astryxdesign/core/Skeleton';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { useRelayCtx } from '../ctx.ts';
import { localDay } from '../dbquery.ts';
import { groupTasks, myTasks, type MyTask } from '../myTasks.ts';
import type { MyRowTask } from '../types.ts';
import { dayName } from '../when.ts';
import { Icon } from './Icon.tsx';
import { InboxTabs } from './ui/InboxTabs.tsx';
import { PageFrame } from './ui/PageHeader.tsx';
import { Rows, When } from './ui/Rows.tsx';

const KIND: Record<MyTask['target']['kind'], string> = { row: 'Database', list: 'Channel list', item: 'Pipeline', decision: 'Decision' };

// This person's tasks and what can be done with one; the Overview shows the urgent part of the same list.
export function useMyTasks(onOpenPage: (id: string) => void) {
  const { snap, send, listen, openChannel, openPipelineItem, openDecision } = useRelayCtx();
  const [rows, setRows] = useState<MyRowTask[] | null>(null);
  // Ticked here a moment ago: hidden at once, before the change comes back.
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    const off = listen((ev) => { if (ev.t === 'myTasks') setRows(ev.rows); });
    send({ t: 'myTasks' });
    // Rows change in other tabs and by automations; a light refresh keeps the list honest.
    const again = window.setInterval(() => send({ t: 'myTasks' }), 60_000);
    return () => { off(); window.clearInterval(again); };
  }, [listen, send]);

  const tasks = myTasks({ me: snap.me, rows: rows ?? [], lists: snap.lists, channels: snap.channels, pipelines: snap.pipelines, decisions: snap.decisions ?? [] })
    .filter((t) => !ticked.has(t.key));
  const open = (t: MyTask) => {
    const g = t.target;
    if (g.kind === 'row') onOpenPage(g.pageId);
    else if (g.kind === 'list') openChannel(g.channelId);
    else if (g.kind === 'item') openPipelineItem(g.id);
    else openDecision(g.id);
  };
  const tick = (t: MyTask) => {
    const g = t.target;
    if (g.kind === 'row' && g.done) send({ t: 'rowUpdate', id: g.dbId, rowId: g.rowId, props: { [g.done.prop]: g.done.value } });
    else if (g.kind === 'list') send({ t: 'listItem', channelId: g.channelId, id: g.id, patch: { status: 'done' } });
    else if (g.kind === 'decision') send({ t: 'decision', id: g.id, op: 'status', status: 'done' });
    else return;
    setTicked((s) => new Set(s).add(t.key));
  };
  return { tasks, loading: rows === null, open, tick, refresh: () => send({ t: 'myTasks' }) };
}

// Why a task can't be ticked off from a list, or '' when it can.
const tickBlocked = (t: MyTask) => t.target.kind === 'item' ? 'Finish it from the pipeline' : t.target.kind === 'row' && !t.target.done ? 'Finish it in its database' : '';

export function TaskRow({ task: t, today, onOpen, onTick }: { task: MyTask; today: string; onOpen: (t: MyTask) => void; onTick: (t: MyTask) => void }) {
  const blocked = tickBlocked(t);
  return (
    <ListItem
      label={t.title}
      description={KIND[t.target.kind] === t.where ? t.where : `${KIND[t.target.kind]} · ${t.where}`}
      startContent={<CheckboxInput label={`Mark “${t.title}” done`} isLabelHidden value={false} isDisabled={!!blocked} disabledMessage={blocked || undefined} onChange={() => onTick(t)} />}
      endContent={t.due ? <span className={t.due < today ? 'page-late' : undefined}><When text={dayName(t.due, today)} /></span> : undefined}
      onClick={() => onOpen(t)}
    />
  );
}

export function RowsLoading({ label }: { label: string }) {
  return (
    <VStack gap={3} role="status" aria-label={label}>
      {[0, 1, 2].map((i) => <Skeleton key={i} index={i} height={40} />)}
    </VStack>
  );
}

export function MyTasksView({ onOpenPage }: { onOpenPage: (id: string) => void }) {
  const { tasks, loading, open, tick, refresh } = useMyTasks(onOpenPage);
  const today = localDay();
  return (
    <PageFrame
      title="Inbox"
      tabs={<InboxTabs value="tasks" />}
      description="Everything assigned to you in databases, channel lists, pipelines and decisions."
      actions={<Button variant="ghost" label="Refresh" onClick={refresh} />}
    >
      {loading ? <RowsLoading label="Gathering your tasks" /> : tasks.length === 0 ? (
        <EmptyState headingLevel={2} icon={<Icon n="checkSquare" size={24} />} title="Nothing assigned to you"
          description="When someone puts your name on a task in a database, a channel’s list, a pipeline item or a decision, it shows up here." />
      ) : (
        <VStack gap={6}>
          {groupTasks(tasks, today).map((g) => (
            <VStack key={g.id} as="section" gap={1}>
              <HStack gap={2} vAlign="center">
                <Heading level={2} className="page-section">{g.label}</Heading>
                <Badge label={g.tasks.length} variant={g.id === 'overdue' ? 'red' : 'neutral'} />
              </HStack>
              <Rows label={g.label}>{g.tasks.map((t) => <TaskRow key={t.key} task={t} today={today} onOpen={open} onTick={tick} />)}</Rows>
            </VStack>
          ))}
        </VStack>
      )}
    </PageFrame>
  );
}
