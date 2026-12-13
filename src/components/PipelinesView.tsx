// Pipelines: a board per pipeline (a column per stage), an item drawer with the handoff buttons the rules allow
// for you, and a dialog to set up a pipeline. Built on Astryx. The server applies every rule
// (server/pipelineRuntime.ts); this only shows what it would accept. Spec: docs/specs/2026-12-pipelines.md.
import { useEffect, useMemo, useState, type ComponentProps, type DragEvent, type ReactNode } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Token } from '@astryxdesign/core/Token';
import { Selector } from '@astryxdesign/core/Selector';
import { TextInput } from '@astryxdesign/core/TextInput';
import { TextArea } from '@astryxdesign/core/TextArea';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { DateInput } from '@astryxdesign/core/DateInput';
import { FileInput } from '@astryxdesign/core/FileInput';
import { ProgressBar } from '@astryxdesign/core/ProgressBar';
import { ClickableCard } from '@astryxdesign/core/ClickableCard';
import { Card } from '@astryxdesign/core/Card';
import { Banner } from '@astryxdesign/core/Banner';
import { Drawer, DrawerHeader } from '@astryxdesign/core/Drawer';
import { Layout, LayoutContent, LayoutFooter } from '@astryxdesign/core/Layout';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { List, ListItem } from '@astryxdesign/core/List';
import { Link } from '@astryxdesign/core/Link';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { ScrollableArea } from '@astryxdesign/core/ScrollableArea';
import { ToggleButton, ToggleButtonGroup } from '@astryxdesign/core/ToggleButton';
import { Table, proportional, type TableColumn } from '@astryxdesign/core/Table';
import { useRelayCtx } from '../ctx.ts';
import { promptDialog } from '../dialogs.ts';
import { checksAt, LIMITS, openDeps, progressOf, sees, stageIndex, stageOf, waitingFor, type Pipeline, type PipelineEvent, type Stage, type WorkItem } from '../pipelines.ts';
import { actorFromSnapshot, BOARD_FILTERS, columnsOf, daysOnStage, dropOn, durationText, flowOf, handoffsForSpace, matchesText, nextStep, overdue, passes, teamFromValue, teamName, teamOptions, teamValue, timelineText, type BoardFilter, type DropTarget, type NextStep, type StageFlow } from '../pipelineView.ts';
import { healthOf, HEALTH_KINDS, type HealthKind } from '../workHealth.ts';
import { onTeam } from '../pipelineSetup.ts';
import { draftFrom, PIPELINE_TEMPLATES } from '../pipelineTemplates.ts';
import { Icon } from './Icon.tsx';
import { FormDialog } from './ui/FormDialog.tsx';

const today = () => new Date().toISOString().slice(0, 10);
const readFile = (f: File) => new Promise<string>((ok, fail) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result));
  r.onerror = () => fail(r.error ?? new Error('read failed'));
  r.readAsDataURL(f);
});

