// The Board tab (docs/specs/2026-12-pipelines-redesign.md, section 3.3): one pipeline's stages as columns.
// Each item shows once: items waiting to be accepted sit under "To accept" at the door of the team that must
// act, not in the sender's column. Done is collapsed. Wide (above 768 px) it is a row of columns that scrolls
// sideways; narrow it shows one stage at a time with a stage switcher, with no drag and no sideways scroll.
// Drag is a pointer shortcut only: every valid drop opens the item drawer on the matching panel, and a refused
// drop shows its reason on the column before release.
import { useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { StackItem } from '@astryxdesign/core/Stack';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Icon as AxIcon } from '@astryxdesign/core/Icon';
import { Token } from '@astryxdesign/core/Token';
import { Selector } from '@astryxdesign/core/Selector';
import { TextInput } from '@astryxdesign/core/TextInput';
import { List } from '@astryxdesign/core/List';
import { Link } from '@astryxdesign/core/Link';
import { Popover } from '@astryxdesign/core/Popover';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { ScrollableArea } from '@astryxdesign/core/ScrollableArea';
import { useAnimatedLayout, useMediaQuery } from '@astryxdesign/core/hooks';
import { stageOf, type Pipeline, type Stage, type WorkItem } from '../../pipelines.ts';
import { dropOn, enteredStageAt, itemState, matchesText, overdue, SHOW_FILTERS, shows, type Drop, type DropTarget, type ShowFilter } from '../../pipelineView.ts';
import { memberCount, peopleText, teamMembers } from '../../pipelineSetup.ts';
import { Icon } from '../Icon.tsx';
import { ItemRow } from './ItemRow.tsx';
import { StageDisc, StageRail, LineGlyph, dataFlag } from './StageMarks.tsx';
import { hueClass, teamNoun, type BoardProps, type PipelineCtx, type RowDrag } from './types.ts';

// How many finished items "Show done items" and "Show 20 more" reveal at a time.
const DONE_PAGE = 20;
// How many names "Who's on Design?" lists before "and N more".
const NAMES_SHOWN = 12;

// One stage's items: handoffs waiting for it, and its own items (a pending handoff sits in the receiving column).
interface ColumnData {
  stage: Stage;
  index: number;
  toAccept: WorkItem[];
  own: WorkItem[];
}

// "Design team", or "Everyone" for the default space.
const teamText = (ctx: PipelineCtx, stage: Stage): string => teamNoun(ctx, stage.team);

// "1 check", "3 checks".
const checksText = (n: number): string => `${n} ${n === 1 ? 'check' : 'checks'}`;

