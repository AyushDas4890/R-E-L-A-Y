// The New item dialog (docs/specs/2026-12-pipelines-redesign.md, section 3.5). No drawer is open when it shows,
// so a Dialog is allowed; it fills the screen at 768 px and below. It sends one `item` op with the title and,
// when given, the owner, due date and notes. It waits for the server: once the push shows a new item by the
// viewer with that title, it calls onCreated (the frame closes it and opens the drawer on the item). A refusal,
// the "a lot of new items" rate limit included, shows as a Banner inside it and keeps every field.
import { useEffect, useRef, useState, type ComponentProps } from 'react';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { Layout, LayoutContent, LayoutFooter } from '@astryxdesign/core/Layout';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Button } from '@astryxdesign/core/Button';
import { Banner } from '@astryxdesign/core/Banner';
import { Selector } from '@astryxdesign/core/Selector';
import { TextInput } from '@astryxdesign/core/TextInput';
import { TextArea } from '@astryxdesign/core/TextArea';
import { DateInput } from '@astryxdesign/core/DateInput';
import { Collapsible } from '@astryxdesign/core/Collapsible';
import { StageMini } from './StageMarks.tsx';
import { LIMITS, type Pipeline, type PipelineEvent } from '../../pipelines.ts';
import { permissionsOf } from '../../roles.ts';
import { createdItemId, usePipelineRequest } from './usePipelineRequest.ts';
import type { NewItemDialogProps, PipelineCtx } from './types.ts';

type Day = ComponentProps<typeof DateInput>['value'];

// The "Who's on it" value for nobody. Not '', so the Selector shows it as picked.
const NOBODY = 'nobody';

type Choice = { value: string; label: string };
type ChoiceItem = Choice | { type: 'section'; title: string; options: Choice[] };

// "Nobody yet", then the first stage's team, then everyone else who can see the pipeline (the server ignores an
// owner who can't see it). Active people who aren't bots, by name.
function ownerChoices(ctx: PipelineCtx, p: Pipeline): ChoiceItem[] {
  const first = p.stages[0];
  const people = Object.values(ctx.snap.users)
    .filter((u) => !u.bot && !u.inactive)
    .sort((x, y) => x.name.localeCompare(y.name));
  const onFirst = (id: string) => !!first && ctx.onTeam(id, first.team);
  const sees = (id: string) => p.stages.some((s) => ctx.onTeam(id, s.team)) || permissionsOf(ctx.snap.users[id], ctx.snap.roles).has('managePipelines');
  const team = people.filter((u) => onFirst(u.id)).map((u) => ({ value: u.id, label: u.name }));
  const others = people.filter((u) => !onFirst(u.id) && sees(u.id)).map((u) => ({ value: u.id, label: u.name }));
  const out: ChoiceItem[] = [{ value: NOBODY, label: 'Nobody yet' }];
  if (team.length) out.push({ type: 'section', title: `${first.name} team`, options: team });
  if (others.length) out.push({ type: 'section', title: 'Others who can see this pipeline', options: others });
  return out;
}

export function NewItemDialog({ ctx, pipelineId, fromTurn, onClose, onCreated }: NewItemDialogProps) {
  // Pipelines this person can start items in. Worked out on every render, so one archived meanwhile drops out.
  const startable = ctx.live.filter(ctx.canStart);
  const [pickedId, setPickedId] = useState<string | null>(() =>
    (pipelineId && startable.some((p) => p.id === pipelineId) ? pipelineId : startable[0]?.id) ?? null);
  const pipeline = startable.find((p) => p.id === pickedId) ?? null;
  const first = pipeline?.stages[0];

  const [title, setTitle] = useState('');
  const [owner, setOwner] = useState(NOBODY);
  const [due, setDue] = useState<Day>(undefined);
  const [notes, setNotes] = useState('');
  const req = usePipelineRequest();

  const pick = (id: string) => {
    if (id === pickedId) return;
    setPickedId(id);
    // The people who can own it differ between pipelines.
    setOwner(NOBODY);
  };

  // Confirmed: find the new item and hand it to the frame, once.
  const done = useRef(false);
  useEffect(() => {
    if (req.status !== 'ok' || done.current || !req.lastSent) return;
    done.current = true;
    const id = createdItemId(req.lastSent.ev, req.lastSent.before, ctx.state, ctx.me);
    if (id) onCreated(id);
    else onClose();
  }, [req.status, req.lastSent, ctx.state, ctx.me, onCreated, onClose]);

  const tooLong = title.trim().length > LIMITS.text;
  const canCreate = !!pipeline && !!title.trim() && !tooLong && !req.isBusy && req.status !== 'ok';

  const create = () => {
    if (!canCreate || !pipeline) return;
    const ev: Omit<PipelineEvent, 't'> = { op: 'item', id: pipeline.id, title: title.trim() };
    if (owner !== NOBODY) ev.assignee = owner;
    if (due) ev.due = due;
    if (notes.trim()) ev.notes = notes;
    req.send(ev);
  };

  const close = (open: boolean) => { if (!open) onClose(); };
  const heading = pipeline ? `New item in ${pipeline.name}` : 'New item';

  // A scrolling middle between a fixed header (with the close button) and footer, so it never runs off a phone.
  return (
    <Dialog
      isOpen
      onOpenChange={close}
      variant={ctx.isNarrow ? 'fullscreen' : 'standard'}
      width={520}
      maxHeight="88dvh"
      purpose="form"
      aria-label={heading}
    >
      <Layout
        header={<DialogHeader title={heading} subtitle={first ? `It starts with ${first.name}.` : undefined} onOpenChange={close} hasDivider />}
        footer={
          <LayoutFooter hasDivider>
            <HStack gap={2} hAlign="end" width="100%">
              <Button variant="ghost" label="Cancel" onClick={onClose} />
              <Button variant="primary" label="Create item" isDisabled={!canCreate && !req.isBusy} isLoading={req.isBusy} onClick={create} />
            </HStack>
          </LayoutFooter>
        }
        content={
          <LayoutContent>
            <VStack gap={4} className="pl-sheet">
              {req.error && <Banner status="error" title={req.error} />}
              {fromTurn && startable.length >= 2 && (
                <Selector label="Pipeline" width="100%" options={startable.map((p) => ({ value: p.id, label: p.name }))} value={pickedId ?? undefined} onChange={pick} />
              )}
              {pipeline && (
                // Where the item enters the line: stage 1 at full hue. Keyed by pipeline, so a change fades in.
                <HStack key={pipeline.id} className="pl-entry">
                  <StageMini count={pipeline.stages.length} lit={0} />
                </HStack>
              )}
              <TextInput
                label="What is it?"
                isRequired
                placeholder="Door handle v2"
                value={title}
                onChange={setTitle}
                onEnter={create}
                hasAutoFocus
                status={tooLong ? { type: 'error', message: `Use ${LIMITS.text} characters or fewer.` } : undefined}
              />
              <Collapsible trigger="Add details (optional)" defaultIsOpen={false}>
                <VStack gap={4}>
                  {pipeline && (
                    <Selector label="Who's on it" width="100%" hasSearch options={ownerChoices(ctx, pipeline)} value={owner} onChange={setOwner} />
                  )}
                  <DateInput label="Due" width="100%" hasClear value={due} onChange={setDue} />
                  <TextArea label="Notes" rows={4} maxLength={LIMITS.notes} value={notes} onChange={setNotes} />
                </VStack>
              </Collapsible>
            </VStack>
          </LayoutContent>
        }
      />
    </Dialog>
  );
}