export function PipelinesView({ spaceFilter, onClearFilter, openItem, onOpened }: { spaceFilter: string | null; onClearFilter: () => void; openItem?: string | null; onOpened?: () => void }) {
  const { snap, send } = useRelayCtx();
  const state = snap.pipelines;
  const me = useMemo(() => actorFromSnapshot(snap), [snap]);
  const live = state.pipelines.filter((p) => !p.archived);
  // Opened from elsewhere (a due date on the calendar): show that item's board with its drawer open.
  const [picked, setPicked] = useState<string | null>(() => state.items.find((i) => i.id === openItem)?.pipelineId ?? null);
  const pipeline = live.find((p) => p.id === picked) ?? live[0];
  const [open, setOpen] = useState<string | null>(openItem ?? null);
  useEffect(() => { if (openItem) onOpened?.(); }, [openItem, onOpened]);
  const [setup, setSetup] = useState<Pipeline | 'new' | null>(null);
  // After "Create pipeline", show the new one when it arrives: the one id that wasn't there before.
  const [knownIds, setKnownIds] = useState<string[] | null>(null);
  useEffect(() => {
    if (!knownIds) return;
    const fresh = live.find((p) => !knownIds.includes(p.id));
    if (fresh) { setPicked(fresh.id); setKnownIds(null); }
  }, [live, knownIds]);
  const item = state.items.find((i) => i.id === open);
  const itemPipeline = item && state.pipelines.find((p) => p.id === item.pipelineId);
  const space = spaceFilter ? snap.teamspaces.find((t) => t.id === spaceFilter) : undefined;
  const [filter, setFilter] = useState<BoardFilter>('all');
  const [query, setQuery] = useState('');
  const onBoard = pipeline ? state.items.filter((i) => i.pipelineId === pipeline.id) : [];
  const counts = new Map(BOARD_FILTERS.map((f) => [f.value, pipeline ? onBoard.filter((i) => passes(f.value, pipeline, i, me, today())).length : 0]));
  const shown = (i: WorkItem) => !!pipeline && passes(filter, pipeline, i, me, today()) && matchesText(i, query);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [refused, setRefused] = useState('');
  const [insights, setInsights] = useState(false);
  // Health looks across every pipeline, so it replaces the board instead of sitting above it.
  const [health, setHealth] = useState(false);
  // The "How it works" strip shows until someone hides it; the button in the header brings it back.
  const [help, setHelp] = useState(() => { try { return localStorage.getItem(HELP_KEY) !== 'hidden'; } catch { return true; } });
  const showHelp = (on: boolean) => { setHelp(on); try { localStorage.setItem(HELP_KEY, on ? 'shown' : 'hidden'); } catch { /* storage blocked */ } };

  // A card dropped on a column: the same handoff, accept and move the drawer offers, with the same questions.
  const dropped = (dragged: WorkItem, target: DropTarget) => {
    if (!pipeline) return;
    const d = dropOn(pipeline, dragged, target, me);
    if (!d) return;
    if (!d.ok) return setRefused(d.message);
    setRefused('');
    const op = (ev: Omit<PipelineEvent, 't' | 'id'>) => send({ t: 'pipeline', id: dragged.id, ...ev });
    if (d.action === 'accept') op({ op: 'accept' });
    else if (d.action === 'handoff') setAsk(handOnAsk(pipeline, dragged, snap, (note) => op({ op: 'handoff', note })));
    else setAsk(moveAsk(pipeline, d.stageId, (note) => op({ op: 'move', stageId: d.stageId, note })));
  };

  const newItem = async () => {
    if (!pipeline) return;
    const title = await promptDialog({ title: `New item in ${pipeline.name}`, message: `It starts in ${pipeline.stages[0].name}.`, label: 'Title', placeholder: 'Door handle v2', confirmLabel: 'Create', validate: (v) => (v.trim().length > LIMITS.text ? `Use ${LIMITS.text} characters or fewer.` : '') });
    if (title?.trim()) send({ t: 'pipeline', op: 'item', id: pipeline.id, title: title.trim() });
  };

  return (
    <VStack gap={4} padding={6}>
      <HStack gap={2} hAlign="between" vAlign="center" wrap="wrap">
        <VStack gap={1}>
          <Heading level={1}>Pipelines</Heading>
          <Text type="supporting" as="p">Work moves through stages like a production line. Each stage belongs to a team; when one team is done, it hands the work to the next.</Text>
        </VStack>
        <HStack gap={2} wrap="wrap">
          {pipeline && !space && !health && !help && <Button label="How it works" variant="ghost" onClick={() => showHelp(true)} />}
          {live.length > 0 && !space && <ToggleButton label="Health" isPressed={health} onPressedChange={setHealth} />}
          {live.length > 1 && !space && !health && <Selector label="Pipeline" isLabelHidden options={live.map((p) => ({ value: p.id, label: p.name }))} value={pipeline?.id} onChange={setPicked} />}
          {pipeline && !space && !health && (me.manages || me.on(pipeline.stages[0].team)) && <Button variant="primary" label="New item" icon={<Icon n="plus" />} onClick={() => void newItem()} />}
          {pipeline && !space && !health && <ToggleButton label="Stats" isPressed={insights} onPressedChange={setInsights} />}
          {pipeline && !space && !health && me.manages && <Button label="Edit pipeline" onClick={() => setSetup(pipeline)} />}
          {me.manages && !space && <Button label="New pipeline" onClick={() => setSetup('new')} />}
        </HStack>
      </HStack>

      {space ? (
        <HandoffList title={`Handoffs waiting for ${space.name}`} rows={handoffsForSpace(state, space.id)} onOpen={setOpen} onBack={onClearFilter} />
      ) : health && pipeline ? (
        <HealthPanel onOpen={setOpen} />
      ) : !pipeline ? (
        <EmptyState headingLevel={2} title="No pipelines yet"
          description={me.manages
            ? 'A pipeline is a line of stages, like Design → Development → QA, each owned by a team. Work starts on the first stage and each team hands it to the next. Choose New pipeline and start from a template.'
            : 'A pipeline moves work from team to team, stage by stage. Someone with “Manage pipelines” sets them up; you’ll see the ones your teams are on.'} />
      ) : (
        <>
          {help && <HowItWorks pipeline={pipeline} onHide={() => showHelp(false)} />}
          <HStack gap={2} wrap="wrap" vAlign="center">
            {/* The filters don't wrap, so on a phone they scroll sideways like the board below them. */}
            <ScrollableArea axis="inline" label="Filters" className="pipeline-filters">
              <ToggleButtonGroup label="Show items" size="sm" value={filter} onChange={(v) => setFilter(typeof v === 'string' ? (v as BoardFilter) : 'all')}>
                {BOARD_FILTERS.map((f) => <ToggleButton key={f.value} value={f.value} label={`${f.label} ${counts.get(f.value) ?? 0}`} />)}
              </ToggleButtonGroup>
            </ScrollableArea>
            <TextInput label="Find an item" isLabelHidden size="sm" placeholder="Find an item" hasClear value={query} onChange={setQuery} />
          </HStack>
          {insights && <FlowCard pipeline={pipeline} items={onBoard} />}
          {refused && <Banner status="warning" title={refused} endContent={<Button size="sm" label="Dismiss" onClick={() => setRefused('')} />} />}
          <Board pipeline={pipeline} items={onBoard.filter(shown)} onOpen={setOpen} onDrop={dropped} />
        </>
      )}

      {item && itemPipeline && <ItemDrawer key={item.id} item={item} pipeline={itemPipeline} onOpenItem={setOpen} onClose={() => setOpen(null)} />}
      {setup && <PipelineDialog initial={setup === 'new' ? null : setup} onCreate={() => setKnownIds(state.pipelines.map((p) => p.id))} onClose={() => setSetup(null)} />}
      {ask && <AskDialog ask={ask} onClose={() => setAsk(null)} />}
    </VStack>
  );
}

// Where work waits: per stage, from every item's timeline (filters don't apply).
function FlowCard({ pipeline, items }: { pipeline: Pipeline; items: WorkItem[] }) {
  const flow = flowOf(pipeline, items, Date.now());
  const rows = flow.stages.map((f) => ({ ...f, key: f.stage.id }));
  const slowest = flow.stages.reduce<StageFlow | null>((best, f) => (f.stay !== null && (best?.stay ?? -1) < f.stay ? f : best), null);
  const cell = (text: string | number) => <Text>{text}</Text>;
  const columns: TableColumn<(typeof rows)[number]>[] = [
    // Narrow minimums so a phone shows the stage and its first numbers before scrolling sideways.
    { key: 'stage', header: 'Stage', width: proportional(1.4, { minWidth: 110 }), renderCell: (r) => <Text weight="semibold">{r.stage.name}</Text> },
    { key: 'now', header: 'On it now', width: proportional(1, { minWidth: 80 }), renderCell: (r) => cell(r.now) },
    { key: 'stay', header: 'Average stay', width: proportional(1, { minWidth: 80 }), renderCell: (r) => cell(durationText(r.stay)) },
    { key: 'wait', header: 'Wait to accept', width: proportional(1, { minWidth: 80 }), renderCell: (r) => cell(durationText(r.wait)) },
    { key: 'sentBack', header: 'Sent back', width: proportional(1, { minWidth: 80 }), renderCell: (r) => cell(r.sentBack) },
  ];
  return (
    <Card padding={4}>
      <VStack gap={3}>
        <Heading level={2}>How work flows</Heading>
        <Text type="supporting" as="p">
          {flow.finishedLately} finished in the last 30 days{flow.cycle !== null ? `, taking ${durationText(flow.cycle)} from start to finish on average` : ''}.
          {slowest ? ` Items stay longest in ${slowest.stage.name}.` : ''}
        </Text>
        <Table data={rows} columns={columns} idKey="key" density="compact" dividers="rows" />
      </VStack>
    </Card>
  );
}

