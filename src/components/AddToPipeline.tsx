// Turns a chat message into a work item: pick a pipeline you can start items in and check the title. The server
// records which message it came from and replies under it with a link to the item (server/pipelineRuntime.ts).
import { useState } from 'react';
import { Dialog } from '@astryxdesign/core/Dialog';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Selector } from '@astryxdesign/core/Selector';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Button } from '@astryxdesign/core/Button';
import { useRelayCtx } from '../ctx.ts';
import { LIMITS, type Pipeline } from '../pipelines.ts';
import { itemFromMessage } from '../pipelineView.ts';
import type { Message } from '../types.ts';

export function AddToPipeline({ message, pipelines, onClose }: { message: Message; pipelines: Pipeline[]; onClose: () => void }) {
  const { snap, send } = useRelayCtx();
  const [made] = useState(() => itemFromMessage(message.text, snap.users, snap.groups));
  const [pipelineId, setPipelineId] = useState(pipelines[0]?.id ?? '');
  const [title, setTitle] = useState(made.title);
  const pipeline = pipelines.find((p) => p.id === pipelineId) ?? pipelines[0];
  const problem = !title.trim() ? 'Give the item a title.' : title.trim().length > LIMITS.text ? `Use ${LIMITS.text} characters or fewer.` : '';
  const add = () => {
    if (problem || !pipeline) return;
    send({ t: 'pipeline', op: 'item', id: pipeline.id, title: title.trim(), notes: made.notes, messageId: message.id });
    onClose();
  };
  if (!pipeline) return null;
  return (
    <Dialog isOpen onOpenChange={(o) => { if (!o) onClose(); }} width={480} purpose="form" padding={6} aria-label="Add to a pipeline">
      <VStack gap={4}>
        <Heading level={2}>Add to a pipeline</Heading>
        <Text type="supporting">It starts in {pipeline.stages[0].name}. The message becomes its notes, and a reply under the message links to it.</Text>
        {pipelines.length > 1 && <Selector label="Pipeline" options={pipelines.map((p) => ({ value: p.id, label: p.name }))} value={pipeline.id} onChange={setPipelineId} />}
        <TextInput label="Title" value={title} onChange={setTitle} onEnter={add} description={problem || undefined} />
        <HStack gap={2} hAlign="end">
          <Button variant="ghost" label="Cancel" onClick={onClose} />
          <Button variant="primary" label="Add" isDisabled={!!problem} onClick={add} />
        </HStack>
      </VStack>
    </Dialog>
  );
}
