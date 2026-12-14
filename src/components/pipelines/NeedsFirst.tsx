// "Needs first" and "Needed by", a Collapsible in the item drawer (docs/specs/2026-12-pipelines-redesign.md,
// section 3.4, item 5). Items in pipelines the viewer can't see are only counted (the server sends `openDeps`).
//
// Changing the list sends `depends` with the ids the viewer can see. The server keeps the hidden ones itself
// (setWaitsOn merges them back in) and refuses any id the sender can't see, so hidden ids are never sent.
import { useEffect, useState } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Token } from '@astryxdesign/core/Token';
import { Selector } from '@astryxdesign/core/Selector';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Icon as AxIcon } from '@astryxdesign/core/Icon';
import { Collapsible } from '@astryxdesign/core/Collapsible';
import { List, ListItem } from '@astryxdesign/core/List';
import type { AnimatedLayout } from '@astryxdesign/core/hooks';
import { LIMITS, openDeps, stageOf, type WorkItem } from '../../pipelines.ts';
import { usePipelineRequest } from './usePipelineRequest.ts';
import type { NeedsFirstProps } from './types.ts';

// `animatedLayout` is the drawer body's handle (docs/specs/2026-12-pipelines-visual.md, section 4.7), so opening
// this section glides the sections below it like the drawer's other Collapsibles.
export function NeedsFirst({ ctx, item, canEdit, onOpenItem, animatedLayout }: NeedsFirstProps & { animatedLayout?: AnimatedLayout }) {
  const req = usePipelineRequest();
  const all = ctx.state.items;
  const live = new Set(ctx.live.map((p) => p.id));
  const visible = all.filter((i) => item.waitsOn?.includes(i.id));
  const ids = visible.map((i) => i.id);
  const hidden = Math.max(0, (item.openDeps ?? 0) - openDeps(item, all).length);
  const neededBy = all.filter((i) => i.state === 'active' && i.waitsOn?.includes(item.id));
  const count = visible.length + hidden;
  const candidates = all.filter((i) => i.id !== item.id && i.state === 'active' && live.has(i.pipelineId) && !ids.includes(i.id));
  // What it already waits on, hidden ids included, counts toward the limit.
  const room = (item.waitsOn?.length ?? 0) < LIMITS.waitsOn;

  // A refusal (a cycle, itself, the limit) shows under the selector until the next change.
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (req.error) setError(req.error); }, [req.error]);

  // Hidden from people who can't change it when there is nothing to show.
  if (!canEdit && count === 0 && neededBy.length === 0) return null;

  const pipelineName = (i: WorkItem) => ctx.pipelineOf(i.pipelineId)?.name ?? '';
  const whereText = (i: WorkItem) => {
    const p = ctx.pipelineOf(i.pipelineId);
    return [pipelineName(i), i.state === 'done' ? 'Done' : (p && stageOf(p, i.stageId)?.name) || ''].filter(Boolean).join(' · ');
  };
  const change = (next: string[]) => {
    setError(null);
    req.send({ op: 'depends', id: item.id, ids: next });
  };

  return (
    <Collapsible animatedLayout={animatedLayout} trigger={<Text type="large" weight="semibold">{`Needs first (${count})`}</Text>} defaultIsOpen={count > 0 || neededBy.length > 0}>
      <VStack gap={3}>
        <Text type="supporting">This item needs these done first. Its team is told when they're finished.</Text>
        {visible.length > 0 && (
          <List hasDividers density="compact">
            {visible.map((i) => (
              <ListItem
                key={i.id}
                label={<Text maxLines={2}>{i.title}</Text>}
                description={whereText(i)}
                onClick={() => onOpenItem(i.id)}
                endContent={
                  <HStack gap={1} vAlign="center">
                    <Token size="sm" label={i.state === 'done' ? 'Done' : 'Open'} color={i.state === 'done' ? 'green' : 'gray'} />
                    {canEdit && <IconButton size="sm" variant="ghost" label={`Remove ${i.title}`} tooltip="Remove" icon={<AxIcon icon="close" />} isDisabled={req.isBusy} onClick={() => change(ids.filter((x) => x !== i.id))} />}
                  </HStack>
                }
              />
            ))}
          </List>
        )}
        {hidden > 0 && <Text type="supporting">{`${hidden} more in pipelines you can't see`}</Text>}
        {canEdit && room && (
          <Selector
            label="Add an item it needs"
            isLabelHidden
            placeholder="Add an item it needs…"
            hasSearch
            width="100%"
            presentation="adaptive"
            isLoading={req.isBusy}
            isDisabled={req.isBusy || candidates.length === 0}
            options={candidates.map((i) => ({ value: i.id, label: i.title, description: whereText(i) }))}
            value={undefined}
            onChange={(v: string) => { if (v) change([...ids, v]); }}
            status={error ? { type: 'error', message: error } : undefined}
          />
        )}
        {error && !(canEdit && room) && <Text type="supporting" color="secondary">{error}</Text>}
        {neededBy.length > 0 && (
          <VStack gap={2}>
            <Heading level={4}>{`Needed by (${neededBy.length})`}</Heading>
            <List hasDividers density="compact">
              {neededBy.map((i) => (
                <ListItem key={i.id} label={<Text maxLines={2}>{i.title}</Text>} description={whereText(i)} onClick={() => onOpenItem(i.id)} />
              ))}
            </List>
          </VStack>
        )}
      </VStack>
    </Collapsible>
  );
}