// Work health across every pipeline this person can see: counts per kind of trouble, per pipeline, and a list
// of what needs someone, worst first (src/workHealth.ts).
function HealthPanel({ onOpen }: { onOpen: (id: string) => void }) {
  const { snap } = useRelayCtx();
  const h = healthOf(snap.pipelines, Date.now(), today(), { onTeam: onTeam(snap) });
  const [kind, setKind] = useState<HealthKind | 'all'>('all');
  const rows = h.rows.filter((r) => kind === 'all' || r.kinds.includes(kind));
  const flagged = new Set(h.rows.map((r) => r.item.id)).size;
  const cell = (n: number) => <Text weight={n ? 'semibold' : undefined} type={n ? undefined : 'supporting'}>{n}</Text>;
  const data = h.pipelines.map((x) => ({ ...x, key: x.pipeline.id }));
  type Row = (typeof data)[number];
  const columns: TableColumn<Row>[] = [
    { key: 'pipeline', header: 'Pipeline', width: proportional(1.6, { minWidth: 120 }), renderCell: (r) => <Text weight="semibold">{r.pipeline.name}</Text> },
    { key: 'active', header: 'Active', width: proportional(0.8, { minWidth: 64 }), renderCell: (r) => <Text>{r.active}</Text> },
    ...HEALTH_KINDS.filter((k) => k.kind !== 'dueSoon').map((k): TableColumn<Row> => ({ key: k.kind, header: k.label, width: proportional(1, { minWidth: 80 }), renderCell: (r) => cell(r.counts[k.kind]) })),
  ];
  return (
    <VStack gap={4}>
      <Card padding={4}>
        <VStack gap={3}>
          <Heading level={2}>Work health</Heading>
          <Text type="supporting" as="p">
            {h.active} active {h.active === 1 ? 'item' : 'items'} across {h.pipelines.length} {h.pipelines.length === 1 ? 'pipeline' : 'pipelines'}.
            {flagged ? ` ${flagged} ${flagged === 1 ? 'needs' : 'need'} attention.` : ' Nothing needs attention.'}
          </Text>
          <Table data={data} columns={columns} idKey="key" density="compact" dividers="rows" />
        </VStack>
      </Card>
      <ScrollableArea axis="inline" label="Kinds of trouble" className="pipeline-filters">
        <ToggleButtonGroup label="Show" size="sm" value={kind} onChange={(v) => setKind(typeof v === 'string' ? (v as HealthKind | 'all') : 'all')}>
          <ToggleButton value="all" label={`All ${h.rows.length}`} />
          {HEALTH_KINDS.map((k) => <ToggleButton key={k.kind} value={k.kind} label={`${k.label} ${h.counts[k.kind]}`} />)}
        </ToggleButtonGroup>
      </ScrollableArea>
      {rows.length ? (
        <List hasDividers>
          {rows.map((r) => (
            <ListItem key={`${r.kind}-${r.item.id}`} label={r.item.title} onClick={() => onOpen(r.item.id)}
              description={`${r.pipeline.name} · ${r.detail}${r.item.assignee ? ` · ${snap.users[r.item.assignee]?.name ?? 'Someone'}` : ''}`}
              endContent={<Token size="sm" color={r.kind === 'blocked' || r.kind === 'overdue' ? 'red' : r.kind === 'stuck' || r.kind === 'atRisk' ? 'orange' : 'gray'} label={HEALTH_KINDS.find((k) => k.kind === r.kind)!.label} />} />
          ))}
        </List>
      ) : <EmptyState isCompact headingLevel={3} title="Nothing here" description="Blocked, late and stuck work, and work nobody owns, shows here." />}
    </VStack>
  );
}

function HandoffList({ title, rows, onOpen, onBack }: { title: string; rows: { pipeline: Pipeline; item: WorkItem }[]; onOpen: (id: string) => void; onBack: () => void }) {
  return (
    <VStack gap={2}>
      <HStack gap={2} vAlign="center">
        <Button size="sm" variant="ghost" label="All pipelines" icon={<Icon n="back" />} onClick={onBack} />
        <Heading level={2}>{title}</Heading>
      </HStack>
      {rows.length ? (
        <List hasDividers>
          {rows.map(({ pipeline, item }) => (
            <ListItem key={item.id} label={item.title} description={`${pipeline.name}: ${stageOf(pipeline, item.handoff!.from)?.name} → ${stageOf(pipeline, item.handoff!.to)?.name}${item.handoff!.note ? ` · “${item.handoff!.note}”` : ''}`} onClick={() => onOpen(item.id)} />
          ))}
        </List>
      ) : <EmptyState isCompact headingLevel={3} title="Nothing waiting" description="Handoffs to this space’s stages show here until they’re accepted." />}
    </VStack>
  );
}

