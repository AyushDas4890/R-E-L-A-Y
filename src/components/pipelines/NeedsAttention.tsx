// Needs attention (docs/specs/2026-12-pipelines-redesign.md, section 3.7): for people who manage pipelines,
// across every live pipeline. A count line; with 2 or more pipelines, a list of pipelines that narrows the view;
// toggles for each kind of trouble (only kinds that have any), each with a tooltip; one row per item, its worst
// reason first (src/workHealth.ts); set-up problems from src/pipelineSetup.ts; and an empty state.
import { useMemo, useRef, useState } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { StackItem } from '@astryxdesign/core/Stack';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Token } from '@astryxdesign/core/Token';
import { Link } from '@astryxdesign/core/Link';
import { List, ListItem } from '@astryxdesign/core/List';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { Skeleton } from '@astryxdesign/core/Skeleton';
import { ScrollableArea } from '@astryxdesign/core/ScrollableArea';
import { ToggleButton, ToggleButtonGroup } from '@astryxdesign/core/ToggleButton';
import { useAnimatedLayout } from '@astryxdesign/core/hooks';
import { stageOf } from '../../pipelines.ts';
import { dayText, dueText, rowActions, type TokenColor } from '../../pipelineView.ts';
import { alsoText, healthOf, HEALTH_KINDS, healthLabel, type HealthKind, type HealthRow } from '../../workHealth.ts';
import { setupProblems } from '../../pipelineSetup.ts';
import { ItemRow, ownerText } from './ItemRow.tsx';
import type { NeedsAttentionProps, PipelineCtx } from './types.ts';
import { LineGlyph, StageMini } from './StageMarks.tsx';

// The worst-reason token's colour: red for blocked and late, orange for stuck and held up, quieter for the rest.
const KIND_COLOR: Record<HealthKind, TokenColor> = {
  blocked: 'red',
  overdue: 'red',
  stuck: 'orange',
  atRisk: 'orange',
  unowned: 'gray',
  dueSoon: 'yellow',
};

// The row's state rail (pipelines.css): the same reading as the token colour, in the rail's tones.
const RAIL: Record<HealthKind, 'info' | 'orange' | 'error' | 'neutral'> = {
  blocked: 'error',
  overdue: 'error',
  stuck: 'orange',
  atRisk: 'orange',
  unowned: 'neutral',
  dueSoon: 'info',
};

const needText = (n: number) => (n === 0 ? 'All clear' : `${n} ${n === 1 ? 'needs' : 'need'} attention`);

// The token for the worst reason. An item due soon says when, so one due tomorrow doesn't read "in 3 days".
const kindText = (row: HealthRow, today: string): string => (row.kind === 'dueSoon' && row.item.due ? `Due ${dueText(row.item.due, today).slice(1, -1)}` : healthLabel(row.kind));

// What the token leaves out: why it is blocked, or how late it is.
function moreText({ kind, item }: HealthRow, today: string): string {
  if (kind === 'blocked' && item.blocked?.reason.trim()) return `“${item.blocked.reason.trim()}”`;
  if (kind === 'overdue' && item.due) return `Due ${dayText(item.due)} ${dueText(item.due, today)}`;
  return '';
}

// "Pipeline · Stage · Team · Sam", then the worst reason as a token, its detail, and the other reasons.
function RowDescription({ ctx, row }: { ctx: PipelineCtx; row: HealthRow }) {
  const { pipeline, item } = row;
  const stage = stageOf(pipeline, item.stageId);
  const team = stage ? ctx.teamLabel(stage.team) : '';
  const where = [pipeline.name, stage?.name ?? 'a removed stage', team.toLowerCase() === stage?.name.trim().toLowerCase() ? '' : team, ownerText(ctx, pipeline, item)]
    .filter(Boolean).join(' · ');
  const also = [moreText(row, ctx.today), alsoText(row)].filter(Boolean).join(' · ');
  return (
    <VStack as="span" gap={0.5}>
      <Text type="supporting" size="sm" maxLines={2}>{where}</Text>
      <HStack as="span" gap={1} wrap="wrap" vAlign="center">
        <Token size="sm" label={kindText(row, ctx.today)} color={KIND_COLOR[row.kind]} />
        {also && <Text type="supporting" size="sm">{also}</Text>}
      </HStack>
    </VStack>
  );
}

