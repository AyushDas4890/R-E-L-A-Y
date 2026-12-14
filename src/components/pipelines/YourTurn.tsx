// The "Your turn" tab (docs/specs/2026-12-pipelines-redesign.md, section 3.2): across every live pipeline, what
// your teams have to do now, in fixed sections worked out by src/yourTurn.ts. Each item shows once, in the first
// section it fits; empty sections are left out. With two or more stage teams, a "Teams" lens narrows it to one.
// Every action that needs input opens the item drawer on its panel; only Unblock is sent straight away.
// Visual layer (docs/specs/2026-12-pipelines-visual.md, section 4.6): a coloured tick before each section
// title in that section's state colour, a count that ticks when it changes, lists that let accepted rows
// collapse out and the rest glide (Astryx animatedLayout), and phone-sized verb buttons.
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { Token } from '@astryxdesign/core/Token';
import { List, ListItem } from '@astryxdesign/core/List';
import { Selector } from '@astryxdesign/core/Selector';
import { Collapsible } from '@astryxdesign/core/Collapsible';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { Skeleton } from '@astryxdesign/core/Skeleton';
import { Timestamp } from '@astryxdesign/core/Timestamp';
import { StackItem } from '@astryxdesign/core/Stack';
import { useAnimatedLayout, type AnimatedLayout } from '@astryxdesign/core/hooks';
import { stageIndex, stageOf, type Pipeline, type WorkItem } from '../../pipelines.ts';
import { dueText, itemFlags, rowActions, teamValue } from '../../pipelineView.ts';
import { stageTeams, yourTurn, type TurnMore, type TurnRow, type TurnSection } from '../../yourTurn.ts';
import { ItemRow, ownerText } from './ItemRow.tsx';
import { LineGlyph } from './StageMarks.tsx';
import type { PipelineCtx, YourTurnProps } from './types.ts';

const MINUTE = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
const ALL = 'all';

// Each section's tick colour: the state colour its rows carry (pipelines.css, data-tone).
const TONE: Record<Exclude<TurnSection['id'], 'finished'>, string> = {
  toAccept: 'info',
  sentBack: 'orange',
  ready: 'accent',
  blocked: 'error',
  working: 'neutral',
  waitingOthers: 'neutral',
};

// Verb buttons are a full touch target on a phone.
const verbSize = (ctx: PipelineCtx): 'sm' | 'md' => (ctx.isNarrow ? 'md' : 'sm');

// A bare length of time for "Blocked 3d" and "Waiting for Build to accept · 5h".
function spanText(ms: number): string {
  const t = Math.max(0, ms);
  if (t < HOUR) return `${Math.max(1, Math.floor(t / MINUTE))}m`;
  if (t < DAY) return `${Math.floor(t / HOUR)}h`;
  return `${Math.floor(t / DAY)}d`;
}

// Timestamp takes seconds or an ISO string; the model keeps milliseconds.
const iso = (ms: number): string => new Date(ms).toISOString();

// A yyyy-mm-dd due date as a local date, so it never shifts a day across time zones.
function localDue(day: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(day);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).toISOString() : null;
}