function Board({ pipeline, items, onOpen, onDrop }: { pipeline: Pipeline; items: WorkItem[]; onOpen: (id: string) => void; onDrop: (item: WorkItem, target: DropTarget) => void }) {
  const { snap } = useRelayCtx();
  const me = actorFromSnapshot(snap);
  const { columns, done } = columnsOf(pipeline, items);
  const [dragging, setDragging] = useState<WorkItem | null>(null);
  const [over, setOver] = useState<DropTarget | null>(null);
  // Every column takes the drop, so one that can't explains why; the ones that can are outlined while you drag.
  const dropProps = (target: DropTarget) => ({
    isTarget: !!dragging && over === target,
    isOk: !!dragging && dropOn(pipeline, dragging, target, me)?.ok === true,
    onDragOver: (e: DragEvent) => { if (!dragging) return; e.preventDefault(); if (over !== target) setOver(target); },
    onDragLeave: () => { if (over === target) setOver(null); },
    onDrop: (e: DragEvent) => { if (!dragging) return; e.preventDefault(); onDrop(dragging, target); setDragging(null); setOver(null); },
  });
  const drag = (i: WorkItem) => ({
    onDragStart: (e: DragEvent) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', i.title); setDragging(i); },
    onDragEnd: () => { setDragging(null); setOver(null); },
  });
  return (
    // The stages sit side by side and scroll sideways on a narrow screen, like the line they stand for.
    <ScrollableArea axis="inline" label={`${pipeline.name} board`} className="pipeline-board">
      <HStack gap={3} vAlign="start">
        {columns.map(({ stage, items: here }) => (
          <Column key={stage.id} title={stage.name} subtitle={teamName(stage.team, snap)} count={here.length} drop={dropProps(stage.id)}>
            {here.map((i) => <ItemCard key={i.id} item={i} pipeline={pipeline} onOpen={onOpen} drag={drag(i)} />)}
          </Column>
        ))}
        <Column title="Done" subtitle="Finished on the last stage" count={done.length} drop={dropProps('done')}>
          {done.slice(0, 20).map((i) => <ItemCard key={i.id} item={i} pipeline={pipeline} onOpen={onOpen} drag={drag(i)} />)}
        </Column>
      </HStack>
    </ScrollableArea>
  );
}

type DropProps = { isTarget: boolean; isOk: boolean; onDragOver: (e: DragEvent) => void; onDragLeave: () => void; onDrop: (e: DragEvent) => void };
type DragProps = { onDragStart: (e: DragEvent) => void; onDragEnd: () => void };

function Column({ title, subtitle, count, children, drop }: { title: string; subtitle: string; count: number; children: ReactNode; drop: DropProps }) {
  const { isTarget, isOk, ...handlers } = drop;
  return (
    <Card padding={3} variant="muted" width={272} className={`pipeline-column${isOk ? ' drop-ok' : ''}${isTarget ? ' drop-over' : ''}`} {...handlers}>
      <VStack gap={2}>
        <HStack gap={2} hAlign="between" vAlign="center">
          <VStack gap={0.5}>
            <Heading level={3}>{title}</Heading>
            <Text type="supporting" size="sm">{subtitle}</Text>
          </VStack>
          <Token size="sm" label={String(count)} />
        </HStack>
        {count === 0 ? <Text type="supporting" size="sm">Nothing here</Text> : children}
      </VStack>
    </Card>
  );
}

function ItemCard({ item, pipeline, onOpen, drag }: { item: WorkItem; pipeline: Pipeline; onOpen: (id: string) => void; drag: DragProps }) {
  const { snap } = useRelayCtx();
  const stage = stageOf(pipeline, item.stageId);
  const days = daysOnStage(item, Date.now());
  const step = nextStep(pipeline, item, actorFromSnapshot(snap), (t) => teamName(t, snap));
  return (
    <ClickableCard label={`Open ${item.title}`} padding={3} onClick={() => onOpen(item.id)} draggable {...drag}>
      <VStack gap={2}>
        <Text weight="semibold">{item.title}</Text>
        {item.state === 'active' && <StepLine step={step} />}
        <HStack gap={1} wrap="wrap">
          <Token size="sm" label={item.state === 'done' ? 'Done' : stage?.name ?? ''} color={item.state === 'done' ? 'green' : 'blue'} />
          {item.blocked && <Token size="sm" color="red" label="Blocked" />}
          {item.handoff && <Token size="sm" color="yellow" label={`Waiting for ${stageOf(pipeline, item.handoff.to)?.name}`} />}
          {overdue(item, today()) && <Token size="sm" color="orange" label="Overdue" />}
          {item.state === 'active' && (item.openDeps ?? 0) > 0 && <Token size="sm" color="purple" label={`Waits on ${item.openDeps}`} />}
        </HStack>
        <ProgressBar label={`${Math.round(progressOf(pipeline, item) * 100)}% through ${pipeline.name}`} isLabelHidden value={progressOf(pipeline, item) * 100} variant={item.blocked ? 'error' : item.state === 'done' ? 'success' : 'accent'} />
        <HStack gap={2} hAlign="between" wrap="wrap">
          <Text type="supporting" size="sm">{item.assignee ? snap.users[item.assignee]?.name ?? 'Someone' : 'Unassigned'}</Text>
          {item.state === 'active' && <Text type="supporting" size="sm">{days === 0 ? 'Arrived today' : `${days} ${days === 1 ? 'day' : 'days'} on this stage`}</Text>}
          {item.due && <Text type="supporting" size="sm">Due {item.due}</Text>}
          {item.files.length > 0 && <Text type="supporting" size="sm">{item.files.length} {item.files.length === 1 ? 'file' : 'files'}</Text>}
        </HStack>
      </VStack>
    </ClickableCard>
  );
}