export function Board({ ctx, pipeline, stageId, show: showProp }: BoardProps) {
  const { a, today } = ctx;
  const [show, setShow] = useState<ShowFilter>(showProp ?? 'everything');
  const [finding, setFinding] = useState(false);
  const [query, setQuery] = useState('');
  // 0 while Done is collapsed; otherwise how many of the most recent finished items show.
  const [doneShown, setDoneShown] = useState(0);
  const [dragging, setDragging] = useState<WorkItem | null>(null);
  const [over, setOver] = useState<DropTarget | null>(null);
  const columnEls = useRef(new Map<string, HTMLElement>());
  // Lists inside the board glide when rows are accepted, filtered or pushed (Astryx animatedLayout).
  const boardRef = useRef<HTMLElement | null>(null);
  const layout = useAnimatedLayout({ containerRef: boardRef });
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)');

  // Every item of this pipeline, split per stage. Unfiltered: the numbers (headers, the stage switcher, Done,
  // the empty state) count everything; the lists below apply Show and Find.
  const { columns, done, total } = useMemo(() => {
    const mine = ctx.state.items.filter((i) => i.pipelineId === pipeline.id);
    const active = mine.filter((i) => i.state === 'active');
    // A handoff aimed at a stage that no longer exists stays in its own column, so it never disappears.
    const waitsAt = (i: WorkItem): string | null => (i.handoff && stageOf(pipeline, i.handoff.to) ? i.handoff.to : null);
    const rank = (i: WorkItem): number => (i.blocked || overdue(i, today) ? 0 : itemState(pipeline, i, a).kind === 'ready' ? 1 : 2);
    const cols: ColumnData[] = pipeline.stages.map((stage, index) => ({
      stage,
      index,
      toAccept: active.filter((i) => waitsAt(i) === stage.id).sort((x, y) => (x.handoff?.at ?? 0) - (y.handoff?.at ?? 0)),
      // Blocked and overdue first, then ready, then the longest here.
      own: active.filter((i) => i.stageId === stage.id && !waitsAt(i)).sort((x, y) => rank(x) - rank(y) || enteredStageAt(x) - enteredStageAt(y)),
    }));
    return { columns: cols, done: mine.filter((i) => i.state === 'done').sort((x, y) => y.updatedAt - x.updatedAt), total: mine.length };
  }, [ctx.state.items, pipeline, a, today]);

  const shown = (i: WorkItem) => shows(show, pipeline, i, a, today) && matchesText(i, query);
  // Show never lets done items through, so Done only follows Find.
  const doneShownItems = done.filter((i) => matchesText(i, query));

  // Narrow: the one stage showing, as an index into the stages; the stage count means Done. It opens on the
  // first stage with work for one of your teams, otherwise stage 1.
  const firstStage = (): number => {
    const asked = stageId ? pipeline.stages.findIndex((s) => s.id === stageId) : -1;
    if (asked >= 0) return asked;
    const busy = columns.findIndex((c) => a.on(c.stage.team) && c.toAccept.length + c.own.length > 0);
    return busy >= 0 ? busy : 0;
  };
  const [narrowAt, setNarrowAt] = useState(firstStage);
  const at = Math.min(Math.max(0, narrowAt), pipeline.stages.length);
  // Which way the narrow stage block slides in: set by Previous, Next and the Stage selector; cleared when the
  // stage is set from outside (a new pipeline or a requested stage), so nothing slides then.
  const [dir, setDir] = useState<'next' | 'prev' | undefined>(undefined);
  const goTo = (i: number) => {
    if (i !== at) setDir(i > at ? 'next' : 'prev');
    setNarrowAt(i);
  };

  // Another pipeline: start over (search, Done paging, the stage showing). Declared before the stageId effect
  // so that one wins when ctx.openBoard changes both at once.
  const lastPipeline = useRef(pipeline.id);
  useEffect(() => {
    if (lastPipeline.current === pipeline.id) return;
    lastPipeline.current = pipeline.id;
    setQuery('');
    setFinding(false);
    setDoneShown(0);
    setDragging(null);
    setOver(null);
    setDir(undefined);
    setNarrowAt(firstStage());
    // firstStage reads the new pipeline's columns; only a new pipeline should reset.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pipeline.id]);

  // ctx.openBoard asked for a stage: switch to it (narrow) or scroll it into view (wide).
  useEffect(() => {
    if (!stageId) return;
    const i = pipeline.stages.findIndex((s) => s.id === stageId);
    if (i < 0) return;
    setDir(undefined);
    setNarrowAt(i);
    columnEls.current.get(stageId)?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'nearest', inline: 'start' });
    // Only a new request (or a new pipeline) applies it: every push replaces the pipeline object, and that must
    // not snap the view back to the requested stage.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stageId, pipeline.id]);

  // ctx.openBoard asked for a Show filter.
  useEffect(() => {
    if (showProp) setShow(showProp);
  }, [showProp]);

  // --- Drag (fine pointer, wide layout, a stage's own active rows) ---

  const canDrag = ctx.isFinePointer && !ctx.isNarrow;
  const dragFor = (i: WorkItem): RowDrag | undefined => (canDrag && i.state === 'active' ? {
    onDragStart: (e: DragEvent) => {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', i.title);
      setDragging(i);
    },
    onDragEnd: () => {
      setDragging(null);
      setOver(null);
    },
  } : undefined);
  const dropAt = (target: DropTarget): Drop | null => (dragging ? dropOn(pipeline, dragging, target, a) : null);
  // What a valid drop opens: the drawer on Hand off (Finish from the last stage) or Move. Nothing moves here.
  const dropped = (item: WorkItem, target: DropTarget) => {
    const d = dropOn(pipeline, item, target, a);
    if (!d || !d.ok) return;
    if (d.action === 'handoff') ctx.openItem(item.id, target === 'done' ? 'finish' : 'handoff');
    else if (d.action === 'accept') ctx.openItem(item.id, 'accept');
    else ctx.openItem(item.id, 'move', d.stageId);
  };
  const dropHandlers = (target: DropTarget) => (canDrag ? {
    onDragOver: (e: DragEvent) => {
      if (!dragging) return;
      // Only a drop that would be taken is allowed; a refused one shows its reason instead.
      if (dropAt(target)?.ok) e.preventDefault();
      if (over !== target) setOver(target);
    },
    onDragLeave: (e: DragEvent) => {
      // Moving onto a row inside the column also fires dragleave: only leaving the column itself counts.
      const next = e.relatedTarget as Node | null;
      if (next && (e.currentTarget as Node).contains(next)) return;
      if (over === target) setOver(null);
    },
    onDrop: (e: DragEvent) => {
      if (!dragging) return;
      e.preventDefault();
      const item = dragging;
      setDragging(null);
      setOver(null);
      dropped(item, target);
    },
  } : {});
  // The line a hovered column shows while something is dragged over it, and whether the drop is refused.
  const dropLine = (target: DropTarget, stageName: string): { text: string; ok: boolean } | null => {
    if (!dragging || over !== target) return null;
    const d = dropAt(target);
    if (!d) return null;
    if (!d.ok) return { text: d.message, ok: false };
    if (d.action === 'handoff') return { text: target === 'done' ? 'Drop to finish' : `Drop to hand off to ${stageName}`, ok: true };
    if (d.action === 'accept') return { text: 'Drop to accept', ok: true };
    return { text: 'Drop to move here (manager)', ok: true };
  };
  // Wherever dragging is possible (wide layout, fine pointer), every column always holds one reserved line under
  // its header, so neither dragstart nor moving across columns changes layout; only the hovered column fills it.
  // (Rendering it on dragstart moved the dragged row under the pointer.) The column's look comes from data-drop.
  const dropSlot = (line: { text: string; ok: boolean } | null) => (canDrag ? (
    <Text size="sm" weight="semibold" className="pl-dropline" color={line?.ok ? 'accent' : undefined}
      data-refused={dataFlag(!!line && !line.ok)}>{line?.text ?? ''}</Text>
  ) : null);
  const dropState = (line: { ok: boolean } | null): 'ok' | 'no' | undefined => (line ? (line.ok ? 'ok' : 'no') : undefined);

  // --- Pieces ---

  const startItem = () => ctx.openNewItem({ pipelineId: pipeline.id });
  const first = pipeline.stages[0];

  // The rows waiting to be accepted at a stage: "From Design", the state token, and for the receiving team and
  // managers inline Accept / Send back, which open the drawer panels. Never draggable.
  const toAcceptRows = (c: ColumnData) => {
    const rows = c.toAccept.filter(shown);
    if (!rows.length) return null;
    const answers = a.manages || a.on(c.stage.team);
    return (
      <VStack gap={1} className="pl-bay">
        <Heading level={4}>{`To accept (${rows.length})`}</Heading>
        <List hasDividers density="compact" className="pl-list" animatedLayout={layout}>
          {rows.map((i) => (
            <ItemRow key={i.id} ctx={ctx} pipeline={pipeline} item={i}
              lead={`From ${stageOf(pipeline, i.handoff!.from)?.name ?? 'a removed stage'}`}
              endActions={answers ? (
                <>
                  <Button size="sm" variant="primary" label="Accept" onClick={() => ctx.openItem(i.id, 'accept')} />
                  <Button size="sm" label="Send back" onClick={() => ctx.openItem(i.id, 'sendBack')} />
                </>
              ) : undefined} />
          ))}
        </List>
      </VStack>
    );
  };

  // The stage's own items, or what to say when there are none.
  const ownRows = (c: ColumnData) => {
    const rows = c.own.filter(shown);
    if (rows.length) {
      return (
        <List hasDividers density="compact" className="pl-list" animatedLayout={layout}>
          {rows.map((i) => <ItemRow key={i.id} ctx={ctx} pipeline={pipeline} item={i} drag={dragFor(i)} />)}
        </List>
      );
    }
    if (c.toAccept.filter(shown).length) return null;
    if (c.own.length + c.toAccept.length > 0) return <Text type="supporting" size="sm">Nothing here matches Show or Find.</Text>;
    if (c.index === 0) {
      return (
        <VStack gap={2} hAlign="start">
          <Text type="supporting" size="sm">Nothing here yet.</Text>
          {ctx.canStart(pipeline) && <Button size="sm" label="New item" icon={<Icon n="plus" />} onClick={startItem} />}
        </VStack>
      );
    }
    const prev = pipeline.stages[c.index - 1];
    return <Text type="supporting" size="sm">{`Nothing here yet. Items arrive when ${ctx.teamLabel(prev.team)} hands them off.`}</Text>;
  };

  // "2 to accept · 5 in progress".
  const countsText = (c: ColumnData): string => [
    c.toAccept.length ? `${c.toAccept.length} to accept` : '',
    c.own.length ? `${c.own.length} in progress` : '',
  ].filter(Boolean).join(' · ');

  // Red "1 blocked · 1 overdue"; each part sets Show to that filter.
  const troubleLine = (c: ColumnData): ReactNode => {
    const here = [...c.toAccept, ...c.own];
    const blocked = here.filter((i) => i.blocked).length;
    const late = here.filter((i) => overdue(i, today)).length;
    if (!blocked && !late) return null;
    return (
      <Text size="sm" className="pl-trouble">
        {blocked > 0 && <Link type="inherit" color="inherit" onClick={() => setShow('blocked')}>{`${blocked} blocked`}</Link>}
        {blocked > 0 && late > 0 && ' · '}
        {late > 0 && <Link type="inherit" color="inherit" onClick={() => setShow('overdue')}>{`${late} overdue`}</Link>}
      </Text>
    );
  };

  // The stage's checklist and where it goes next, behind an info button.
  const stageInfo = (stage: Stage, index: number) => {
    const checks = stage.checklist.filter((x) => x.trim());
    const next = pipeline.stages[index + 1];
    return (
      <Popover label={`About ${stage.name}`} placement="below" alignment="end"
        content={(
          <VStack gap={2}>
            <Text size="sm">{checks.length ? `Checklist: ${checks.join(', ')}` : `No checklist: ${ctx.teamLabel(stage.team)} can hand it off as soon as they accept it`}</Text>
            <Text size="sm">{next ? `Then it goes to ${next.name}.` : `Then ${ctx.teamLabel(stage.team)} finishes it and it moves to Done.`}</Text>
          </VStack>
        )}>
        <IconButton size="sm" variant="ghost" label={`About ${stage.name}`} tooltip="About this stage" icon={<AxIcon icon="info" />} />
      </Popover>
    );
  };

  // A wide column: header, To accept, the stage's own items.
  const wideColumn = (c: ColumnData) => {
    const line = dropLine(c.stage.id, c.stage.name);
    const counts = countsText(c);
    return (
      <VStack key={c.stage.id} gap={3} padding={3} className={`pl-col ${hueClass(c.index)}`}
        data-mine={dataFlag(a.on(c.stage.team))} data-drop={dropState(line)} {...dropHandlers(c.stage.id)}
        ref={(el: HTMLElement | null) => { if (el) columnEls.current.set(c.stage.id, el); else columnEls.current.delete(c.stage.id); }}>
        <VStack gap={1}>
          <HStack gap={2} vAlign="center">
            <StageDisc index={c.index} mine={a.on(c.stage.team)} />
            <StackItem size="fill"><Heading level={3} maxLines={1}>{c.stage.name}</Heading></StackItem>
            {stageInfo(c.stage, c.index)}
          </HStack>
          <HStack gap={1} wrap="wrap" vAlign="center">
            <Text type="supporting" size="sm">{`${teamText(ctx, c.stage)} · ${peopleText(memberCount(c.stage.team, ctx.snap))}`}</Text>
            {a.on(c.stage.team) && <Token size="sm" label="Your team" color="default" />}
          </HStack>
          {counts && <Text type="supporting" size="sm">{counts}</Text>}
          {troubleLine(c)}
          {dropSlot(line)}
        </VStack>
        {toAcceptRows(c)}
        {ownRows(c)}
      </VStack>
    );
  };

  // Done: collapsed to "Done · 42" and "Show done items", then 20 at a time. Not draggable.
  const doneList = () => (
    <VStack gap={2} hAlign="stretch">
      {doneShown > 0 && doneShownItems.length > 0 && (
        <List hasDividers density="compact" className="pl-list" animatedLayout={layout}>
          {doneShownItems.slice(0, doneShown).map((i) => <ItemRow key={i.id} ctx={ctx} pipeline={pipeline} item={i} />)}
        </List>
      )}
      {doneShown > 0 && doneShownItems.length === 0 && done.length > 0 && <Text type="supporting" size="sm">Nothing here matches Show or Find.</Text>}
      {done.length > 0 && doneShown === 0 && <HStack><Button size="sm" label="Show done items" onClick={() => setDoneShown(DONE_PAGE)} /></HStack>}
      {doneShown > 0 && doneShownItems.length > doneShown && <HStack><Button size="sm" label={`Show ${DONE_PAGE} more`} onClick={() => setDoneShown(doneShown + DONE_PAGE)} /></HStack>}
    </VStack>
  );
  const doneColumn = () => {
    const line = dropLine('done', 'Done');
    return (
      <VStack key="done" gap={3} padding={3} className={`pl-col ${hueClass('done')}`} data-drop={dropState(line)} {...dropHandlers('done')}>
        <VStack gap={1}>
          <HStack gap={2} vAlign="center">
            <StageDisc index={0} done />
            <StackItem size="fill"><Heading level={3}>{`Done · ${done.length}`}</Heading></StackItem>
          </HStack>
          {dropSlot(line)}
        </VStack>
        {doneList()}
      </VStack>
    );
  };

  // --- Toolbar ---

  const counts = new Map(SHOW_FILTERS.map((f) => [f.value, columns.reduce((n, c) => n + [...c.toAccept, ...c.own].filter((i) => shows(f.value, pipeline, i, a, today)).length, 0)]));
  const toolbar = (
    <VStack gap={2}>
      {ctx.isNarrow ? (
        <VStack gap={2}>
          <HStack gap={2} vAlign="end">
            <StackItem size="fill">
              <Selector label="Show" width="100%" value={show} onChange={(v) => setShow(v as ShowFilter)}
                options={SHOW_FILTERS.map((f) => ({ value: f.value, label: `${f.label} (${counts.get(f.value) ?? 0})` }))} />
            </StackItem>
            <IconButton label="Find an item" tooltip="Find an item" icon={<AxIcon icon="search" />} onClick={() => { if (finding) setQuery(''); setFinding(!finding); }} />
          </HStack>
          {finding && <TextInput label="Find an item" isLabelHidden placeholder="Find an item" hasClear hasAutoFocus value={query} onChange={setQuery} />}
        </VStack>
      ) : (
        <HStack gap={2} wrap="wrap" vAlign="end">
          <Selector label="Show" value={show} onChange={(v) => setShow(v as ShowFilter)}
            options={SHOW_FILTERS.map((f) => ({ value: f.value, label: `${f.label} (${counts.get(f.value) ?? 0})` }))} />
          <IconButton label="Find an item" tooltip="Find an item" icon={<AxIcon icon="search" />} onClick={() => { if (finding) setQuery(''); setFinding(!finding); }} />
          {finding && <TextInput label="Find an item" isLabelHidden placeholder="Find an item" hasClear hasAutoFocus value={query} onChange={setQuery} />}
        </HStack>
      )}
      {pipeline.description.trim()
        ? <Text type="supporting" as="p">{pipeline.description}</Text>
        : ctx.isManager && (
          <HStack>
            <Link onClick={() => ctx.openSetup({ mode: 'edit', pipelineId: pipeline.id, section: 'basics' })}>Add a sentence about what this pipeline is for</Link>
          </HStack>
        )}
    </VStack>
  );

  // --- Board empty state (the pipeline has no items at all) ---

  const emptyState = () => {
    if (total > 0 || !first) return null;
    if (ctx.canStart(pipeline)) {
      return (
        <EmptyState headingLevel={2} icon={<LineGlyph lit={0} />} title="No items yet" description={`${ctx.teamLabel(first.team)} starts items here.`}
          actions={<Button variant="primary" label="New item" icon={<Icon n="plus" />} onClick={startItem} />} />
      );
    }
    const yours = pipeline.stages.slice(1).find((s) => a.on(s.team)) ?? pipeline.stages[1];
    const names = teamMembers(first.team, ctx.snap).map(ctx.nameOf).sort((x, y) => x.localeCompare(y));
    const firstTeam = ctx.teamLabel(first.team);
    return (
      <EmptyState headingLevel={2} icon={<LineGlyph lit={0} />} title="No items yet"
        description={`Only ${firstTeam} starts items. You'll see them here when they reach ${yours?.name ?? 'your stage'}.`}
        actions={(
          <Popover label={`Who's on ${firstTeam}?`}
            content={(
              <VStack gap={1}>
                {names.length === 0 && <Text size="sm">Nobody yet.</Text>}
                {names.slice(0, NAMES_SHOWN).map((n) => <Text key={n} size="sm">{n}</Text>)}
                {names.length > NAMES_SHOWN && <Text type="supporting" size="sm">{`and ${names.length - NAMES_SHOWN} more`}</Text>}
              </VStack>
            )}>
            <Link>{`Who's on ${firstTeam}?`}</Link>
          </Popover>
        )} />
    );
  };

  // --- Narrow: one stage at a time ---

  const narrow = () => {
    const isDone = at >= pipeline.stages.length;
    const c = columns[at];
    const stageOptions = [
      ...columns.map((col) => ({
        value: col.stage.id,
        label: `${col.index + 1}. ${col.stage.name} (${col.own.length}${col.toAccept.length ? ` + ${col.toAccept.length} to accept` : ''})`,
      })),
      { value: 'done', label: `Done (${done.length})` },
    ];
    const pick = (v: string) => goTo(v === 'done' ? pipeline.stages.length : Math.max(0, pipeline.stages.findIndex((s) => s.id === v)));
    // The rail's brighter segments: stages where one of your teams has rows.
    const workAt = new Set(columns.filter((col) => a.on(col.stage.team) && col.toAccept.length + col.own.length > 0).map((col) => col.index));
    let about = '';
    if (c) {
      const n = c.stage.checklist.filter((x) => x.trim()).length;
      const last = c.index === pipeline.stages.length - 1;
      about = `Stage ${c.index + 1} of ${pipeline.stages.length} · ${teamText(ctx, c.stage)} · ${n ? checksText(n) : 'No checks'} before ${last ? 'finishing' : 'handing off'}`;
    }
    return (
      <VStack gap={3}>
        <HStack gap={2} vAlign="center">
          <IconButton label="Previous stage" tooltip="Previous stage" icon={<AxIcon icon="chevronLeft" />} isDisabled={at <= 0} onClick={() => goTo(Math.max(0, at - 1))} />
          <StackItem size="fill">
            <Selector label="Stage" isLabelHidden width="100%" value={isDone ? 'done' : c?.stage.id} onChange={pick} options={stageOptions} />
          </StackItem>
          <IconButton label="Next stage" tooltip="Next stage" icon={<AxIcon icon="chevronRight" />} isDisabled={at >= pipeline.stages.length} onClick={() => goTo(Math.min(pipeline.stages.length, at + 1))} />
        </HStack>
        <StageRail count={pipeline.stages.length} current={at} workAt={workAt} />
        {isDone ? (
          <VStack key="done" gap={2} className="pl-stage" data-dir={dir}>
            <HStack gap={2} vAlign="center">
              <StageDisc index={0} done />
              <StackItem size="fill"><Heading level={3}>{`Done · ${done.length}`}</Heading></StackItem>
            </HStack>
            {doneList()}
          </VStack>
        ) : c ? (
          <VStack key={c.stage.id} gap={3} className="pl-stage" data-dir={dir}>
            <VStack gap={1}>
              <HStack gap={2} vAlign="center">
                <StageDisc index={c.index} mine={a.on(c.stage.team)} />
                <StackItem size="fill">
                  <HStack gap={1} wrap="wrap" vAlign="center">
                    <Text type="supporting" size="sm">{about}</Text>
                    {a.on(c.stage.team) && <Token size="sm" label="Your team" color="default" />}
                  </HStack>
                </StackItem>
              </HStack>
              {troubleLine(c)}
            </VStack>
            {toAcceptRows(c)}
            {ownRows(c)}
          </VStack>
        ) : null}
      </VStack>
    );
  };

  return (
    <VStack gap={4} ref={boardRef}>
      {toolbar}
      {emptyState()}
      {ctx.isNarrow ? narrow() : (
        <ScrollableArea axis="inline" label={`${pipeline.name} board`}>
          <HStack gap={3} vAlign="start" paddingBlockEnd={2} className="pl-cols">
            {columns.map(wideColumn)}
            {doneColumn()}
          </HStack>
        </ScrollableArea>
      )}
    </VStack>
  );
}
