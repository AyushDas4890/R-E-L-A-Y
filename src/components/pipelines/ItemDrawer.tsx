// The item drawer (docs/specs/2026-12-pipelines-redesign.md, section 3.4). A native modal, so every follow-up
// question, result and refusal renders inside it: no promptDialog, toast or outside Dialog.
//
// The outer ItemDrawer owns the Drawer, the item shown (Needs first can switch it) and the back stack. The body
// is keyed by the item id, so drafts, inputs and the confirmation line start fresh for each item.
//
// Layout: the DrawerHeader (with its close button) sits in the Layout's header slot and everything else in one
// LayoutContent, which scrolls on its own. So the close button stays in view however tall the body is.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type KeyboardEvent, type ReactNode } from 'react';
import { Drawer, DrawerHeader } from '@astryxdesign/core/Drawer';
import { Layout, LayoutContent } from '@astryxdesign/core/Layout';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { StackItem } from '@astryxdesign/core/Stack';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Token } from '@astryxdesign/core/Token';
import { Card } from '@astryxdesign/core/Card';
import { Banner } from '@astryxdesign/core/Banner';
import { Link } from '@astryxdesign/core/Link';
import { Selector } from '@astryxdesign/core/Selector';
import { TextInput } from '@astryxdesign/core/TextInput';
import { TextArea } from '@astryxdesign/core/TextArea';
import { DateInput } from '@astryxdesign/core/DateInput';
import { FileInput } from '@astryxdesign/core/FileInput';
import { MoreMenu } from '@astryxdesign/core/MoreMenu';
import type { DropdownMenuOption } from '@astryxdesign/core/DropdownMenu';
import { Stepper, Step } from '@astryxdesign/core/Stepper';
import { Collapsible } from '@astryxdesign/core/Collapsible';
import { CheckboxList, CheckboxListItem } from '@astryxdesign/core/CheckboxList';
import { MetadataList, MetadataListItem } from '@astryxdesign/core/MetadataList';
import { InfoTip } from '@astryxdesign/core/InfoTip';
import { Timestamp } from '@astryxdesign/core/Timestamp';
import { List, ListItem } from '@astryxdesign/core/List';
import { Icon as AxIcon } from '@astryxdesign/core/Icon';
import { useAnimatedLayout, useAnnounce, useMediaQuery, type AnimatedLayout } from '@astryxdesign/core/hooks';
import { checksAt, LIMITS, sees, stageIndex, stageOf, type Pipeline, type PipelineEvent, type TimelineEntry, type WorkItem } from '../../pipelines.ts';
import { actorFromSnapshot, dueText, itemState, nextStep, rowActions, sentBackOf, timelineText, whenText, type ItemStateKind, type RowActionId } from '../../pipelineView.ts';
import { Icon } from '../Icon.tsx';
import { ActionPanel } from './ActionPanel.tsx';
import { NeedsFirst } from './NeedsFirst.tsx';
import { StateTokens } from './ItemRow.tsx';
import { usePipelineRequest } from './usePipelineRequest.ts';
import { CheckMeter, dataFlag } from './StageMarks.tsx';
import { hueClass, panelFor, stageAt, type ItemDrawerProps, type PanelKind, type PipelineCtx } from './types.ts';

const CONFIRM_MS = 4000;
// The Selector sentinel for "Nobody yet" (a Selector value has to be a string).
const NOBODY = '__nobody';

// The status card's state rail and wash take the state Token's colour (pipelines.css, section E).
const STATUS_TONE: Partial<Record<ItemStateKind, string>> = {
  toAccept: 'info',
  sentBack: 'orange',
  blocked: 'error',
  ready: 'accent',
  done: 'success',
};

const readFile = (f: File) => new Promise<string>((ok, fail) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result));
  r.onerror = () => fail(r.error ?? new Error('read failed'));
  r.readAsDataURL(f);
});

// A time in milliseconds as a Timestamp inside a sentence (Timestamp takes seconds or ISO strings).
const at = (ms: number, format: ComponentProps<typeof Timestamp>['format']) => (
  <Timestamp value={new Date(ms).toISOString()} format={format} type="inherit" color="inherit" />
);

// "Build team", or "Everyone" for the default space.
const teamText = (ctx: PipelineCtx, p: Pipeline, stageId: string): string => {
  const s = stageOf(p, stageId);
  if (!s) return '';
  if (ctx.isEveryone(s.team)) return 'Everyone';
  const label = ctx.teamLabel(s.team);
  return /\bteam$/i.test(label) ? label : `${label} team`;
};