function ItemDrawer({ item, pipeline, onOpenItem, onClose }: { item: WorkItem; pipeline: Pipeline; onOpenItem: (id: string) => void; onClose: () => void }) {
  const { snap, send, listen, openChannel, openThread } = useRelayCtx();
  const sourceChannel = item.source && Object.hasOwn(snap.channels, item.source.channelId) ? snap.channels[item.source.channelId] : undefined;
  // The thread opens only when its first message is loaded; otherwise the conversation opens at its newest.
  const openSource = () => {
    if (!item.source || !sourceChannel) return;
    const threadId = item.source.threadId;
    openChannel(sourceChannel.id);
    if (snap.messages.some((x) => x.id === threadId)) openThread(threadId);
  };
  const me = actorFromSnapshot(snap);
  const op = (ev: Omit<PipelineEvent, 't' | 'id'>) => send({ t: 'pipeline', id: item.id, ...ev });
  const at = stageIndex(pipeline, item.stageId);
  const stage = pipeline.stages[at];
  const next = pipeline.stages[at + 1];
  const onHere = me.manages || (!!stage && me.on(stage.team));
  const working = onHere && item.state === 'active' && !pipeline.archived;
  const receiving = !!item.handoff && (me.manages || waitingFor(pipeline, item, me));
  const sender = !!item.handoff && (me.manages || me.on(stageOf(pipeline, item.handoff.from)!.team));
  const checks = checksAt(pipeline, item, item.stageId);
  const open = checks.filter((c) => !c.done).length;
  const step = nextStep(pipeline, item, me, (t) => teamName(t, snap));
  const [notes, setNotes] = useState(item.notes);
  useEffect(() => setNotes(item.notes), [item.notes]);
  const [link, setLink] = useState('');
  const [check, setCheck] = useState('');
  const [comment, setComment] = useState('');
  const [picked, setPicked] = useState<File | null>(null);
  const nameOf = (id: string) => snap.users[id]?.name ?? 'Someone';
  // People who could see this pipeline: the server checks again when one is picked.
  const assignable = Object.values(snap.users).filter((u) => !u.bot && !u.inactive && sees(pipeline, actorFromSnapshot({ ...snap, me: u.id })));

  // Questions open inside the drawer: it is a native modal <dialog>, so anything outside it (the app's
  // promptDialog included) is inert while it is open.
  const [ask, setAsk] = useState<Ask | null>(null);
  const handOn = () => setAsk(handOnAsk(pipeline, item, snap, (note) => op({ op: 'handoff', note })));
  const giveBack = () => setAsk({ title: 'Return to the sender', label: 'What’s missing', confirmLabel: 'Return', required: 'Say why you’re returning it.', onOk: (note) => op({ op: 'return', note }) });
  const block = () => setAsk({ title: 'Mark as blocked', label: 'What is it waiting on?', confirmLabel: 'Mark blocked', required: 'Say what it’s waiting on.', onOk: (reason) => op({ op: 'block', reason }) });
  const moveTo = (stageId: string) => setAsk(moveAsk(pipeline, stageId, (note) => op({ op: 'move', stageId, note })));
  const upload = async (f: File | null) => {
    setPicked(f);
    if (!f) return;
    if (f.size > LIMITS.fileBytes) return setNotice(`Files can be up to ${LIMITS.fileBytes / 1024 / 1024} MB.`);
    try {
      op({ op: 'file', file: { name: f.name, type: f.type, size: f.size, dataUrl: await readFile(f) } });
    } catch (e) {
      console.error('reading a pipeline file failed', e);
      setNotice('That file couldn’t be read.');
    }
    setPicked(null);
  };

  // The app's banner and toasts sit outside the drawer, where its modal makes them dim and unclickable, so
  // refusals from the server and problems with a file are shown in here.
  const [notice, setNotice] = useState('');
  useEffect(() => listen((ev) => { if (ev.t === 'error') setNotice(ev.message); }), [listen]);
  const closeOnFalse = (isOpen: boolean) => { if (!isOpen) onClose(); };

  return (
    // The header's close button is the way out on a phone, where there is no Escape key and little scrim to tap.
    <Drawer isOpen onOpenChange={closeOnFalse} label={item.title} width={480} padding={5}>
      <Layout header={<DrawerHeader title={item.title} subtitle={pipeline.name} onOpenChange={closeOnFalse} />}>
        <LayoutContent>
          <VStack gap={5}>
            {notice && <Banner status="error" title={notice} endContent={<Button size="sm" label="Dismiss" onClick={() => setNotice('')} />} />}
            <VStack gap={2}>
              <HStack gap={1} wrap="wrap">
                <Token size="sm" color={item.state === 'done' ? 'green' : 'blue'} label={item.state === 'done' ? 'Done' : `${stage?.name} · ${stage ? teamName(stage.team, snap) : ''}`} />
                {overdue(item, today()) && <Token size="sm" color="orange" label="Overdue" />}
              </HStack>
              {sourceChannel && (
                <HStack gap={2} vAlign="center" wrap="wrap">
                  <Text type="supporting" size="sm">Made from a message in {sourceChannel.kind === 'dm' ? 'a direct message' : `#${sourceChannel.name}`}</Text>
                  <Button size="sm" variant="ghost" label="Open the conversation" onClick={openSource} />
                </HStack>
              )}
              <ProgressBar label={`Stage ${Math.min(at + 1, pipeline.stages.length)} of ${pipeline.stages.length}`} value={progressOf(pipeline, item) * 100} variant={item.blocked ? 'error' : item.state === 'done' ? 'success' : 'accent'} />
            </VStack>

            {item.blocked && <Banner status="error" title="Blocked" description={`${item.blocked.reason} (${nameOf(item.blocked.by)})`} endContent={working ? <Button size="sm" label="Unblock" onClick={() => op({ op: 'block', reason: null })} /> : undefined} />}
            {item.handoff && (
              <Banner status="warning" title={`Waiting for ${stageOf(pipeline, item.handoff.to)?.name} to accept`} description={item.handoff.note ? `“${item.handoff.note}” (${nameOf(item.handoff.by)})` : `Handed on by ${nameOf(item.handoff.by)}`}
                endContent={
                  <HStack gap={1}>
                    {receiving && <Button size="sm" variant="primary" label="Accept" onClick={() => op({ op: 'accept' })} />}
                    {receiving && <Button size="sm" label="Return" onClick={giveBack} />}
                    {sender && !receiving && <Button size="sm" label="Withdraw" onClick={() => op({ op: 'withdraw' })} />}
                  </HStack>
                } />
            )}

            {item.state === 'active' && (
              <Card padding={4} variant={step.mine ? 'blue' : 'muted'}>
                <VStack gap={2}>
                  <Text type="supporting" size="sm" weight="semibold">What happens next</Text>
                  <Text weight={step.mine ? 'semibold' : undefined}>{step.text}</Text>
                  {step.action === 'checklist' && <Text type="supporting" size="sm">Tick the items below as you finish them. The hand-off button unlocks when they’re all done.</Text>}
                  {step.action === 'accept' && <Text type="supporting" size="sm">Accepting moves it onto your stage and gives you its checklist. Returning sends it back, and they see your reason.</Text>}
                  {(step.action === 'handoff' || step.action === 'finish') && <Text type="supporting" size="sm">{step.action === 'handoff' ? 'The next team is asked to accept it. You can add a note for them.' : 'It moves to Done.'}</Text>}
                  {!step.mine && me.manages && (working || receiving) && <Text type="supporting" size="sm">You manage pipelines, so you can act on it for that team.</Text>}
                </VStack>
              </Card>
            )}

            {item.state === 'active' && (
              <VStack gap={2}>
                <Heading level={3}>{stage?.name} checklist</Heading>
                {checks.length === 0 && <Text type="supporting" size="sm">No checklist for this stage: it can be handed on any time.</Text>}
                {checks.map((c, i) => <CheckboxInput key={i} label={c.text} value={c.done} isDisabled={!working} onChange={(done) => op({ op: 'check', index: i, done })} />)}
                {working && <TextInput label="Add a checklist item" isLabelHidden placeholder="Add a checklist item, press Enter" value={check} onChange={setCheck} onEnter={() => { if (check.trim()) { op({ op: 'itemUpdate', patch: { addCheck: check } }); setCheck(''); } }} />}
              </VStack>
            )}

            {working && !item.handoff && (
              <HStack gap={2} wrap="wrap">
                <Button variant="primary" label={next ? `Hand off to ${next.name}` : 'Finish'} isDisabled={!!item.blocked || open > 0} onClick={handOn} />
                {!item.blocked && <Button label="Mark blocked" onClick={block} />}
                {me.manages && <Selector label="Move to stage" isLabelHidden placeholder="Move to…" size="md" options={pipeline.stages.filter((s) => s.id !== item.stageId).map((s) => ({ value: s.id, label: s.name }))} onChange={moveTo} />}
              </HStack>
            )}
            {working && open > 0 && !item.handoff && <Text type="supporting" size="sm">{open} checklist {open === 1 ? 'item' : 'items'} left before it can be handed on.</Text>}


            <DependsOn item={item} working={working} onOpenItem={onOpenItem} onChange={(ids) => op({ op: 'depends', ids })} />

            <VStack gap={3}>
              <Selector label="Assignee" hasClear options={assignable.map((u) => ({ value: u.id, label: u.name }))} value={item.assignee ?? null} isDisabled={!working} onChange={(v: string | null) => op({ op: 'itemUpdate', patch: { assignee: v ?? null } })} />
              <DateInput label="Due" value={item.due as ComponentProps<typeof DateInput>['value']} isDisabled={!working} onChange={(v) => op({ op: 'itemUpdate', patch: { due: v ?? null } })} />
              <TextArea label="Notes" value={notes} rows={4} isDisabled={!working} onChange={setNotes} onBlur={() => { if (notes !== item.notes) op({ op: 'itemUpdate', patch: { notes } }); }} />
            </VStack>

            <VStack gap={2}>
              <Heading level={3}>Files</Heading>
              {item.files.length === 0 && <Text type="supporting" size="sm">No files yet.</Text>}
              {item.files.length > 0 && (
                <List hasDividers density="compact">
                  {item.files.map((f) => {
                    const latest = f.versions.at(-1)!;
                    const href = latest.url ?? latest.dataUrl;
                    return (
                      <ListItem key={f.id} label={f.name} description={`${f.versions.length > 1 ? `Version ${f.versions.length} · ` : ''}${Math.max(1, Math.round(latest.size / 1024))} KB · ${stageOf(pipeline, f.stageId)?.name ?? ''} · ${nameOf(latest.by)}`}
                        endContent={href ? <Link href={href} isExternalLink>Open</Link> : undefined} />
                    );
                  })}
                </List>
              )}
              {working && (me.uploads
                ? <FileInput label="Add a file" description={`Up to ${LIMITS.fileBytes / 1024 / 1024} MB. A file with the same name becomes its next version.`} value={picked} maxSize={LIMITS.fileBytes} onChange={(f) => void upload(Array.isArray(f) ? f[0] ?? null : f)} />
                : <Text type="supporting" size="sm">Your role in this workspace can’t upload files.</Text>)}
            </VStack>

            <VStack gap={2}>
              <Heading level={3}>Links</Heading>
              {item.links.map((l) => <Link key={l.id} href={l.url} isExternalLink>{l.title}</Link>)}
              {working && <TextInput label="Add a link" isLabelHidden type="url" placeholder="https://… then Enter" value={link} onChange={setLink} onEnter={() => { if (link.trim()) { op({ op: 'link', url: link.trim(), title: '' }); setLink(''); } }} />}
            </VStack>

            <VStack gap={2}>
              <Heading level={3}>Comments</Heading>
              {item.comments.map((c) => <Text key={c.id} as="p"><Text weight="semibold">{nameOf(c.userId)}</Text> {c.text}</Text>)}
              <TextInput label="Comment" isLabelHidden placeholder="Write a comment, press Enter" value={comment} onChange={setComment} onEnter={() => { if (comment.trim()) { op({ op: 'comment', text: comment }); setComment(''); } }} />
            </VStack>

            <VStack gap={2}>
              <Heading level={3}>Timeline</Heading>
              <List density="compact">
                {[...item.timeline].reverse().map((e, i) => <ListItem key={i} label={timelineText(e, nameOf, pipeline)} description={new Date(e.at).toLocaleString()} />)}
              </List>
            </VStack>
          </VStack>
          {ask && <AskDialog ask={ask} onClose={() => setAsk(null)} />}
        </LayoutContent>
      </Layout>
    </Drawer>
  );
}

