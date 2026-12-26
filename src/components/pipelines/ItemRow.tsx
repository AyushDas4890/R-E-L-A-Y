// The item row (docs/specs/2026-12-pipelines-redesign.md, section 3.3): one clickable ListItem, the same on
// Board, Your turn and Needs attention. Title up to two lines; then the next step (accent and bold when it is
// your move); then the state token, the extra tokens, and "Sam · 3d here · Due Fri 19 Dec"; and an Actions
// menu with only what applies right now, disabled with the reason when the rules refuse it.
// Visual layer (docs/specs/2026-12-pipelines-visual.md, section 4.5): the row is `.pl-row` with its state as
// data-state (or a caller's data-tone rail), drawn as a thin inset rail on the left by pipelines.css; a row that
// just entered its stage washes once (data-fresh); the end buttons sit in `.pl-end > .pl-verbs`, which the CSS
// moves to their own full-width line when the list is narrow.
import type { ReactNode } from 'react';
import { ListItem } from '@astryxdesign/core/List';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { Token } from '@astryxdesign/core/Token';
import { MoreMenu } from '@astryxdesign/core/MoreMenu';
import type { DropdownMenuOption } from '@astryxdesign/core/DropdownMenu';
import { ESCALATE, stageOf, type Pipeline, type WorkItem } from '../../pipelines.ts';
import { dayText, enteredStageAt, itemFlags, itemState, nextStep, rowActions, type RowAction, type RowActionId } from '../../pipelineView.ts';
import { panelFor, type ItemRowProps, type PipelineCtx } from './types.ts';
import { dataFlag } from './StageMarks.tsx';

const HOUR = 3_600_000;
const DAY = 86_400_000;
// A row that entered its stage this recently plays the arrival wash once when it mounts.
const FRESH_MS = 8_000;

// A rail colour a caller picks instead of the row's own state (Needs attention). Written as data-tone.
export type RowRail = 'info' | 'orange' | 'error' | 'neutral';

// Extra props on top of ItemRowProps: `rail` (above), and `endMark`, a non-button mark (Your turn's "Overdue"
// Token) shown at the end before the Actions menu. It sits outside `.pl-verbs`, so it never makes a row reflow
// or stretches like a button.
export type ItemRowExtra = { rail?: RowRail; endMark?: ReactNode };

// How long it has been on its stage: "just arrived", "5h here", "3d here".
export function ageText(item: WorkItem, now: number): string {
  const ms = Math.max(0, now - enteredStageAt(item));
  if (ms < HOUR) return 'just arrived';
  if (ms < DAY) return `${Math.floor(ms / HOUR)}h here`;
  return `${Math.floor(ms / DAY)}d here`;
}

// The age tint, tied to when managers are told (ESCALATE): a handoff not accepted for 2 days, blocked for 3,
// 2 days overdue. Warning from one day before that, error at it. The worst situation wins.
export type AgeTone = 'neutral' | 'warning' | 'error';
export function ageTone(item: WorkItem, now: number, today: string): AgeTone {
  if (item.state !== 'active') return 'neutral';
  const days: { age: number; limit: number }[] = [];
  if (item.handoff) days.push({ age: (now - item.handoff.at) / DAY, limit: ESCALATE.handoffDays });
  if (item.blocked) days.push({ age: (now - item.blocked.at) / DAY, limit: ESCALATE.blockedDays });
  if (item.due && item.due < today) days.push({ age: Math.round((Date.parse(today) - Date.parse(item.due)) / DAY), limit: ESCALATE.overdueDays });
  if (days.some((d) => d.age >= d.limit)) return 'error';
  if (days.some((d) => d.age >= d.limit - 1)) return 'warning';
  return 'neutral';
}

// The one state token plus "Overdue" / "Needs 2 first" when true. The same on rows, in the drawer, in Your
// turn and in Needs attention.
export function StateTokens({ ctx, pipeline, item }: { ctx: PipelineCtx; pipeline: Pipeline; item: WorkItem }) {
  const state = itemState(pipeline, item, ctx.a);
  return (
    <>
      <Token size="sm" label={state.text} color={state.color} />
      {itemFlags(item, ctx.today).map((f) => <Token key={f.text} size="sm" label={f.text} color={f.color} />)}
    </>
  );
}