export function ItemDrawer({ ctx, itemId, panel, onPanelChange, moveTo, onClose }: ItemDrawerProps) {
  // The item shown, and the ones Needs first switched away from ("Back to <previous title>"). A new item from
  // the frame starts over.
  const [shownFor, setShownFor] = useState(itemId);
  const [current, setCurrent] = useState(itemId);
  const [stack, setStack] = useState<string[]>([]);
  const [renaming, setRenaming] = useState(false);
  if (shownFor !== itemId) {
    setShownFor(itemId);
    setCurrent(itemId);
    setStack([]);
    setRenaming(false);
  }

  // The body scrolls on its own. Every item switch inside the drawer (Needs first, Needed by, Back) starts it at
  // the top before paint, so the status card is never left clipped above the scrollport.
  const bodyRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { bodyRef.current?.scrollTo({ top: 0 }); }, [current]);
  // Opening or closing a section glides the content below it instead of jumping.
  const layout = useAnimatedLayout({ containerRef: bodyRef });

  const item = ctx.itemOf(current);
  const pipeline = item ? ctx.pipelineOf(item.pipelineId) : undefined;
  // The item went away (or out of sight): close rather than show nothing.
  useEffect(() => { if (!item || !pipeline) onClose(); }, [item, pipeline, onClose]);
  if (!item || !pipeline) return null;

  const switchTo = (id: string) => {
    if (id === current) return;
    setStack([...stack, current]);
    setCurrent(id);
    setRenaming(false);
    onPanelChange(null);
  };
  const back = () => {
    const prev = stack.at(-1);
    if (!prev) return;
    setStack(stack.slice(0, -1));
    setCurrent(prev);
    setRenaming(false);
    onPanelChange(null);
  };
  const previous = stack.length ? ctx.itemOf(stack.at(-1)!) : undefined;

  const { stage, index, count } = stageAt(pipeline, item);
  const working = canWork(ctx, pipeline, item);
  const subtitle = item.state === 'done'
    ? `${pipeline.name} · Done`
    : `${pipeline.name} · Stage ${index} of ${count}${stage ? ` · ${teamText(ctx, pipeline, stage.id)}` : ''}`;

  // Escape (or a scrim click) while renaming cancels the rename instead of closing the drawer.
  const onOpenChange = (isOpen: boolean) => {
    if (isOpen) return;
    if (renaming) return setRenaming(false);
    onClose();
  };

  return (
    <Drawer isOpen onOpenChange={onOpenChange} label={item.title} width={480} experimental={{ isFullWidthOnMobile: true }}>
      <Layout
        header={
          <DrawerHeader
            title={item.title}
            subtitle={subtitle}
            endContent={working && !renaming ? <IconButton size="sm" variant="ghost" label="Rename" tooltip="Rename" icon={<Icon n="pencil" />} onClick={() => setRenaming(true)} /> : undefined}
            onOpenChange={(isOpen) => { if (!isOpen) onClose(); }}
          />
        }
        content={
          <LayoutContent ref={bodyRef}>
            <VStack gap={5} className="pl-sheet pl-drawer-body">
              {previous && <Link onClick={back}>{`Back to ${previous.title}`}</Link>}
              <ItemBody
                key={item.id}
                ctx={ctx}
                pipeline={pipeline}
                item={item}
                panel={panel}
                onPanelChange={onPanelChange}
                moveTo={moveTo ?? null}
                renaming={renaming}
                onRenamingChange={setRenaming}
                onOpenItem={switchTo}
                layout={layout}
              />
            </VStack>
          </LayoutContent>
        }
      />
    </Drawer>
  );
}

// Changing the item (checks, details, files, links, rename, Needs first): its stage's team, or someone who
// manages pipelines, while it is active and the pipeline isn't archived. The server checks again.
function canWork(ctx: PipelineCtx, p: Pipeline, item: WorkItem): boolean {
  const s = stageOf(p, item.stageId);
  return !p.archived && item.state === 'active' && (ctx.a.manages || (!!s && ctx.a.on(s.team)));
}

// What the drawer-level request last sent, so its "Saved" or refusal shows next to that field.
type Field = 'rename' | 'unblock' | 'addCheck' | 'details' | 'file' | 'link' | 'comment';

interface BodyProps {
  ctx: PipelineCtx;
  pipeline: Pipeline;
  item: WorkItem;
  panel: PanelKind | null;
  onPanelChange: (panel: PanelKind | null) => void;
  moveTo: string | null;
  renaming: boolean;
  onRenamingChange: (renaming: boolean) => void;
  onOpenItem: (itemId: string) => void;
  layout: AnimatedLayout;
}