export function NeedsAttention({ ctx }: NeedsAttentionProps) {
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [pickedKind, setPickedKind] = useState<HealthKind | null>(null);
  const health = useMemo(() => healthOf(ctx.state, ctx.now, ctx.today, { onTeam: ctx.onTeam }), [ctx]);
  const problems = useMemo(() => setupProblems(ctx.live, ctx.snap), [ctx]);
  // Rows that leave the list (unblocked, moved, filtered out) collapse and the rest glide.
  const rootRef = useRef<HTMLElement>(null);
  const layout = useAnimatedLayout({ containerRef: rootRef });

  if (!ctx.isManager) return null;
  if (!ctx.loaded) {
    return (
      <VStack gap={2} className="pl-turn">
        {[0, 1, 2, 3].map((i) => <Skeleton key={i} index={i} height="var(--spacing-12)" />)}
      </VStack>
    );
  }

  // Worked out on every render, so a pipeline that was archived, or a kind that no longer has any items,
  // falls back to everything instead of leaving an empty list with no control to clear it.
  const narrowed = pickedId ? health.pipelines.find((x) => x.pipeline.id === pickedId) ?? null : null;
  const counts = narrowed ? narrowed.counts : health.counts;
  const kind = pickedKind && counts[pickedKind] > 0 ? pickedKind : null;
  const inView = narrowed ? health.rows.filter((r) => r.pipeline.id === narrowed.pipeline.id) : health.rows;
  const rows = kind ? inView.filter((r) => r.kinds.includes(kind)) : inView;
  const flagged = inView.length;
  const active = narrowed ? narrowed.active : health.active;
  const shownProblems = narrowed ? problems.filter((x) => x.pipeline.id === narrowed.pipeline.id) : problems;
  const kinds = HEALTH_KINDS.filter((k) => counts[k.kind] > 0);
  // Needs attention only shows Open and, for managers, Move (from the same helper as every other row).
  const actionsFor = (row: HealthRow) => rowActions(row.pipeline, row.item, ctx.a)
    .filter((x) => x.kind === 'divider' || x.id === 'open' || x.id === 'move');

  return (
    <VStack gap={4} ref={rootRef} className="pl-turn">
      {flagged > 0 && (
        <Text as="p" size="lg">
          <Text type="inherit" weight="semibold" className="pl-count" key={flagged}>{flagged}</Text>
          {` of ${active} active ${active === 1 ? 'item' : 'items'} ${flagged === 1 ? 'needs' : 'need'} attention.`}
        </Text>
      )}

      {health.pipelines.length >= 2 && (
        <VStack gap={1}>
          <List hasDividers density="compact">
            {[...health.pipelines].sort((p, q) => q.flagged - p.flagged).map((x) => (
              <ListItem
                key={x.pipeline.id}
                itemKey={x.pipeline.id}
                startContent={<StageMini count={x.pipeline.stages.length} />}
                label={`${x.pipeline.name} · ${needText(x.flagged)}`}
                isSelected={narrowed?.pipeline.id === x.pipeline.id}
                onClick={() => setPickedId(x.pipeline.id)}
              />
            ))}
          </List>
          {narrowed && <Link onClick={() => setPickedId(null)}>All pipelines</Link>}
        </VStack>
      )}

      {kinds.length > 0 && (
        <ScrollableArea axis="inline" label="Kinds of trouble">
          <ToggleButtonGroup
            label="Kinds of trouble"
            size="sm"
            value={kind}
            onChange={(v) => setPickedKind(typeof v === 'string' ? (v as HealthKind) : null)}
          >
            {kinds.map((k) => <ToggleButton key={k.kind} value={k.kind} label={`${k.label} ${counts[k.kind]}`} tooltip={k.tip} />)}
          </ToggleButtonGroup>
        </ScrollableArea>
      )}

      {rows.length > 0 ? (
        <List hasDividers className="pl-list" animatedLayout={layout}>
          {rows.map((row) => (
            <ItemRow
              key={row.item.id}
              ctx={ctx}
              pipeline={row.pipeline}
              item={row.item}
              description={<RowDescription ctx={ctx} row={row} />}
              actions={actionsFor(row)}
              rail={RAIL[row.kind]}
            />
          ))}
        </List>
      ) : (
        <EmptyState
          isCompact
          headingLevel={3}
          icon={<LineGlyph lit={-1} tone="success" />}
          title="Nothing needs attention"
          description="Items show here when they're blocked, overdue, not accepted for 2 days, or have nobody on them."
        />
      )}

      {shownProblems.length > 0 && (
        <VStack gap={2}>
          <HStack gap={2} vAlign="center">
            <StackItem as="span" className="pl-tick" data-tone="error" aria-hidden />
            <Heading level={3}>Set-up problems</Heading>
          </HStack>
          <List hasDividers className="pl-list">
            {shownProblems.map((x) => (
              <ListItem
                key={`${x.pipeline.id}:${x.stage.id}`}
                itemKey={`${x.pipeline.id}:${x.stage.id}`}
                className="pl-row"
                data-tone="error"
                label={<Text>{x.text}</Text>}
                description={health.pipelines.length >= 2 && !narrowed ? x.pipeline.name : undefined}
                align="start"
                endContent={
                  <HStack className="pl-end" gap={2} vAlign="center">
                    <HStack className="pl-verbs" gap={2} vAlign="center">
                      <Button
                        size={ctx.isNarrow ? 'md' : 'sm'}
                        label="Fix in set-up"
                        onClick={() => ctx.openSetup({ mode: 'edit', pipelineId: x.pipeline.id, section: 'stages', stageId: x.stage.id })}
                      />
                    </HStack>
                  </HStack>
                }
              />
            ))}
          </List>
        </VStack>
      )}
    </VStack>
  );
}