// "Sam", or "Nobody on it" when nobody is assigned or the assignee isn't on the stage's team.
export function ownerText(ctx: PipelineCtx, pipeline: Pipeline, item: WorkItem): string {
  const stage = stageOf(pipeline, item.stageId);
  const owned = !!item.assignee && (!stage || ctx.onTeam(item.assignee, stage.team));
  return owned ? ctx.nameOf(item.assignee!) : 'Nobody on it';
}

const menuItems = (actions: RowAction[], run: (id: RowActionId) => void): DropdownMenuOption[] => actions.map((x): DropdownMenuOption => (
  x.kind === 'divider'
    ? { type: 'divider' }
    : { id: x.id, label: x.label, onClick: () => run(x.id), ...(x.disabledReason ? { isDisabled: true, description: x.disabledReason } : {}) }
));

export function ItemRow({ ctx, pipeline, item, showPipeline, description, lead, endActions, actions, onAction, onOpen, drag, isSelected, rail, endMark }: ItemRowProps & ItemRowExtra) {
  const stage = stageOf(pipeline, item.stageId);
  const active = item.state === 'active';
  const step = nextStep(pipeline, item, ctx.a, ctx.teamLabel);
  const tone = ageTone(item, ctx.now, ctx.today);
  // The tint marks a long wait; an item that is late but only just reached this stage keeps plain text.
  const tinted = tone !== 'neutral' && ctx.now - enteredStageAt(item) >= DAY;
  const fresh = active && ctx.now - enteredStageAt(item) < FRESH_MS;
  const run = onAction ?? ((id: RowActionId) => {
    if (id === 'unblock') ctx.send({ t: 'pipeline', op: 'block', id: item.id, reason: null });
    else ctx.openItem(item.id, panelFor(id));
  });
  const list = actions ?? rowActions(pipeline, item, ctx.a);
  // Each part stays in one piece when the line wraps ("Due Fri 1 Jan", "just arrived").
  const whole = (s: string) => s.replace(/ /g, '\u00a0');
  const meta = [lead, active ? ownerText(ctx, pipeline, item) : item.assignee ? ctx.nameOf(item.assignee) : '', !tinted && active ? whole(ageText(item, ctx.now)) : '', active && item.due ? whole(`Due ${dayText(item.due)}`) : '']
    .filter(Boolean).join(' · ');

  return (
    <ListItem
      className="pl-row"
      itemKey={item.id}
      data-state={rail ? undefined : itemState(pipeline, item, ctx.a).kind}
      data-tone={rail}
      data-fresh={dataFlag(fresh)}
      label={<Text maxLines={2} weight="medium">{item.title}</Text>}
      description={
        <VStack as="span" gap={0.5}>
          {showPipeline && <Text type="supporting" size="sm" maxLines={1}>{`${pipeline.name} · ${item.state === 'done' ? 'Done' : stage?.name ?? 'a removed stage'}`}</Text>}
          {description ?? (
            <>
              {active && <Text size="sm" color={step.mine ? 'accent' : 'secondary'} weight={step.mine ? 'semibold' : undefined} maxLines={2}>{step.text}</Text>}
              <HStack gap={1} wrap="wrap" vAlign="center">
                <StateTokens ctx={ctx} pipeline={pipeline} item={item} />
                {/* Past a warning threshold the age shows as a tinted token instead of plain text. */}
                {active && tinted && <Token size="sm" label={ageText(item, ctx.now)} color={tone === 'error' ? 'red' : 'orange'} />}
                {meta && <Text type="supporting" size="sm">{meta}</Text>}
              </HStack>
            </>
          )}
        </VStack>
      }
      endContent={(endActions || endMark || list.length > 0) ? (
        <HStack className="pl-end" gap={2} vAlign="center">
          {endActions && <HStack className="pl-verbs" gap={2} vAlign="center">{endActions}</HStack>}
          {endMark}
          {list.length > 0 && <MoreMenu label={`Actions for ${item.title}`} size="sm" alignment="end" presentation="adaptive" items={menuItems(list, run)} />}
        </HStack>
      ) : undefined}
      onClick={(e) => {
        // A pick in the Actions menu bubbles here through React's portal: its target isn't in the row (and the
        // menu's rows aren't buttons, which the row would skip), so only clicks inside the row open it.
        if (!(e.currentTarget as Node).contains(e.target as Node)) return;
        if (onOpen) onOpen();
        else ctx.openItem(item.id);
      }}
      isSelected={isSelected}
      align="start"
      {...(drag ? { draggable: true, onDragStart: drag.onDragStart, onDragEnd: drag.onDragEnd } : {})}
    />
  );
}
