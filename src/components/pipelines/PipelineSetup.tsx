// Set-up for a pipeline (docs/specs/2026-12-pipelines-redesign.md, sections 3.8 and 4). One Dialog, full screen
// at 768 px and below, with the header and the buttons fixed while the middle scrolls.
// - New: a Stepper (Basics · Stages · Check) with Back / Next. Create is only on Check.
// - Edit: a TabList with the same three sections, and "Archive pipeline…" / "Cancel" / "Save changes".
// A stage never falls back to a team silently: an unmatched stage reads "Pick a team" and blocks saving.
// Saving waits for the server (usePipelineRequest): the dialog stays open while busy, and a refusal keeps every
// edit and shows the message on the Stages section.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Icon as AxIcon } from '@astryxdesign/core/Icon';
import { Token } from '@astryxdesign/core/Token';
import { Selector } from '@astryxdesign/core/Selector';
import { TextInput } from '@astryxdesign/core/TextInput';
import { TextArea } from '@astryxdesign/core/TextArea';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { Card } from '@astryxdesign/core/Card';
import { Banner } from '@astryxdesign/core/Banner';
import { Link } from '@astryxdesign/core/Link';
import { List, ListItem } from '@astryxdesign/core/List';
import { Stepper, Step } from '@astryxdesign/core/Stepper';
import { Tab, TabList } from '@astryxdesign/core/TabList';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { AlertDialog } from '@astryxdesign/core/AlertDialog';
import { Layout, LayoutContent, LayoutFooter } from '@astryxdesign/core/Layout';
import { useMediaQuery } from '@astryxdesign/core/hooks';
import { LIMITS, type Stage, type TeamRef } from '../../pipelines.ts';
import { teamFromValue, teamOptions, teamValue } from '../../pipelineView.ts';
import { canSave, memberCount, peopleText, setupProblems, teamChoices, teamMembers, type DraftProblem } from '../../pipelineSetup.ts';
import { PIPELINE_TEMPLATES, templateStages } from '../../pipelineTemplates.ts';
import { createdPipelineId, NO_SAVE_ANSWER, usePipelineRequest } from './usePipelineRequest.ts';
import { hueClass, STORAGE_KEYS, teamNoun, type PipelineCtx, type PipelineSetupProps, type SetupDraftStored, type SetupSection } from './types.ts';
import { Icon } from '../Icon.tsx';
import { StageDisc, StageMini } from './StageMarks.tsx';

const SECTIONS: { value: SetupSection; label: string }[] = [
  { value: 'basics', label: 'Basics' },
  { value: 'stages', label: 'Stages' },
  { value: 'check', label: 'Check' },
];
const NAME_MAX = 80;
const DESCRIPTION_MAX = 500;
const STAGE_NAME_MAX = 60;
// Past this many stages, set-up says long pipelines are harder to follow.
const LONG_PIPELINE = 7;

// A stage while it is being set up. `team` is a picker value ("group:id" / "space:id") or '' when none is
// picked. `matched` is the team a template matched by name, for the "Matched by name" token.
interface DraftStage { id: string; name: string; team: string; checklist: string[]; matched?: string }

const newId = () => crypto.randomUUID().slice(0, 8);
const emptyStage = (): DraftStage => ({ id: newId(), name: '', team: '', checklist: [] });

// "Design", "Design and Build", "Design, Build and QA".
function andList(words: string[]): string {
  return words.length <= 1 ? (words[0] ?? '') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;
}
const countText = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

// sessionStorage can throw (private mode, storage off); a lost draft is better than a broken dialog.
function clearDraft() {
  try { sessionStorage.removeItem(STORAGE_KEYS.draft); } catch { /* nothing to clear */ }
}
function storeDraft(d: SetupDraftStored) {
  try { sessionStorage.setItem(STORAGE_KEYS.draft, JSON.stringify(d)); } catch { /* the draft is lost */ }
}