// What has to finish before this item can go ahead, and what waits on it. Items in pipelines this person can't
// see are only counted (the server sends `openDeps`); they keep waiting when the list here is changed.
function DependsOn({ item, working, onOpenItem, onChange }: { item: WorkItem; working: boolean; onOpenItem: (id: string) => void; onChange: (ids: string[]) => void }) {
  const { snap } = useRelayCtx();
  const all = snap.pipelines.items;
  const pipelineName = (i: WorkItem) => snap.pipelines.pipelines.find((p) => p.id === i.pipelineId)?.name ?? '';
  const visible = all.filter((i) => item.waitsOn?.includes(i.id));
  const openHere = openDeps(item, all).length;
  const hidden = Math.max(0, (item.openDeps ?? 0) - openHere);
  const blocking = all.filter((i) => i.state === 'active' && i.waitsOn?.includes(item.id));
  const live = new Set(snap.pipelines.pipelines.filter((p) => !p.archived).map((p) => p.id));
  const candidates = all.filter((i) => i.id !== item.id && i.state === 'active' && live.has(i.pipelineId) && !item.waitsOn?.includes(i.id));
  const ids = visible.map((i) => i.id);
  if (!working && !visible.length && !hidden && !blocking.length) return null;
  const statusOf = (i: WorkItem) => {
    const p = snap.pipelines.pipelines.find((x) => x.id === i.pipelineId);
    return i.state === 'done' ? 'Done' : p ? stageOf(p, i.stageId)?.name ?? '' : '';
  };
  return (
    <VStack gap={2}>
      <Heading level={3}>Waits on</Heading>
      {item.state === 'active' && (openHere + hidden > 0
        ? <Text type="supporting" size="sm">{openHere + hidden} {openHere + hidden === 1 ? 'item has' : 'items have'} to finish before this can go ahead. Its team hears when they do.</Text>
        : visible.length > 0 ? <Text type="supporting" size="sm">Everything it waits on is finished.</Text> : null)}
      {visible.length > 0 && (
        <HStack gap={1} wrap="wrap">
          {visible.map((i) => (
            <Token key={i.id} size="sm" color={i.state === 'done' ? 'green' : 'purple'} label={`${i.title} · ${pipelineName(i)} · ${statusOf(i)}`}
              onClick={() => onOpenItem(i.id)} onRemove={working ? () => onChange(ids.filter((x) => x !== i.id)) : undefined} />
          ))}
        </HStack>
      )}
      {hidden > 0 && <Text type="supporting" size="sm">{hidden} more in {hidden === 1 ? 'a pipeline' : 'pipelines'} you can’t see.</Text>}
      {working && ids.length + hidden < LIMITS.waitsOn && candidates.length > 0 && (
        <Selector label="Add an item it waits on" isLabelHidden placeholder="Add an item it waits on…" hasSearch hasClear value={null}
          options={candidates.map((i) => ({ value: i.id, label: `${i.title} (${pipelineName(i)})` }))}
          onChange={(v: string | null) => { if (v) onChange([...ids, v]); }} />
      )}
      {blocking.length > 0 && (
        <VStack gap={1}>
          <Text weight="semibold" size="sm">{blocking.length === 1 ? 'Another item waits' : `${blocking.length} items wait`} on this one</Text>
          <HStack gap={1} wrap="wrap">
            {blocking.map((i) => <Token key={i.id} size="sm" label={`${i.title} · ${pipelineName(i)}`} onClick={() => onOpenItem(i.id)} />)}
          </HStack>
        </VStack>
      )}
    </VStack>
  );
}