// "Design", "Design or Build", "Design, Build or QA".
function orText(names: string[]): string {
  return names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} or ${names.at(-1)}`;
}

// The checks on the item's current stage: how many are done, out of how many.
function checkCount(p: Pipeline, item: WorkItem): { done: number; total: number } {
  const list = item.checks[item.stageId] ?? (stageOf(p, item.stageId)?.checklist ?? []).map((text) => ({ text, done: false }));
  return { done: list.filter((c) => c.done).length, total: list.length };
}

const quoted = (note: string | undefined): string => (note?.trim() ? `: “${note.trim()}”` : '');

// One line of supporting text in a row's description.
function Line({ children }: { children: ReactNode }) {
  return <Text type="supporting" size="sm" maxLines={1}>{children}</Text>;
}

// A Your turn row: the shared ItemRow with this section's description and buttons. The buttons live in the
// row's end slot, never in the description: the row's label and description sit inside its own button, so a
// button there would nest inside it and a tap would open the row as well. In a list narrower than 30rem
// (phones) pipelines.css moves them to their own full-width line under the text. `end` is a non-button mark
// (a Token) that stays at the end and never reflows.
function TurnItem({ ctx, row, showPipeline, text, buttons, end }: {
  ctx: PipelineCtx;
  row: TurnRow;
  showPipeline: boolean;
  text: ReactNode;
  buttons?: ReactNode;
  end?: ReactNode;
}) {
  return <ItemRow ctx={ctx} pipeline={row.pipeline} item={row.item} showPipeline={showPipeline} description={<Line>{text}</Line>} endActions={buttons} endMark={end} />;
}

function ToAcceptRow({ ctx, row, showPipeline }: { ctx: PipelineCtx; row: TurnRow; showPipeline: boolean }) {
  const h = row.item.handoff!;
  const from = stageOf(row.pipeline, h.from)?.name ?? 'the last stage';
  return (
    <TurnItem ctx={ctx} row={row} showPipeline={showPipeline}
      text={<>{`From ${from} · `}<Timestamp value={iso(h.at)} format="relative_short" type="inherit" color="inherit" />{quoted(h.note)}</>}
      buttons={<>
        <Button size={verbSize(ctx)} variant="primary" label="Accept" onClick={() => ctx.openItem(row.item.id, 'accept')} />
        <Button size={verbSize(ctx)} label="Send back" onClick={() => ctx.openItem(row.item.id, 'sendBack')} />
      </>} />
  );
}

function SentBackRow({ ctx, row, showPipeline }: { ctx: PipelineCtx; row: TurnRow; showPipeline: boolean }) {
  const back = row.sentBack!;
  return (
    <TurnItem ctx={ctx} row={row} showPipeline={showPipeline}
      text={<>{`${back.stageName} sent it back · `}<Timestamp value={iso(back.at)} format="relative_short" type="inherit" color="inherit" />{quoted(back.note)}</>}
      buttons={<Button size={verbSize(ctx)} label="Open" onClick={() => ctx.openItem(row.item.id)} />} />
  );
}

function ReadyRow({ ctx, row, showPipeline }: { ctx: PipelineCtx; row: TurnRow; showPipeline: boolean }) {
  const { pipeline: p, item } = row;
  const { total } = checkCount(p, item);
  const next = p.stages[stageIndex(p, item.stageId) + 1];
  // The rules decide whether it can go: the label and any reason come from the row's own actions.
  const act = rowActions(p, item, ctx.a).find((x) => x.kind === 'action' && (x.id === 'handoff' || x.id === 'finish'));
  const label = act?.kind === 'action' ? act.label : next ? `Hand off to ${next.name}` : 'Finish';
  const reason = act?.kind === 'action' ? act.disabledReason : undefined;
  const text = total === 0 ? 'No checklist on this stage' : `All ${total} ${total === 1 ? 'check' : 'checks'} done`;
  return (
    <TurnItem ctx={ctx} row={row} showPipeline={showPipeline} text={text}
      buttons={<Button size={verbSize(ctx)} variant="primary" label={label} isDisabled={!!reason} tooltip={reason}
        onClick={() => ctx.openItem(item.id, next ? 'handoff' : 'finish')} />} />
  );
}

function BlockedRow({ ctx, row, showPipeline }: { ctx: PipelineCtx; row: TurnRow; showPipeline: boolean }) {
  const b = row.item.blocked!;
  return (
    <TurnItem ctx={ctx} row={row} showPipeline={showPipeline}
      text={`Blocked ${spanText(ctx.now - b.at)}${quoted(b.reason)}`}
      buttons={<Button size={verbSize(ctx)} label="Unblock" onClick={() => ctx.send({ t: 'pipeline', op: 'block', id: row.item.id, reason: null })} />} />
  );
}

function WorkingRow({ ctx, row, showPipeline }: { ctx: PipelineCtx; row: TurnRow; showPipeline: boolean }) {
  const { pipeline: p, item } = row;
  const { done, total } = checkCount(p, item);
  const parts = [
    row.stage?.name ?? 'A removed stage',
    total ? `${done} of ${total} checks` : '',
    ownerText(ctx, p, item),
  ].filter(Boolean).join(' · ');
  const due = item.due ? localDue(item.due) : null;
  // At most one token: late comes first, then what it still needs first.
  const flag = itemFlags(item, ctx.today)[0];
  return (
    <TurnItem ctx={ctx} row={row} showPipeline={showPipeline}
      text={<>{parts}{due && item.due && <>{' · Due '}<Timestamp value={due} format="date_weekday" type="inherit" color="inherit" />{` ${dueText(item.due, ctx.today)}`}</>}</>}
      end={flag ? <Token size="sm" label={flag.text} color={flag.color} /> : undefined} />
  );
}

function WaitingRow({ ctx, row, showPipeline }: { ctx: PipelineCtx; row: TurnRow; showPipeline: boolean }) {
  const h = row.item.handoff!;
  const to = stageOf(row.pipeline, h.to)?.name ?? 'the next stage';
  return (
    <TurnItem ctx={ctx} row={row} showPipeline={showPipeline}
      text={`Waiting for ${to} to accept · ${spanText(ctx.now - h.at)}`}
      buttons={<Button size={verbSize(ctx)} label="Take back" onClick={() => ctx.openItem(row.item.id, 'takeBack')} />} />
  );
}

// "12 more anyone can pick up in Intake": the rest of a stage everyone owns, on the Board.
function MoreRow({ ctx, more, showPipeline }: { ctx: PipelineCtx; more: TurnMore; showPipeline: boolean }) {
  return (
    <ListItem
      itemKey={`more ${more.pipeline.id} ${more.stage.id}`}
      label={`${more.count} more anyone can pick up in ${more.stage.name}`}
      description={showPipeline ? more.pipeline.name : undefined}
      onClick={() => ctx.openBoard(more.pipeline.id, { stageId: more.stage.id })}
    />
  );
}

const ROWS: Record<Exclude<TurnSection['id'], 'finished'>, typeof ToAcceptRow> = {
  toAccept: ToAcceptRow,
  sentBack: SentBackRow,
  ready: ReadyRow,
  blocked: BlockedRow,
  working: WorkingRow,
  waitingOthers: WaitingRow,
};

function Section({ ctx, section, showPipeline, layout }: { ctx: PipelineCtx; section: TurnSection; showPipeline: boolean; layout: AnimatedLayout }) {
  const count = section.rows.length + section.more.reduce((n, m) => n + m.count, 0);
  if (section.id === 'finished') {
    return (
      <Collapsible trigger={`${section.title} (${count})`} defaultIsOpen={false}>
        <VStack gap={1}>
          <Text type="supporting">{section.explainer}</Text>
          <List hasDividers className="pl-list" animatedLayout={layout}>
            {section.rows.map((r) => <ItemRow key={r.item.id} ctx={ctx} pipeline={r.pipeline} item={r.item} showPipeline={showPipeline} actions={[]} />)}
          </List>
        </VStack>
      </Collapsible>
    );
  }
  const Row = ROWS[section.id];
  return (
    <VStack gap={1}>
      <HStack gap={2} vAlign="center">
        <StackItem as="span" className="pl-tick" data-tone={TONE[section.id]} aria-hidden />
        <Heading level={3}>{section.title}</Heading>
        <Badge key={count} className="pl-count" label={count} />
      </HStack>
      <Text type="supporting">{section.explainer}</Text>
      <List hasDividers className="pl-list" animatedLayout={layout}>
        {section.rows.map((r) => <Row key={r.item.id} ctx={ctx} row={r} showPipeline={showPipeline} />)}
        {section.more.map((m) => <MoreRow key={`${m.pipeline.id} ${m.stage.id}`} ctx={ctx} more={m} showPipeline={showPipeline} />)}
      </List>
    </VStack>
  );
}

export function YourTurn({ ctx }: YourTurnProps) {
  const teams = useMemo(() => stageTeams(ctx.state, ctx.a), [ctx.state, ctx.a]);
  const [lensValue, setLensValue] = useState<string>(ALL);
  // A team that is no longer on any stage falls back to all of them.
  const lens = teams.find((t) => teamValue(t) === lensValue);
  const sections = useMemo(
    () => yourTurn(ctx.state, ctx.a, ctx.today, { now: ctx.now, isEveryone: ctx.isEveryone, team: lens }),
    [ctx.state, ctx.a, ctx.today, ctx.now, ctx.isEveryone, lens],
  );
  const showPipeline = ctx.live.length >= 2;
  // The area whose rows and following content glide when a list changes (accept, unblock, a push).
  const rootRef = useRef<HTMLElement>(null);
  const layout = useAnimatedLayout({ containerRef: rootRef });

  if (!ctx.loaded) {
    return (
      <VStack gap={2} className="pl-turn">
        {[0, 1, 2, 3].map((i) => <Skeleton key={i} index={i} height="var(--spacing-12)" />)}
      </VStack>
    );
  }

  if (!teams.length) {
    // A manager on no team doesn't get this tab; Needs attention is their landing.
    if (ctx.isManager) return null;
    const names = ctx.managers.map((m) => m.name);
    const ask = names.length ? `Ask ${orText(names)} (they manage pipelines)` : 'Ask a workspace admin';
    return (
      <EmptyState headingLevel={2} icon={<LineGlyph lit={-1} tone="dormant" />} title="You're not on any stage team yet"
        description={`Each stage belongs to a team. ${ask} to add you, or to add your team to a stage.`} />
    );
  }

  const lensPicker = teams.length >= 2 && (
    <Selector label="Teams" value={lens ? teamValue(lens) : ALL} onChange={setLensValue}
      options={[{ value: ALL, label: 'All my teams' }, ...teams.map((t) => ({ value: teamValue(t), label: ctx.teamLabel(t) }))]}
      width={ctx.isNarrow ? '100%' : undefined} presentation="adaptive" />
  );

  if (!sections.length) {
    const named = orText((lens ? [lens] : teams).map((t) => ctx.teamLabel(t)));
    return (
      <VStack gap={3} className="pl-turn">
        {lensPicker}
        <EmptyState headingLevel={2} icon={<LineGlyph lit={1} />} title="Nothing needs your team right now"
          description={`Items show up here when someone hands one to ${named}, or when your team has work in progress.`}
          actions={<Button label="Open the board" onClick={() => ctx.openBoard()} />} />
      </VStack>
    );
  }

  return (
    <VStack gap={4} className="pl-turn" ref={rootRef}>
      {lensPicker}
      {sections.map((s) => <Section key={s.id} ctx={ctx} section={s} showPipeline={showPipeline} layout={layout} />)}
    </VStack>
  );
}