function ItemBody({ ctx, pipeline, item, panel, onPanelChange, moveTo, renaming, onRenamingChange, onOpenItem, layout }: BodyProps) {
  const { a } = ctx;
  // One request for the small edits (rename, Unblock, details, a new check, files, links, comments) and one for
  // the notes, so "Saved" stays put while something else is sent. Ticking a check is fire and forget.
  const misc = usePipelineRequest();
  const notesReq = usePipelineRequest();
  const [field, setField] = useState<Field | null>(null);
  const sendMisc = (f: Field, ev: Omit<PipelineEvent, 't' | 'id'>) => {
    setField(f);
    misc.send({ ...ev, id: item.id });
  };
  const errorFor = (f: Field) => (field === f ? misc.error : null);

  // The one-line confirmation after a panel or Unblock succeeds, shown for 4 s. The last one is kept after it
  // fades, so its reserved cell never changes height; it is announced once, so the visible copy is aria-hidden.
  const [confirm, setConfirm] = useState<{ text: string; seq: number } | null>(null);
  const [showing, setShowing] = useState(false);
  const announce = useAnnounce();
  const confirmDone = (text: string) => {
    setConfirm((c) => ({ text, seq: (c?.seq ?? 0) + 1 }));
    setShowing(true);
    announce(text);
  };
  useEffect(() => {
    if (!showing) return;
    const t = setTimeout(() => setShowing(false), CONFIRM_MS);
    return () => clearTimeout(t);
  }, [showing, confirm?.seq]);
  useEffect(() => {
    if (misc.status !== 'ok') return;
    if (field === 'unblock') confirmDone('Unblocked.');
    if (field === 'rename') onRenamingChange(false);
    // Inputs clear once the server has the text, so a refusal leaves it there to fix.
    if (field === 'link') setLink('');
    if (field === 'comment') setComment('');
    if (field === 'addCheck') setNewCheck('');
    // Only a new success matters here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [misc.status]);

  const working = canWork(ctx, pipeline, item);
  const active = item.state === 'active';
  const at0 = stageIndex(pipeline, item.stageId);
  const stage = pipeline.stages[at0];
  const next = pipeline.stages[at0 + 1];
  const onCur = !!stage && a.on(stage.team);
  const from = item.handoff ? stageOf(pipeline, item.handoff.from) : undefined;
  const to = item.handoff ? stageOf(pipeline, item.handoff.to) : undefined;
  const onFrom = !!from && a.on(from.team);
  const onTo = !!to && a.on(to.team);
  const step = nextStep(pipeline, item, a, ctx.teamLabel);
  const sentBack = sentBackOf(item, pipeline);
  const actions = rowActions(pipeline, item, a);
  const handAction = actions.find((x) => x.kind === 'action' && (x.id === 'handoff' || x.id === 'finish'));
  const handReason = handAction && handAction.kind === 'action' ? handAction.disabledReason : undefined;
  const live = !pipeline.archived && active;
  const state = itemState(pipeline, item, a);

  // A panel opened after scrolling (say "Mark blocked…" while reading History) brings the status card into view.
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)');
  const statusRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!panel) return;
    statusRef.current?.scrollIntoView({ block: 'nearest', behavior: reduced ? 'auto' : 'smooth' });
    // Only when a panel opens or changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panel]);

  // --- Rename ---
  const [title, setTitle] = useState(item.title);
  useEffect(() => { if (renaming) setTitle(item.title); // Only when renaming starts, so a push doesn't overwrite what is being typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [renaming]);
  const saveTitle = () => {
    const t = title.trim();
    if (!t || t === item.title) return onRenamingChange(false);
    sendMisc('rename', { op: 'itemUpdate', patch: { title: t } });
  };
  // Escape belongs to the input while it is open, not to the drawer.
  const escapeCancels = (cancel: () => void) => (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    cancel();
  };

  // --- Status card ---
  const openPanel = (id: RowActionId) => {
    if (id === 'unblock') return sendMisc('unblock', { op: 'block', reason: null });
    const p = panelFor(id);
    if (p) onPanelChange(p);
  };
  const shownInCard = new Set<RowActionId>();
  let primary: ReactNode = null;
  const helpers: ReactNode[] = [];
  if (item.state === 'done') {
    const finished = [...item.timeline].reverse().find((e) => e.kind === 'finished');
    const last = pipeline.stages.at(-1)?.name;
    helpers.push(finished
      ? `Finished ${whenText(finished.at, ctx.now)}${last ? ` by ${last}` : ''}.`
      : 'Finished.');
  } else if (pipeline.archived) {
    // nextStep already says the pipeline is archived; nothing can be done to the item.
  } else if (item.handoff && onTo) {
    shownInCard.add('accept').add('sendBack');
    primary = (
      <HStack gap={2} wrap="wrap">
        <Button variant="primary" label="Accept" onClick={() => onPanelChange('accept')} />
        <Button label="Send back" onClick={() => onPanelChange('sendBack')} />
      </HStack>
    );
  } else if (item.handoff && onFrom) {
    shownInCard.add('takeBack');
    primary = <Button label="Take back" onClick={() => onPanelChange('takeBack')} />;
    helpers.push(<>Waiting for {to?.name ?? 'the next stage'} to accept · sent {at(item.handoff.at, 'relative_short')} by {ctx.nameOf(item.handoff.by)}</>);
  } else if (!item.handoff && onCur && item.blocked) {
    shownInCard.add('unblock');
    primary = <Button variant="primary" label="Unblock" isLoading={misc.isBusy && field === 'unblock'} onClick={() => openPanel('unblock')} />;
  } else if (!item.handoff && onCur) {
    shownInCard.add(next ? 'handoff' : 'finish');
    const label = next ? `Hand off to ${next.name}${sentBack ? ' again' : ''}` : 'Finish';
    primary = <Button variant="primary" label={label} isDisabled={!!handReason} onClick={() => onPanelChange(next ? 'handoff' : 'finish')} />;
    if (sentBack) helpers.push('Check the reason above first.');
    if (handReason) helpers.push(handReason);
  } else {
    helpers.push(`${(item.handoff ? to?.name : stage?.name) ?? 'Another team'} has it. You can comment below.`);
  }

  // At most one Banner above the sentence.
  const lastDep = [...item.timeline].reverse().find((e) => e.kind === 'waits' || e.kind === 'ready');
  const sourceChannel = item.source && Object.hasOwn(ctx.snap.channels, item.source.channelId) ? ctx.snap.channels[item.source.channelId] : undefined;
  const openSource = () => {
    if (!item.source || !sourceChannel) return;
    const threadId = item.source.threadId;
    ctx.openChannel(sourceChannel.id);
    // The thread opens only when its first message is loaded; otherwise the conversation opens at its newest.
    if (ctx.snap.messages.some((x) => x.id === threadId)) ctx.openThread(threadId);
  };
  let banner: ReactNode = null;
  if (sentBack) {
    const said = sentBack.note.trim() ? `: “${sentBack.note.trim()}”` : '';
    banner = <Banner status="warning" title={<>{sentBack.stageName} sent it back {at(sentBack.at, 'relative')}{said}. Fix what's missing, then hand it off again.</>} />;
  } else if (item.blocked && active) {
    const reason = item.blocked.reason.trim() ? `: “${item.blocked.reason.trim()}”` : '';
    banner = <Banner status="error" title={`Blocked since ${whenText(item.blocked.at, ctx.now)} by ${ctx.nameOf(item.blocked.by)}${reason}`} />;
  } else if (active && lastDep?.kind === 'ready') {
    banner = <Banner status="success" title="Everything it needed first is finished." />;
  } else if (sourceChannel) {
    banner = (
      <HStack gap={2} vAlign="center" wrap="wrap">
        <Text type="supporting" size="sm">{`Made from a message in ${sourceChannel.kind === 'dm' ? 'a direct message' : `#${sourceChannel.name}`}`}</Text>
        <Link onClick={openSource}>Open the conversation</Link>
      </HStack>
    );
  }

  // The banner already gives the reason, so the sentence under it says only what to do (or who has it).
  let headline = step.text;
  if (sentBack && !item.blocked && step.mine) headline = `Fix it, then hand it to ${next?.name ?? 'the next stage'} again`;
  else if (item.blocked && active && !sentBack && !pipeline.archived) headline = step.mine ? 'Unblock it when it can go on' : `Blocked on ${stage?.name ?? 'its stage'}`;

  // More actions: Mark blocked, Take back (sender side), Send back (receiver side), then Move for managers.
  const more: DropdownMenuOption[] = [];
  if (live && onCur && !item.blocked) more.push({ id: 'block', label: 'Mark blocked…', onClick: () => onPanelChange('block') });
  if (live && item.handoff && onFrom) more.push({ id: 'takeBack', label: 'Take back', onClick: () => onPanelChange('takeBack') });
  if (live && item.handoff && onTo) more.push({ id: 'sendBack', label: 'Send back', onClick: () => onPanelChange('sendBack') });
  if (a.manages && !pipeline.archived) {
    if (more.length) more.push({ type: 'divider' });
    more.push({ id: 'move', label: 'Move to another stage…', endContent: <Token size="sm" label="Manager" />, onClick: () => onPanelChange('move') });
  }

  // --- Checklist ---
  const checks = active ? checksAt(pipeline, item, item.stageId) : [];
  const checksDone = checks.filter((c) => c.done).length;
  const [adding, setAdding] = useState(false);
  const [newCheck, setNewCheck] = useState('');
  const addCheck = () => {
    const t = newCheck.trim();
    if (!t) return;
    sendMisc('addCheck', { op: 'itemUpdate', patch: { addCheck: t } });
  };

  // --- Details ---
  const people = useMemo(() => Object.values(ctx.snap.users)
    .filter((u) => !u.bot && !u.inactive && sees(pipeline, actorFromSnapshot({ ...ctx.snap, me: u.id })))
    .sort((x, y) => x.name.localeCompare(y.name)), [ctx.snap, pipeline]);
  const team = stage ? people.filter((u) => ctx.onTeam(u.id, stage.team)) : [];
  const others = people.filter((u) => !team.includes(u));
  const ownerOptions = [
    ...(team.length && stage ? [{ type: 'section' as const, title: `${stage.name} team`, options: team.map((u) => ({ value: u.id, label: u.name })) }] : []),
    ...(others.length ? [{ type: 'section' as const, title: 'Others who can see this pipeline', options: others.map((u) => ({ value: u.id, label: u.name })) }] : []),
    { value: NOBODY, label: 'Nobody yet' },
  ];
  const setOwner = (v: string) => {
    const want = v === NOBODY ? null : v;
    if (want === (item.assignee ?? null)) return;
    sendMisc('details', { op: 'itemUpdate', patch: { assignee: want } });
  };
  const setDue = (v: string | undefined) => {
    const want = v ?? null;
    if (want === (item.due ?? null)) return;
    sendMisc('details', { op: 'itemUpdate', patch: { due: want } });
  };
  const [notes, setNotes] = useState(item.notes);
  const [notesDirty, setNotesDirty] = useState(false);
  useEffect(() => { if (!notesDirty) setNotes(item.notes); }, [item.notes, notesDirty]);
  // The draft stays until the server confirms it, so a refusal or no answer never loses what was typed.
  const saveNotes = () => {
    if (notes !== item.notes) notesReq.send({ op: 'itemUpdate', id: item.id, patch: { notes } });
    else setNotesDirty(false);
  };
  useEffect(() => { if (notesReq.status === 'ok') setNotesDirty(false); }, [notesReq.status]);

  // --- Files ---
  const [picked, setPicked] = useState<File | null>(null);
  const [fileNotice, setFileNotice] = useState<string | null>(null);
  const upload = async (f: File | null) => {
    setPicked(f);
    setFileNotice(null);
    if (!f) return;
    if (f.size > LIMITS.fileBytes) {
      setPicked(null);
      return setFileNotice(`Files can be up to ${LIMITS.fileBytes / 1024 / 1024} MB.`);
    }
    try {
      sendMisc('file', { op: 'file', file: { name: f.name, type: f.type, size: f.size, dataUrl: await readFile(f) } });
    } catch (e) {
      console.error('reading a pipeline file failed', e);
      setFileNotice("That file couldn't be read.");
    }
    setPicked(null);
  };

  // --- Links and comments ---
  const [link, setLink] = useState('');
  const addLink = () => {
    const url = link.trim();
    if (!url) return;
    sendMisc('link', { op: 'link', url, title: '' });
  };
  const [comment, setComment] = useState('');
  const sendComment = () => {
    const text = comment.trim();
    if (!text) return;
    sendMisc('comment', { op: 'comment', text });
  };

  // --- History: newest first, with "In Build · since Tue 9 Dec" each time a stage was entered ---
  const history = useMemo(() => {
    const groups: { stageId: string | null; since: number; entries: TimelineEntry[] }[] = [];
    for (const e of item.timeline) {
      const enters = e.kind === 'created' || e.kind === 'accepted' || e.kind === 'moved';
      if (enters || !groups.length) groups.push({ stageId: enters ? e.stageId : null, since: e.at, entries: [] });
      groups[groups.length - 1].entries.push(e);
    }
    return groups.reverse();
  }, [item.timeline]);

  // --- Act for the team (managers not on the current stage's team) ---
  const actFor = actions.filter((x): x is Extract<typeof x, { kind: 'action' }> => x.kind === 'action' && x.id !== 'open' && x.id !== 'move' && !shownInCard.has(x.id));
  const showActFor = a.manages && !onCur && !!stage && !pipeline.archived;

  const ownerName = stage ? stage.name : 'this stage';
  const notesSaved = notesReq.status === 'ok' && !notesDirty;

  return (
    <VStack gap={5}>
      {renaming && (
        <VStack gap={1}>
          <TextInput
            label="Title"
            value={title}
            hasAutoFocus
            onChange={setTitle}
            onEnter={saveTitle}
            isLoading={misc.isBusy && field === 'rename'}
            description="Press Enter to save, Escape to cancel."
            status={errorFor('rename') ? { type: 'error', message: errorFor('rename')! } : undefined}
          />
        </VStack>
      )}

      {/* 1. Status card: one panel at a time replaces its contents. */}
      <Card ref={statusRef} padding={4} elevation="low" className="pl-status" data-tone={STATUS_TONE[state.kind]}>
        {confirm && <StackItem as="span" key={confirm.seq} className="pl-commit" aria-hidden />}
        {panel ? (
          <ActionPanel key={`${item.id}:${panel}`} ctx={ctx} pipeline={pipeline} item={item} kind={panel} moveTo={moveTo}
            onCancel={() => onPanelChange(null)} onDone={(line) => { confirmDone(line); onPanelChange(null); }} />
        ) : (
          <VStack gap={3} className="pl-card-face">
            {banner}
            <HStack gap={2} vAlign="start">
              <StackItem size="fill">
                <VStack gap={1}>
                  <Heading level={4} color={step.mine ? 'accent' : 'primary'}>{headline}</Heading>
                  <VStack className="pl-swap" data-showing={showing ? 'confirm' : 'state'} gap={0}>
                    <HStack className="pl-swap__a" gap={1} wrap="wrap" aria-hidden={showing || undefined}>
                      <StateTokens ctx={ctx} pipeline={pipeline} item={item} />
                    </HStack>
                    <HStack className="pl-swap__b" gap={1} vAlign="center" aria-hidden>
                      <AxIcon icon="check" size="sm" />
                      <Text weight="semibold">{confirm?.text ?? ''}</Text>
                    </HStack>
                  </VStack>
                </VStack>
              </StackItem>
              {more.length > 0 && <MoreMenu label="More actions" size="sm" alignment="end" presentation="adaptive" items={more} />}
            </HStack>
            {primary}
            {helpers.map((h, i) => <Text key={i} type="supporting">{h}</Text>)}
            {field === 'unblock' && misc.error && <Banner status="error" title={misc.error} />}
          </VStack>
        )}
      </Card>

      {/* 2. Where it is */}
      <VStack gap={2} className={`pl-where ${hueClass(item.state === 'done' ? 'done' : at0)}`}>
        <Heading level={3}>Where it is</Heading>
        <Stepper activeStep={item.state === 'done' ? pipeline.stages.length : Math.max(0, at0)} orientation={ctx.isNarrow ? 'vertical' : 'horizontal'} label="Where it is"
          indicatorPosition="on-track" density="compact">
          {pipeline.stages.map((s, i) => (
            <Step key={s.id} step={i} label={s.name} description={ctx.teamLabel(s.team).toLowerCase() === s.name.trim().toLowerCase() ? undefined : ctx.teamLabel(s.team)}
              status={active && i === at0 && item.blocked ? 'error' : undefined} />
          ))}
        </Stepper>
      </VStack>

      {/* 3. Checklist */}
      {active && stage && (
        <VStack gap={2} className={`pl-checks ${hueClass(at0)}`}>
          <HStack gap={1} vAlign="center">
            <Heading level={3}>{`${stage.name} checklist · ${checksDone} of ${checks.length} done`}</Heading>
            <InfoTip content="This checklist was copied when the item arrived. Editing the pipeline doesn't change it." />
          </HStack>
          <CheckMeter done={checksDone} total={checks.length} />
          {checks.length === 0 && <Text type="supporting">{`No checklist: ${stage.name} can hand it off as soon as they accept it.`}</Text>}
          {checks.length > 0 && (
            <CheckboxList label={`${stage.name} checklist`} isLabelHidden isDisabled={!working}>
              {checks.map((c, i) => (
                <CheckboxListItem key={i} label={c.text} isChecked={c.done} onCheck={(done) => ctx.send({ t: 'pipeline', op: 'check', id: item.id, index: i, done })} />
              ))}
            </CheckboxList>
          )}
          {working && !adding && checks.length < LIMITS.checks && (
            <HStack><Button size="sm" variant="ghost" label="Add a check" icon={<Icon n="plus" />} onClick={() => setAdding(true)} /></HStack>
          )}
          {working && adding && (
            <TextInput label="Add a check" isLabelHidden hasAutoFocus placeholder="Write the check, then press Enter" value={newCheck}
              onChange={setNewCheck} onEnter={addCheck} onKeyDown={escapeCancels(() => { setAdding(false); setNewCheck(''); })}
              isLoading={misc.isBusy && field === 'addCheck'}
              status={errorFor('addCheck') ? { type: 'error', message: errorFor('addCheck')! } : undefined} />
          )}
        </VStack>
      )}

      {/* 4. Details */}
      <VStack gap={2}>
        <Heading level={3}>Details</Heading>
        <MetadataList label={{ position: 'top' }}>
          <MetadataListItem label="Who's on it">
            <HStack gap={2} wrap="wrap" vAlign="center">
              <Selector label="Who's on it" isLabelHidden options={ownerOptions} value={item.assignee ?? NOBODY} isDisabled={!working} presentation="adaptive" hasSearch={people.length > 8} onChange={(v: string) => setOwner(v)} />
              {working && onCur && item.assignee !== ctx.me && <Button size="sm" label="Take it" onClick={() => setOwner(ctx.me)} />}
            </HStack>
          </MetadataListItem>
          <MetadataListItem label="Due">
            <VStack gap={1}>
              <DateInput label="Due" isLabelHidden value={item.due as ComponentProps<typeof DateInput>['value']} isDisabled={!working} onChange={(v) => setDue(v)} />
              {item.due && active && <Text type="supporting" size="sm">{dueText(item.due, ctx.today).replace(/^\((.)(.*)\)$/, (_, a: string, b: string) => a.toUpperCase() + b)}</Text>}
            </VStack>
          </MetadataListItem>
          <MetadataListItem label="Notes">
            <VStack gap={1}>
              <TextArea label="Notes" isLabelHidden value={notes} rows={4} isDisabled={!working}
                onChange={(v) => { setNotes(v); setNotesDirty(true); if (notesReq.status === 'ok') notesReq.reset(); }} onBlur={saveNotes} />
              {/* One reserved line, so "Saving…", "Saved" and a refusal never move the field under the pointer. */}
              <VStack className="pl-saved" gap={0}>
                {notesReq.isBusy && <Text type="supporting" size="sm" data-shown="">Saving…</Text>}
                <Text type="supporting" size="sm" data-shown={dataFlag(notesSaved)} aria-hidden={notesSaved ? undefined : true}>Saved</Text>
                {notesReq.error && <Text type="supporting" size="sm" data-shown="">{notesReq.error}</Text>}
              </VStack>
            </VStack>
          </MetadataListItem>
        </MetadataList>
        {errorFor('details') && <Banner status="error" title={errorFor('details')!} />}
      </VStack>

      {/* 5. Needs first */}
      <NeedsFirst ctx={ctx} pipeline={pipeline} item={item} canEdit={working} onOpenItem={onOpenItem} animatedLayout={layout} />

      {/* 6. Files */}
      <Collapsible animatedLayout={layout} trigger={<Text type="large" weight="semibold">{`Files (${item.files.length})`}</Text>}>
        <VStack gap={2}>
          {item.files.length > 0 && (
            <List hasDividers density="compact">
              {item.files.map((f) => {
                const latest = f.versions.at(-1)!;
                const href = latest.url ?? latest.dataUrl;
                const parts = [f.versions.length > 1 ? `Version ${f.versions.length}` : '', `${Math.max(1, Math.round(latest.size / 1024))} KB`, stageOf(pipeline, f.stageId)?.name ?? '', ctx.nameOf(latest.by)].filter(Boolean);
                return <ListItem key={f.id} label={f.name} description={parts.join(' · ')} endContent={href ? <Link href={href} isExternalLink>Open</Link> : undefined} />;
              })}
            </List>
          )}
          {item.files.length === 0 && !working && <Text type="supporting">No files yet.</Text>}
          {working && (a.uploads
            ? <FileInput label="Add a file" description={`Up to ${LIMITS.fileBytes / 1024 / 1024} MB. A file with the same name becomes its next version.`} value={picked} maxSize={LIMITS.fileBytes} onChange={(f) => void upload(Array.isArray(f) ? f[0] ?? null : f)} />
            : <Text type="supporting">Your role in this workspace can't upload files.</Text>)}
          {misc.isBusy && field === 'file' && <Text type="supporting" size="sm">Uploading…</Text>}
          {(fileNotice || errorFor('file')) && <Banner status="error" title={fileNotice ?? errorFor('file')!} />}
        </VStack>
      </Collapsible>

      {/* 7. Links */}
      <Collapsible animatedLayout={layout} trigger={<Text type="large" weight="semibold">{`Links (${item.links.length})`}</Text>}>
        <VStack gap={2}>
          {item.links.map((l) => <Link key={l.id} href={l.url} isExternalLink>{l.title}</Link>)}
          {item.links.length === 0 && !working && <Text type="supporting">No links yet.</Text>}
          {working && (
            <TextInput label="Add a link" isLabelHidden type="url" placeholder="https://… then Enter" value={link} onChange={setLink} onEnter={addLink}
              isLoading={misc.isBusy && field === 'link'} status={errorFor('link') ? { type: 'error', message: errorFor('link')! } : undefined} />
          )}
        </VStack>
      </Collapsible>

      {/* 8. Comments */}
      <Collapsible animatedLayout={layout} trigger={<Text type="large" weight="semibold">{`Comments (${item.comments.length})`}</Text>} defaultIsOpen={item.comments.length > 0}>
        <VStack gap={3}>
          {item.comments.map((c) => (
            <VStack key={c.id} gap={0.5}>
              <HStack gap={2} vAlign="center" wrap="wrap">
                <Text weight="semibold">{ctx.nameOf(c.userId)}</Text>
                <Timestamp value={new Date(c.ts).toISOString()} format="auto" size="sm" />
              </HStack>
              <Text>{c.text}</Text>
            </VStack>
          ))}
          <HStack gap={2} vAlign="end">
            <StackItem size="fill">
              <TextInput label="Write a comment" isLabelHidden placeholder="Write a comment" value={comment} onChange={setComment} onEnter={sendComment} width="100%"
                status={errorFor('comment') ? { type: 'error', message: errorFor('comment')! } : undefined} />
            </StackItem>
            <Button label="Send" isLoading={misc.isBusy && field === 'comment'} isDisabled={!comment.trim()} onClick={sendComment} />
          </HStack>
        </VStack>
      </Collapsible>

      {/* 9. History */}
      <Collapsible animatedLayout={layout} trigger={<Text type="large" weight="semibold">History</Text>} defaultIsOpen={false}>
        <VStack gap={3}>
          {history.map((g, gi) => (
            <VStack key={`${g.since}:${gi}`} gap={1}>
              {g.stageId && <Heading level={4}>In {stageOf(pipeline, g.stageId)?.name ?? 'a removed stage'} · since {whenText(g.since, ctx.now)}</Heading>}
              <List density="compact">
                {[...g.entries].reverse().map((e, i) => (
                  <ListItem key={`${e.at}:${i}`} label={timelineText(e, ctx.nameOf, pipeline)} description={at(e.at, 'auto')} />
                ))}
              </List>
            </VStack>
          ))}
        </VStack>
      </Collapsible>

      {/* 10. A manager who isn't on the current stage's team acts for them from here. */}
      {showActFor && (
        <Collapsible animatedLayout={layout} trigger={<Text type="large" weight="semibold">{`Act for ${ownerName} (manager)`}</Text>} defaultIsOpen={false}>
          <VStack gap={3}>
            <Text>{`You're not on ${ownerName}. You manage pipelines, so you can act for them.`}</Text>
            {actFor.map((x) => (
              <VStack key={x.id} gap={1}>
                <HStack><Button label={x.label} isDisabled={!!x.disabledReason} isLoading={x.id === 'unblock' && misc.isBusy && field === 'unblock'} onClick={() => openPanel(x.id)} /></HStack>
                {x.disabledReason && <Text type="supporting" size="sm">{x.disabledReason}</Text>}
              </VStack>
            ))}
            <HStack gap={2} vAlign="center" wrap="wrap">
              <Button label="Move to another stage…" onClick={() => onPanelChange('move')} />
              <Token size="sm" label="Manager" />
            </HStack>
          </VStack>
        </Collapsible>
      )}
    </VStack>
  );
}