export function PipelineSetup({ ctx, mode, initial, section: startSection, stageId, draft, onClose, onCreated, onSaved }: PipelineSetupProps) {
  const { snap } = ctx;
  const isNew = mode === 'new' || !initial;
  // Template matching uses the plain team names: the picker's labels carry "· 6 people", and "people" is a
  // hint word of the Hiring template.
  const matchOptions = useMemo(() => teamOptions(snap).filter((o) => !ctx.isEveryone(teamFromValue(o.value)!)), [snap, ctx]);
  const fromTemplate = (id: string | null): DraftStage[] => {
    const t = PIPELINE_TEMPLATES.find((x) => x.id === id);
    if (!t) return [emptyStage(), emptyStage()];
    return templateStages(t, matchOptions).map((s) => ({ id: newId(), name: s.name, team: s.team, checklist: s.checklist, matched: s.matched ? s.team : undefined }));
  };

  // The draft is set once: later pushes replace `initial`, and a refusal must keep every edit.
  const [templateId, setTemplateId] = useState<string | null>(() => (isNew ? PIPELINE_TEMPLATES[0].id : null));
  const [name, setName] = useState(() => initial?.name ?? (isNew ? PIPELINE_TEMPLATES[0].name : ''));
  const [description, setDescription] = useState(() => initial?.description ?? '');
  const [channelId, setChannelId] = useState<string | null>(() => initial?.channelId ?? null);
  const [stages, setStages] = useState<DraftStage[]>(() => initial
    ? initial.stages.map((s) => ({ id: s.id, name: s.name, team: teamValue(s.team), checklist: [...s.checklist] }))
    : fromTemplate(PIPELINE_TEMPLATES[0].id));
  const [everyoneOk, setEveryoneOk] = useState(false);
  const [section, setSection] = useState<SetupSection>(startSection ?? 'basics');
  // "Continue your draft?" is answered (or there was no draft).
  const [draftAnswered, setDraftAnswered] = useState(!isNew || !draft);
  // "Continue with Everyone for now" was picked: the no-teams Banner steps aside.
  const [everyoneForNow, setEveryoneForNow] = useState(false);
  const [askArchive, setAskArchive] = useState(false);

  const save = usePipelineRequest({ timeoutMessage: NO_SAVE_ANSWER });
  const archive = usePipelineRequest();
  const busy = save.isBusy || archive.isBusy;

  // --- Teams ---
  const choices = useMemo(() => teamChoices(snap), [snap]);
  const choiceValues = useMemo(() => new Set(choices.flatMap((c) => ('type' in c ? c.options.map((o) => o.value) : [c.value]))), [choices]);
  const hasTeams = choices.some((c) => 'type' in c);
  const everyoneSpace = snap.teamspaces.find((t) => t.kind === 'default');
  const everyoneValue = everyoneSpace ? `space:${everyoneSpace.id}` : null;
  // The picker's options, plus a stage's current team when the picker doesn't list it (a removed group), so
  // the Selector still shows what is set.
  const optionsFor = (value: string) => {
    const ref = value ? teamFromValue(value) : null;
    return ref && !choiceValues.has(value) ? [...choices, { value, label: ctx.teamLabel(ref) }] : choices;
  };

  // --- Problems and readiness ---
  const problems = useMemo(() => setupProblems({ stages: stages.map((s) => ({ name: s.name, team: s.team })) }, snap), [stages, snap]);
  const problemsAt = (i: number | null) => problems.filter((p) => p.stage === i);
  const basicsReason = name.trim() ? null : 'Give the pipeline a name.';
  const stagesReason = (() => {
    if (stages.length < LIMITS.stagesMin) return `A pipeline needs at least ${LIMITS.stagesMin} stages.`;
    const unnamed = stages.findIndex((s) => !s.name.trim());
    if (unnamed >= 0) return `Give stage ${unnamed + 1} a name.`;
    const blocking = problems.find((p) => p.level === 'blocking');
    if (blocking) return blocking.text;
    if (!canSave(problems, everyoneOk)) return 'Tick “Use Everyone anyway” to go on.';
    return null;
  })();
  // --- Edit facts ---
  const items = initial ? ctx.state.items.filter((i) => i.pipelineId === initial.id && i.state === 'active') : [];
  // Items on a stage or arriving at it: the server refuses removing such a stage.
  const occupied = (stageIdOf: string) => items.filter((i) => i.stageId === stageIdOf || i.handoff?.to === stageIdOf).length;
  const initialStage = (id: string) => initial?.stages.find((s) => s.id === id);

  // The stages as the server takes them.
  const outStages = (): Stage[] => stages.map((s) => ({
    id: s.id,
    name: s.name.trim().slice(0, STAGE_NAME_MAX),
    team: teamFromValue(s.team)!,
    checklist: s.checklist.map((c) => c.trim()).filter(Boolean).slice(0, LIMITS.checks),
  }));
  const stagesChanged = () => !initial || JSON.stringify(outStages()) !== JSON.stringify(initial.stages.map((s) => ({ id: s.id, name: s.name, team: { kind: s.team.kind, id: s.team.id }, checklist: s.checklist })));

  // An edit that leaves the stages as they are sends no stages, so the stage checks don't hold it up (a pipeline
  // that was set up on Everyone before the tick existed, or a team this manager can't see).
  const saveReason = basicsReason ?? (isNew || stagesChanged() ? stagesReason : null);

  const submit = () => {
    if (saveReason || busy) return;
    const base = { name: name.trim().slice(0, NAME_MAX), description: description.slice(0, DESCRIPTION_MAX), channelId };
    if (isNew) save.send({ op: 'create', ...base, stages: outStages() });
    // Stages go only when they changed, so a rename isn't held up by the stage rules.
    else save.send({ op: 'update', id: initial!.id, ...base, ...(stagesChanged() ? { stages: outStages() } : {}) });
  };

  // Confirmed: hand over to the frame. Refused or no answer: show it on the Stages section.
  useEffect(() => {
    if (save.status === 'ok' && save.lastSent) {
      if (isNew) {
        clearDraft();
        const id = createdPipelineId(save.lastSent.ev, save.lastSent.before, ctx.state);
        if (id) onCreated(id); else onClose();
      } else if (onSaved) onSaved(initial!.id);
      else onClose();
    }
    if (save.error) setSection('stages');
    // Only a change of status matters here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [save.status]);
  useEffect(() => {
    if (archive.status === 'ok' && initial) {
      setAskArchive(false);
      if (onSaved) onSaved(initial.id); else onClose();
    }
    if (archive.error) setAskArchive(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [archive.status]);

  // Opened on a stage (How it works' "Edit stage", Needs attention's "Fix in set-up"): scroll to it once.
  // Reduced motion jumps instead of gliding. Read through a ref, so a change of the setting never re-scrolls.
  const stageRefs = useRef(new Map<string, HTMLElement>());
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)');
  const reducedRef = useRef(reduced);
  reducedRef.current = reduced;
  useEffect(() => {
    if (!stageId || (startSection ?? 'basics') !== 'stages') return;
    const frame = requestAnimationFrame(() => stageRefs.current.get(stageId)?.scrollIntoView({ block: 'start', behavior: reducedRef.current ? 'auto' : 'smooth' }));
    return () => cancelAnimationFrame(frame);
  }, [stageId, startSection]);

  // --- Editing the draft ---
  const patch = (i: number, p: Partial<DraftStage>) => setStages((all) => all.map((s, j) => (j === i ? { ...s, ...p } : s)));
  const moveStage = (i: number, by: -1 | 1) => setStages((all) => {
    const j = i + by;
    if (j < 0 || j >= all.length) return all;
    const next = [...all];
    [next[i], next[j]] = [next[j], next[i]];
    return next;
  });
  const pickTemplate = (id: string | null) => {
    const before = PIPELINE_TEMPLATES.find((t) => t.id === templateId);
    setTemplateId(id);
    setStages(fromTemplate(id));
    setEveryoneOk(false);
    // The name follows the template until someone types their own.
    if (!name.trim() || name === before?.name) setName(PIPELINE_TEMPLATES.find((t) => t.id === id)?.name ?? '');
  };
  const continueDraft = (d: SetupDraftStored) => {
    setTemplateId(d.templateId);
    setName(d.name);
    setDescription(d.description);
    setChannelId(d.channelId);
    setStages(d.stages.length ? d.stages.map((s) => ({ id: s.id || newId(), name: s.name, team: s.team, checklist: [...s.checklist] })) : [emptyStage(), emptyStage()]);
    setEveryoneOk(d.everyoneOk);
    clearDraft();
    setDraftAnswered(true);
  };
  // Leaving set-up for another part of Relay: a new pipeline's draft is kept in sessionStorage, so reopening New
  // pipeline offers "Continue your draft?". An edit keeps nothing, so it never comes back as a new draft.
  const keepDraft = () => {
    if (isNew) storeDraft({ templateId, name, description, channelId, stages: stages.map(({ id, name: n, team, checklist }) => ({ id, name: n, team, checklist })), everyoneOk });
  };
  const goCreateGroups = () => {
    keepDraft();
    onClose();
    ctx.openAdmin('groups');
  };
  // Opening a DM can ask a question in its own dialog and switches the view, so set-up closes first.
  const messageAdmin = (userId: string) => {
    keepDraft();
    onClose();
    ctx.openDM(userId);
  };
  const useEveryoneNow = () => {
    if (everyoneValue) setStages((all) => all.map((s) => (s.team ? s : { ...s, team: everyoneValue })));
    setEveryoneForNow(true);
    // Pressing the link is the answer the tick box further down would ask for again.
    setEveryoneOk(true);
  };

  // --- Sections ---
  const channels = Object.values(snap.channels).filter((c) => c.kind !== 'dm').sort((x, y) => x.name.localeCompare(y.name)).map((c) => ({ value: c.id, label: `#${c.name}` }));

  const basics = (
    <VStack gap={4}>
      {!draftAnswered && draft && (
        <Banner status="info" title="Continue your draft?" endContent={
          <HStack gap={2} wrap="wrap">
            <Button size="sm" variant="primary" label="Continue" onClick={() => continueDraft(draft)} />
            <Button size="sm" label="Start over" onClick={() => { clearDraft(); setDraftAnswered(true); }} />
          </HStack>
        } />
      )}
      {isNew && (
        <VStack gap={1}>
          <Text type="label">Start from</Text>
          <List hasDividers>
            {PIPELINE_TEMPLATES.map((t) => (
              <ListItem key={t.id} isSelected={templateId === t.id} onClick={() => pickTemplate(t.id)}
                startContent={<StageMini count={t.stages.length} />}
                label={t.name}
                description={
                  <VStack gap={0.5}>
                    <Text type="supporting">{t.stages.map((s) => s.name).join(' → ')}</Text>
                    <Text type="supporting">{t.why}</Text>
                  </VStack>
                }
                endContent={templateId === t.id ? <AxIcon icon="check" /> : undefined} />
            ))}
            <ListItem isSelected={templateId === null} onClick={() => pickTemplate(null)} label="Start from scratch: 2 empty stages"
              startContent={<StageMini count={2} lit={-1} />}
              endContent={templateId === null ? <AxIcon icon="check" /> : undefined} />
          </List>
        </VStack>
      )}
      <TextInput label="Name" placeholder="Car line" value={name} onChange={(v) => setName(v.slice(0, NAME_MAX))} width="100%" />
      <TextArea label="What is it for? (optional)" value={description} maxLength={DESCRIPTION_MAX} onChange={(v) => setDescription(v.slice(0, DESCRIPTION_MAX))} width="100%" />
      <Selector label="Post updates in a channel (optional)" hasClear hasSearch placeholder="None" options={channels} value={channelId}
        onChange={(v: string | null) => setChannelId(v ?? null)} width="100%"
        description="Relay Bot posts when items are handed off, accepted, sent back, blocked and finished." />
    </VStack>
  );

  const noTeamsBanner = !hasTeams && !everyoneForNow && (
    <Banner status="info" title="You don't have any teams yet. A team is a group of people, like 'Design'."
      description={ctx.canManageWorkspace ? undefined : `Only workspace admins can create groups: ${ctx.admins.length ? ctx.admins.map((p) => p.name).join(', ') : 'a workspace admin'}.`}
      endContent={
        <HStack gap={2} wrap="wrap" vAlign="center">
          {ctx.canManageWorkspace
            ? <Button size="sm" variant="primary" label="Create groups in Workspace settings" onClick={goCreateGroups} />
            : ctx.admins[0] && <Button size="sm" label={`Message ${ctx.admins[0].name}`} onClick={() => messageAdmin(ctx.admins[0].id)} />}
          {everyoneValue && <Link onClick={useEveryoneNow}>Continue with Everyone for now</Link>}
        </HStack>
      } />
  );

  const problemBanner = (p: DraftProblem) => (
    <Banner key={`${p.code}-${p.stage}`} status={p.level === 'blocking' ? 'error' : 'warning'} title={p.text}
      endContent={p.level === 'tick' ? <CheckboxInput label="Use Everyone anyway" value={everyoneOk} onChange={setEveryoneOk} /> : undefined} />
  );

  const stageCard = (s: DraftStage, i: number) => {
    const on = isNew ? 0 : occupied(s.id);
    const was = initialStage(s.id);
    const checklistChanged = !!was && JSON.stringify(was.checklist) !== JSON.stringify(s.checklist.map((c) => c.trim()).filter(Boolean));
    const label = s.name.trim() || `Stage ${i + 1}`;
    const removeReason = stages.length <= LIMITS.stagesMin
      ? `A pipeline needs at least ${LIMITS.stagesMin} stages.`
      : on ? `${on === 1 ? '1 item is' : `${on} items are`} on ${label}. Move them to another stage first.` : null;
    return (
      <VStack key={s.id} gap={2} className="pl-stagewrap" ref={(el: HTMLElement | null) => { if (el) stageRefs.current.set(s.id, el); else stageRefs.current.delete(s.id); }}>
        <Card className={`pl-stagecard ${hueClass(i)}`}>
          <VStack gap={3}>
            <HStack gap={2} hAlign="between" vAlign="center" wrap="wrap">
              <HStack gap={2} vAlign="center">
                <StageDisc index={i} />
                <Text type="label">{`Stage ${i + 1}`}</Text>
              </HStack>
              <HStack gap={1}>
                <IconButton size="sm" variant="ghost" label="Move up" tooltip="Move up" icon={<AxIcon icon="arrowUp" />} isDisabled={i === 0} onClick={() => moveStage(i, -1)} />
                <IconButton size="sm" variant="ghost" label="Move down" tooltip="Move down" icon={<AxIcon icon="arrowDown" />} isDisabled={i === stages.length - 1} onClick={() => moveStage(i, 1)} />
                <IconButton size="sm" variant="ghost" label="Remove stage" tooltip={removeReason ?? 'Remove stage'} icon={<Icon n="trash" />} isDisabled={!!removeReason}
                  onClick={() => setStages((all) => all.filter((x) => x.id !== s.id))} />
              </HStack>
            </HStack>
            {on > 0 && stages.length > LIMITS.stagesMin && <Text type="supporting">{removeReason}</Text>}
            <TextInput label="Stage name" value={s.name} onChange={(v) => patch(i, { name: v.slice(0, STAGE_NAME_MAX) })} width="100%" />
            <VStack gap={1}>
              <Selector label="Team" placeholder="Pick a team" options={optionsFor(s.team)} value={s.team || undefined} onChange={(v: string) => patch(i, { team: v })} width="100%" />
              {!!s.matched && s.team === s.matched && <HStack><Token size="sm" color="blue" label="Matched by name" /></HStack>}
            </VStack>
            <VStack gap={2}>
              <Text type="label">Checklist</Text>
              {s.checklist.map((c, j) => (
                <HStack key={j} gap={1} vAlign="center">
                  <TextInput label={`Check ${j + 1}`} isLabelHidden value={c} width="100%" placeholder="Specs written"
                    onChange={(v) => patch(i, { checklist: s.checklist.map((x, k) => (k === j ? v.slice(0, LIMITS.text) : x)) })} />
                  <IconButton size="sm" variant="ghost" label="Remove check" tooltip="Remove check" icon={<AxIcon icon="close" />}
                    onClick={() => patch(i, { checklist: s.checklist.filter((_, k) => k !== j) })} />
                </HStack>
              ))}
              <HStack>
                <Button size="sm" label="Add a check" icon={<Icon n="plus" />} isDisabled={s.checklist.length >= LIMITS.checks}
                  onClick={() => patch(i, { checklist: [...s.checklist, ''] })} />
              </HStack>
              <Text type="supporting">Leave it empty if the team can hand it off right away.</Text>
              {checklistChanged && <Text type="supporting">{`Items already on ${label} keep their current checklist. New arrivals get this one.`}</Text>}
            </VStack>
          </VStack>
        </Card>
        {problemsAt(i).map(problemBanner)}
      </VStack>
    );
  };

  const stagesSection = (
    <VStack gap={4}>
      {save.error && <Banner status="error" title={save.error} />}
      {noTeamsBanner}
      <Text>Work goes from top to bottom. Each stage belongs to one team, and only that team can work on it there.</Text>
      {stages.map(stageCard)}
      {problemsAt(null).map(problemBanner)}
      <VStack gap={1}>
        <HStack>
          <Button label="Add a stage" icon={<Icon n="plus" />} isDisabled={stages.length >= LIMITS.stagesMax} onClick={() => setStages((all) => [...all, emptyStage()])} />
        </HStack>
        {stages.length >= LIMITS.stagesMax
          ? <Text type="supporting">{`Up to ${LIMITS.stagesMax} stages`}</Text>
          : stages.length > LONG_PIPELINE && <Text type="supporting">Long pipelines are harder to follow.</Text>}
      </VStack>
    </VStack>
  );

  const checkSection = <CheckSummary ctx={ctx} name={name} stages={stages} channelId={channelId} activeItems={isNew ? null : items.length} />;

  // --- Frame ---
  const index = SECTIONS.findIndex((x) => x.value === section);
  // A step can be opened once every step before it is complete.
  const reachable = (i: number) => i === 0 || (i === 1 ? !basicsReason : !basicsReason && !stagesReason);
  const nav = isNew ? (
    <Stepper activeStep={index} label="Set-up steps" onStepClick={(i) => { if (reachable(i)) setSection(SECTIONS[i].value); }}
      horizontalOptions={{ minimumStepWidth: 112, collapsedVariant: 'withLabel' }}>
      {SECTIONS.map((x, i) => <Step key={x.value} step={i} label={x.label} isDisabled={!reachable(i)} />)}
    </Stepper>
  ) : (
    <TabList value={section} onChange={(v) => setSection(v as SetupSection)} layout={ctx.isNarrow ? 'fill' : 'hug'} hasDivider>
      {SECTIONS.map((x) => <Tab key={x.value} value={x.value} label={x.label} />)}
    </TabList>
  );

  const reasonText = (reason: string | null) => reason && <Text type="supporting">{reason}</Text>;
  const nextReason = section === 'basics' ? basicsReason : stagesReason;
  const footer = isNew ? (
    <HStack gap={2} hAlign="end" vAlign="center" wrap="wrap" width="100%">
      {section !== 'check' ? reasonText(nextReason) : reasonText(saveReason)}
      {section === 'basics'
        ? <Button variant="ghost" label="Cancel" onClick={onClose} />
        : <Button variant="ghost" label="Back" isDisabled={busy} onClick={() => setSection(SECTIONS[index - 1].value)} />}
      {section !== 'check'
        ? <Button variant="primary" label="Next" isDisabled={!!nextReason} onClick={() => setSection(SECTIONS[index + 1].value)} />
        : <Button variant="primary" label="Create pipeline" isLoading={save.isBusy} isDisabled={!!saveReason || archive.isBusy} onClick={submit} />}
    </HStack>
  ) : (
    <HStack gap={2} hAlign="between" vAlign="center" wrap="wrap" width="100%">
      <Button variant="ghost" label="Archive pipeline…" isDisabled={busy} onClick={() => { archive.reset(); setAskArchive(true); }} />
      <HStack gap={2} hAlign="end" vAlign="center" wrap="wrap" className="pl-foot-end">
        {reasonText(saveReason)}
        <Button variant="ghost" label="Cancel" onClick={onClose} />
        <Button variant="primary" label="Save changes" isLoading={save.isBusy} isDisabled={!!saveReason || archive.isBusy} onClick={submit} />
      </HStack>
    </HStack>
  );

  const title = isNew ? 'New pipeline' : `Edit ${initial!.name}`;
  const close = (open: boolean) => { if (!open) onClose(); };
  return (
    <>
      <Dialog isOpen onOpenChange={close} width={720} maxHeight="88dvh" variant={ctx.isNarrow ? 'fullscreen' : 'standard'} purpose="form" aria-label={title}>
        <Layout
          header={<DialogHeader title={title} onOpenChange={close} hasDivider />}
          content={
            <LayoutContent>
              <VStack gap={4} className="pl-sheet">
                {nav}
                {archive.error && <Banner status="error" title={archive.error} />}
                {section === 'basics' ? basics : section === 'stages' ? stagesSection : checkSection}
              </VStack>
            </LayoutContent>
          }
          footer={<LayoutFooter hasDivider>{footer}</LayoutFooter>}
        />
      </Dialog>
      {initial && (
        <AlertDialog isOpen={askArchive} onOpenChange={(open) => { if (!open && !archive.isBusy) setAskArchive(false); }}
          title={`Archive ${initial.name}?`}
          description="Nobody can add or move its items. You can restore it from Pipeline settings → Archived pipelines. It still counts toward the 50-pipeline limit."
          actionLabel="Archive" isActionLoading={archive.isBusy}
          onAction={() => { if (!busy) archive.send({ op: 'archive', id: initial.id, archived: true }); }} />
      )}
    </>
  );
}

// --- Check ---

// The step title, as How it works writes it: "Design · Design team (6 people)"; the default space reads
// "Everyone (42 people)". A stage with no team yet says so.
function stageTitle(ctx: PipelineCtx, name: string, team: TeamRef | null): string {
  if (!team) return `${name} · No team yet`;
  return `${name} · ${teamNoun(ctx, team)} (${peopleText(memberCount(team, ctx.snap))})`;
}

// The sentences under one stage, worded as How it works' walkthrough.
function stageSentences(ctx: PipelineCtx, stages: { name: string; team: TeamRef | null; checklist: string[] }[], index: number): string[] {
  const stage = stages[index];
  const team = stage.team ? ctx.teamLabel(stage.team) : 'Its team';
  const next = stages[index + 1];
  const checks = stage.checklist.map((c) => c.trim()).filter(Boolean);
  return [
    checks.length ? `Checklist: ${checks.join(', ')}` : `No checklist: ${team} can hand it off as soon as they accept it.`,
    next
      ? `Then ${team} hands it to ${next.name}. ${next.team ? ctx.teamLabel(next.team) : 'Its team'} accepts it, or sends it back with a reason.`
      : `${team} finishes it and it moves to Done.`,
  ];
}

function CheckSummary({ ctx, name, stages, channelId, activeItems }: { ctx: PipelineCtx; name: string; stages: DraftStage[]; channelId: string | null; activeItems: number | null }) {
  const list = stages.map((s, i) => ({ name: s.name.trim() || `Stage ${i + 1}`, team: s.team ? teamFromValue(s.team) : null, checklist: s.checklist }));
  const teams = list.map((s) => s.team).filter((t): t is TeamRef => !!t)
    .filter((t, i, all) => all.findIndex((x) => x.kind === t.kind && x.id === t.id) === i);
  const seers = new Set(teams.flatMap((t) => teamMembers(t, ctx.snap)));
  const first = list[0];
  const channel = channelId ? ctx.snap.channels[channelId] : undefined;
  const lines: ReactNode[] = [
    teams.length
      ? `Who will see it: ${peopleText(seers.size)} (${andList(teams.map((t) => ctx.teamLabel(t)))}) plus people who manage pipelines.`
      : 'Who will see it: people who manage pipelines, until the stages have teams.',
    first?.team
      ? `Who can start items: the ${peopleText(memberCount(first.team, ctx.snap))} in ${ctx.teamLabel(first.team)}.`
      : `Who can start items: nobody yet. Pick a team for ${first?.name ?? 'the first stage'}.`,
    channel ? `Updates: #${channel.name}` : 'No updates channel',
  ];
  if (activeItems !== null) lines.push(`This change affects ${countText(activeItems, 'active item', 'active items')}.`);
  return (
    <VStack gap={4}>
      <Heading level={3}>{`Here's how ${name.trim() || 'this pipeline'} will work`}</Heading>
      <Stepper activeStep={-1} orientation="vertical" label="How it will work">
        {list.map((s, i) => (
          <Step key={stages[i].id} step={i} indicator="number" label={stageTitle(ctx, s.name, s.team)}>
            <VStack gap={1}>
              {stageSentences(ctx, list, i).map((line) => <Text key={line} type="supporting">{line}</Text>)}
            </VStack>
          </Step>
        ))}
      </Stepper>
      <VStack gap={2}>
        {lines.map((line, i) => <Text key={i}>{line}</Text>)}
      </VStack>
    </VStack>
  );
}
