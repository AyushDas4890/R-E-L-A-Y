// Archived pipelines (docs/specs/2026-12-pipelines-redesign.md, section 3.9), for managers. It replaces the tab
// content. Each row has Restore, which sends {op:'archive', id, archived:false} and waits for the server; once
// it is confirmed, the frame opens that pipeline's Board (onRestored).
import { useEffect, useState } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Heading } from '@astryxdesign/core/Heading';
import { Button } from '@astryxdesign/core/Button';
import { Banner } from '@astryxdesign/core/Banner';
import { Link } from '@astryxdesign/core/Link';
import { List, ListItem } from '@astryxdesign/core/List';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { usePipelineRequest } from './usePipelineRequest.ts';
import type { ArchivedPipelinesProps } from './types.ts';
import { LineGlyph, StageMini } from './StageMarks.tsx';

export function ArchivedPipelines({ ctx, onBack, onRestored }: ArchivedPipelinesProps) {
  // One request for the whole list: one Restore at a time.
  const restore = usePipelineRequest();
  const [restoring, setRestoring] = useState<string | null>(null);

  useEffect(() => {
    if (restore.status === 'ok' && restoring) {
      const id = restoring;
      setRestoring(null);
      restore.reset();
      onRestored(id);
    }
    // Only a change of status matters here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restore.status]);

  const itemCount = (pipelineId: string) => ctx.state.items.filter((i) => i.pipelineId === pipelineId).length;

  return (
    <VStack gap={4}>
      <HStack>
        <Link onClick={onBack}>Back to pipelines</Link>
      </HStack>
      <Heading level={2}>Archived pipelines</Heading>
      {restore.error && <Banner status="error" title={restore.error} />}
      {ctx.archived.length === 0 ? (
        <EmptyState title="No archived pipelines" description="Archive one from Edit this pipeline. It waits here, with its items, until you restore it." icon={<LineGlyph lit={-1} tone="dormant" />} />
      ) : (
        <List hasDividers>
          {ctx.archived.map((p) => {
            const n = itemCount(p.id);
            return (
              <ListItem key={p.id} label={`${p.name} · ${n} ${n === 1 ? 'item' : 'items'}`}
                startContent={ctx.isNarrow ? undefined : <StageMini count={p.stages.length} dormant />}
                endContent={
                  <Button size="sm" label="Restore" isLoading={restore.isBusy && restoring === p.id} isDisabled={restore.isBusy}
                    onClick={() => { setRestoring(p.id); restore.send({ op: 'archive', id: p.id, archived: false }); }} />
                } />
            );
          })}
        </List>
      )}
    </VStack>
  );
}