const HELP_KEY = 'relay.pipelineHelp';

// The rules of a pipeline in four steps, told with this pipeline's own stages and teams.
function HowItWorks({ pipeline, onHide }: { pipeline: Pipeline; onHide: () => void }) {
  const { snap } = useRelayCtx();
  const first = pipeline.stages[0];
  const last = pipeline.stages.at(-1)!;
  const line = pipeline.stages.map((s) => s.name).join(' → ');
  const steps: [string, string][] = [
    ['Start', `${teamName(first.team, snap)} adds an item to ${first.name} with New item.`],
    ['Do the work', 'The team on the item’s stage works on it and ticks off that stage’s checklist.'],
    ['Hand it on', `When the checklist is done, they hand it to the next stage with a note: ${line}.`],
    ['Accept or return', `The next team accepts it, or sends it back with a reason. On ${last.name}, the last team finishes it.`],
  ];
  return (
    <Card padding={4} variant="muted">
      <VStack gap={3}>
        <HStack gap={2} hAlign="between" vAlign="center">
          <Heading level={2}>How {pipeline.name} works</Heading>
          <Button size="sm" variant="ghost" label="Hide" onClick={onHide} />
        </HStack>
        <HStack gap={4} wrap="wrap" vAlign="start">
          {steps.map(([title, text], i) => (
            <HStack key={title} gap={2} vAlign="start" className="pipeline-help-step">
              <Token size="sm" color="blue" label={String(i + 1)} />
              <VStack gap={0.5}><Text weight="semibold">{title}</Text><Text type="supporting" size="sm">{text}</Text></VStack>
            </HStack>
          ))}
        </HStack>
        <Text type="supporting" size="sm">Every card says what happens next and whose turn it is. Open a card to act on it, or drag it onto the next column.</Text>
      </VStack>
    </Card>
  );
}

// The next step on a card: bold and blue when it is your move.
function StepLine({ step }: { step: NextStep }) {
  return <Text size="sm" color={step.mine ? 'accent' : 'secondary'} weight={step.mine ? 'semibold' : undefined}>{step.text}</Text>;
}

type Ask = { title: string; message?: string; label: string; placeholder?: string; confirmLabel: string; required?: string; onOk: (text: string) => void };

// The questions before handing on (or finishing on the last stage) and before a manager's move.
function handOnAsk(pipeline: Pipeline, item: WorkItem, snap: Parameters<typeof teamName>[1], onOk: (note: string) => void): Ask {
  const at = stageIndex(pipeline, item.stageId);
  const next = pipeline.stages[at + 1];
  return next
    ? { title: `Hand off to ${next.name}`, message: `${teamName(next.team, snap)} will be asked to accept “${item.title}”.`, label: 'Note for the next team', placeholder: 'What they need to know', confirmLabel: `Hand off to ${next.name}`, onOk }
    : { title: `Finish ${item.title}`, message: `${pipeline.stages[at]?.name ?? 'This'} is the last stage.`, label: 'Note', placeholder: 'Optional', confirmLabel: 'Finish', onOk };
}
const moveAsk = (pipeline: Pipeline, stageId: string, onOk: (note: string) => void): Ask => ({
  title: `Move to ${stageOf(pipeline, stageId)?.name}`, message: 'Moving skips the handoff. It’s noted on the timeline and in the audit log.', label: 'Why', confirmLabel: 'Move', required: 'Say why you’re moving it.', onOk,
});

function AskDialog({ ask, onClose }: { ask: Ask; onClose: () => void }) {
  const [text, setText] = useState('');
  const problem = ask.required && !text.trim() ? ask.required : '';
  const ok = () => {
    if (problem) return;
    ask.onOk(text.trim());
    onClose();
  };
  return (
    <FormDialog title={ask.title} onClose={onClose}>
      <VStack gap={4}>
        {ask.message && <Text type="supporting">{ask.message}</Text>}
        <TextInput label={ask.label} placeholder={ask.placeholder} value={text} onChange={setText} onEnter={ok} />
        <HStack gap={2} justify="end">
          <Button label="Cancel" onClick={onClose} />
          <Button variant="primary" label={ask.confirmLabel} isDisabled={!!problem} onClick={ok} />
        </HStack>
      </VStack>
    </FormDialog>
  );
}

