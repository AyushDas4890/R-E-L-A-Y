// My tasks: everything assigned to you, wherever it lives (database rows, channel lists, pipeline items and
// decisions), grouped by when it is due. Tick one to mark it done where it lives; open one to go to it.
// The list is worked out in src/myTasks.ts; database rows come from the server, which checks access.
import { useEffect, useState } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Token } from '@astryxdesign/core/Token';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { List, ListItem } from '@astryxdesign/core/List';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { useRelayCtx } from '../ctx.ts';
import { groupTasks, myTasks, type MyTask } from '../myTasks.ts';
import type { MyRowTask } from '../types.ts';

const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const KIND: Record<MyTask['target']['kind'], string> = { row: 'Database', list: 'Channel list', item: 'Pipeline', decision: 'Decision' };

export function MyTasksView({ onOpenPage }: { onOpenPage: (id: string) => void }) {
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

  const today = localToday();
  const tasks = myTasks({ me: snap.me, rows: rows ?? [], lists: snap.lists, channels: snap.channels, pipelines: snap.pipelines, decisions: snap.decisions ?? [] })
    .filter((t) => !ticked.has(t.key));
  const groups = groupTasks(tasks, today);

  const open = (t: MyTask) => {
    const g = t.target;
    if (g.kind === 'row') onOpenPage(g.pageId);
    else if (g.kind === 'list') openChannel(g.channelId);
    else if (g.kind === 'item') openPipelineItem(g.id);
    else openDecision(g.id);
  };
  // Pipeline items move through stages, so they are finished from the pipeline, not ticked off here.
  const canTick = (t: MyTask) => t.target.kind === 'list' || t.target.kind === 'decision' || (t.target.kind === 'row' && !!t.target.done);
  const tick = (t: MyTask) => {
    const g = t.target;
    if (g.kind === 'row' && g.done) send({ t: 'rowUpdate', id: g.dbId, rowId: g.rowId, props: { [g.done.prop]: g.done.value } });
    else if (g.kind === 'list') send({ t: 'listItem', channelId: g.channelId, id: g.id, patch: { status: 'done' } });
    else if (g.kind === 'decision') send({ t: 'decision', id: g.id, op: 'status', status: 'done' });
    else return;
    setTicked((s) => new Set(s).add(t.key));
  };
  const dueText = (due?: string) => {
    if (!due) return '';
    if (due === today) return 'Today';
    return new Date(`${due}T00:00:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
  };

  return (
    <VStack gap={4} padding={6}>
      <HStack gap={2} hAlign="between" vAlign="center" wrap="wrap">
        <VStack gap={1}>
          <Heading level={1}>My tasks</Heading>
          <Text type="supporting" as="p">Everything assigned to you, from databases, channel lists, pipelines and decisions, in one list.</Text>
        </VStack>
        <Button label="Refresh" size="sm" onClick={() => send({ t: 'myTasks' })} />
      </HStack>
      {rows === null ? (
        <Text type="supporting">Gathering your tasks…</Text>
      ) : groups.length === 0 ? (
        <EmptyState headingLevel={2} title="Nothing assigned to you"
          description="When someone puts your name on a task, in a database, a channel’s list, a pipeline item or a decision, it shows up here." />
      ) : groups.map((g) => (
        <VStack key={g.id} gap={2}>
          <HStack gap={2} vAlign="center">
            <Heading level={2}>{g.label}</Heading>
            <Token size="sm" label={String(g.tasks.length)} />
          </HStack>
          <List aria-label={g.label}>
            {g.tasks.map((t) => (
              <ListItem key={t.key} itemKey={t.key} label={t.title}
                description={`${KIND[t.target.kind]} · ${t.where}${t.due ? ` · due ${dueText(t.due)}` : ''}`}
                startContent={canTick(t) ? <CheckboxInput label={`Mark “${t.title}” done`} isLabelHidden value={false} onChange={() => tick(t)} />
                  // A pipeline item finishes on its last stage, with its checklist, so it can't be ticked off here.
                  : t.target.kind === 'item' ? <CheckboxInput label={`Mark “${t.title}” done`} isLabelHidden value={false} isDisabled disabledMessage="Finish it from the pipeline" />
                    : undefined}
                endContent={<Button size="sm" variant="ghost" label="Open" onClick={() => open(t)} />} />
            ))}
          </List>
        </VStack>
      ))}
    </VStack>
  );
}