type Draft = { id: string; name: string; team: string; checklist: string };

function PipelineDialog({ initial, onCreate, onClose }: { initial: Pipeline | null; onCreate?: () => void; onClose: () => void }) {
  const { snap, send } = useRelayCtx();
  const options = teamOptions(snap);
  const [name, setName] = useState(initial?.name ?? PIPELINE_TEMPLATES[0].name);
  const [channel, setChannel] = useState<string | null>(initial?.channelId ?? null);
  const channels = Object.values(snap.channels).filter((c) => c.kind !== 'dm').map((c) => ({ value: c.id, label: `#${c.name}` }));
  // A new pipeline starts from a template, its stages given to the teams named like them; all of it can change.
  const [template, setTemplate] = useState(PIPELINE_TEMPLATES[0].id);
  const fromTemplate = (id: string): Draft[] => draftFrom(PIPELINE_TEMPLATES.find((t) => t.id === id) ?? PIPELINE_TEMPLATES[0], options).map((d) => ({ ...d, id: crypto.randomUUID().slice(0, 8) }));
  const [stages, setStages] = useState<Draft[]>(() => initial
    ? initial.stages.map((s) => ({ id: s.id, name: s.name, team: teamValue(s.team), checklist: s.checklist.join(', ') }))
    : fromTemplate(PIPELINE_TEMPLATES[0].id));
  const pickTemplate = (id: string) => {
    const before = PIPELINE_TEMPLATES.find((t) => t.id === template);
    setTemplate(id);
    setStages(fromTemplate(id));
    // The name follows the template until someone types their own.
    if (!name.trim() || name === before?.name) setName(PIPELINE_TEMPLATES.find((t) => t.id === id)?.name ?? '');
  };
  const patch = (i: number, p: Partial<Draft>) => setStages(stages.map((s, j) => (j === i ? { ...s, ...p } : s)));
  const ready = name.trim() && stages.length >= LIMITS.stagesMin && stages.every((s) => s.name.trim() && teamFromValue(s.team));
  const save = () => {
    const out: Stage[] = stages.map((s) => ({ id: s.id, name: s.name.trim(), team: teamFromValue(s.team)!, checklist: s.checklist.split(',').map((c) => c.trim()).filter(Boolean) }));
    if (!initial) onCreate?.();
    send(initial ? { t: 'pipeline', op: 'update', id: initial.id, name: name.trim(), stages: out, channelId: channel } : { t: 'pipeline', op: 'create', name: name.trim(), stages: out, channelId: channel });
    onClose();
  };
  // A long form: the header (with the close button) and the buttons stay put while the middle scrolls.
  return (
    <Dialog isOpen onOpenChange={(o) => { if (!o) onClose(); }} width={720} maxHeight="88dvh" purpose="form" aria-label={initial ? `Edit ${initial.name}` : 'New pipeline'}>
      <Layout
        header={<DialogHeader title={initial ? `Edit ${initial.name}` : 'New pipeline'} onOpenChange={(o) => { if (!o) onClose(); }} hasDivider />}
        footer={
          <LayoutFooter hasDivider>
            <HStack gap={2} hAlign="end" width="100%">
              {initial && <Button variant="ghost" label="Archive pipeline" onClick={() => { send({ t: 'pipeline', op: 'archive', id: initial.id, archived: true }); onClose(); }} />}
              <Button variant="ghost" label="Cancel" onClick={onClose} />
              <Button variant="primary" label={initial ? 'Save' : 'Create pipeline'} isDisabled={!ready} onClick={save} />
            </HStack>
          </LayoutFooter>
        }
        content={
      <LayoutContent>
      <VStack gap={4}>
        {!initial && (
          <Selector label="Start from" options={PIPELINE_TEMPLATES.map((t) => ({ value: t.id, label: t.name }))} value={template} onChange={pickTemplate}
            description={`${PIPELINE_TEMPLATES.find((t) => t.id === template)?.description ?? ''} Stages go to the teams named like them; change anything below.`} />
        )}
        <TextInput label="Name" placeholder="Car line" value={name} onChange={setName} />
        <Selector label="Updates channel" isOptional hasClear hasSearch placeholder="None" options={channels} value={channel} onChange={(v: string | null) => setChannel(v ?? null)}
          description="Relay Bot posts new items, handoffs, returns, blocks and finishes there. Everyone in the channel sees them." />
        <VStack gap={2}>
          <Heading level={3}>Stages, in order</Heading>
          <Text type="supporting" size="sm">Each stage belongs to a team: a space or a user group. Checklist items are separated by commas.</Text>
          {stages.map((s, i) => (
            <HStack key={s.id} gap={2} vAlign="end" wrap="wrap">
              <TextInput label={`Stage ${i + 1}`} value={s.name} onChange={(v) => patch(i, { name: v })} />
              <Selector label="Team" options={options} value={s.team || undefined} onChange={(v) => patch(i, { team: v })} />
              <TextInput label="Checklist" placeholder="Specs, Review" value={s.checklist} onChange={(v) => patch(i, { checklist: v })} />
              <Button variant="ghost" label="Remove" isDisabled={stages.length <= LIMITS.stagesMin} onClick={() => setStages(stages.filter((_, j) => j !== i))} />
            </HStack>
          ))}
          <HStack>
            <Button label="Add a stage" icon={<Icon n="plus" />} isDisabled={stages.length >= LIMITS.stagesMax} onClick={() => setStages([...stages, { id: crypto.randomUUID().slice(0, 8), name: '', team: options[0]?.value ?? '', checklist: '' }])} />
          </HStack>
        </VStack>
        {options.length === 0 && <Banner status="warning" title="No teams yet" description="Create a teamspace or a user group first; each stage needs one." />}
      </VStack>
      </LayoutContent>
        }
      />
    </Dialog>
  );
}
