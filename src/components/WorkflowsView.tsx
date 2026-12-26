// Workflows: what Relay Bot says on its own. Each one reads as a sentence; Edit turns that one into a form, and
// nothing changes for anyone until it is saved. The server keeps the whole list, checks who may change each one
// (server/access.ts mergeWorkflows) and sends the result back. Wording and rules: src/workflowText.ts.
import { useEffect, useRef, useState } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Card } from '@astryxdesign/core/Card';
import { DropdownMenu } from '@astryxdesign/core/DropdownMenu';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { Selector } from '@astryxdesign/core/Selector';
import { Switch } from '@astryxdesign/core/Switch';
import { TextArea } from '@astryxdesign/core/TextArea';
import { TextInput } from '@astryxdesign/core/TextInput';
import { TimeInput } from '@astryxdesign/core/TimeInput';
import { Token } from '@astryxdesign/core/Token';
import { useRelayCtx } from '../ctx.ts';
import { confirmDialog } from '../dialogs.ts';
import { RichText } from '../format.tsx';
import { canPost, isAdmin, WORKFLOW_TEMPLATES } from '../premium.ts';
import type { Workflow } from '../types.ts';
import { replyPreview, triggerSentence, WORKFLOW_MAX, workflowProblems, type WorkflowField } from '../workflowText.ts';
import { Icon } from './Icon.tsx';
import { PageFrame } from './ui/PageHeader.tsx';

type Trigger = Workflow['trigger'];

export function WorkflowsView() {
  const { snap, send, online } = useRelayCtx();
  // The ones being edited, by id; one that isn't in the stored list is new. `saving` waits for the server's answer.
  const [drafts, setDrafts] = useState<ReadonlyMap<string, Workflow>>(new Map());
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set());
  const me = snap.users[snap.me];
  const guest = me?.role === 'guest';
  const mayEdit = (w: Workflow) => isAdmin(me) || (!!w.createdBy && w.createdBy === snap.me);
  const setDraft = (id: string, w: Workflow | null) => setDrafts((m) => { const n = new Map(m); if (w) n.set(id, w); else n.delete(id); return n; });

  // The server answered with the list as it now is: what was saved goes back to reading. One it didn't take (the
  // rights changed, the connection dropped on the way) stays open with its text, to try again.
  const sent = useRef(saving);
  sent.current = saving;
  useEffect(() => {
    if (!sent.current.size) return;
    const kept = (d: Workflow) => snap.workflows.some((w) => w.id === d.id && w.name === d.name.trim() && w.reply === d.reply);
    setDrafts((m) => new Map([...m].filter(([id, d]) => !(sent.current.has(id) && kept(d)))));
    setSaving(new Set());
  }, [snap.workflows]);

  // The whole list goes back with one change in it, so nobody else's workflow is touched.
  const publish = (list: Workflow[]) => send({ t: 'workflows', list });
  const save = (w: Workflow) => {
    // Stamp the time zone of this browser, so "9:30" means 9:30 where the person who set it is.
    const next: Workflow = { ...w, name: w.name.trim(), branch: w.trigger.type === 'keyword' ? w.branch : undefined, trigger: w.trigger.type === 'schedule' ? { ...w.trigger, tzOffset: new Date().getTimezoneOffset() } : w.trigger };
    publish(snap.workflows.some((x) => x.id === w.id) ? snap.workflows.map((x) => (x.id === w.id ? next : x)) : [...snap.workflows, next]);
    setSaving((s) => new Set(s).add(w.id));
  };
  const remove = async (w: Workflow) => {
    if (await confirmDialog({ title: `Delete “${w.name}”?`, message: 'Relay Bot stops doing this for everyone. This cannot be undone.', confirmLabel: 'Delete', danger: true })) publish(snap.workflows.filter((x) => x.id !== w.id));
  };

  const channels = Object.values(snap.channels).filter((c) => c.kind !== 'dm' && canPost(c, me)).sort((a, b) => a.name.localeCompare(b.name));
  const home = channels.find((c) => c.id === 'general')?.id ?? channels[0]?.id ?? '';
  const start = (from?: Omit<Workflow, 'id'>) => {
    const id = crypto.randomUUID();
    const w: Workflow = { id, name: '', enabled: true, trigger: { type: 'keyword', keyword: '', channelId: 'any' }, reply: '', ...from };
    setDraft(id, w.trigger.channelId === 'any' || channels.some((c) => c.id === w.trigger.channelId) ? w : { ...w, trigger: { ...w.trigger, channelId: home } as Trigger });
  };
  const fresh = [...drafts.values()].filter((d) => !snap.workflows.some((w) => w.id === d.id));
  const full = snap.workflows.length + fresh.length >= WORKFLOW_MAX.list;
  const newMenu = !guest && (
    <DropdownMenu
      button={{ label: 'New workflow', variant: 'primary', icon: <Icon n="plus" size={15} />, isDisabled: full, tooltip: full ? `A workspace can have ${WORKFLOW_MAX.list} workflows.` : undefined }}
      alignment="end" menuWidth={280}
      items={[
        { label: 'Start from scratch', onClick: () => start() },
        { type: 'divider' as const },
        ...WORKFLOW_TEMPLATES.map((t) => ({ label: t.name, onClick: () => start(t) })),
      ]}
    />
  );
  const editor = (w: Workflow, isNew: boolean) => (
    <Editor key={w.id} w={w} isNew={isNew} saving={saving.has(w.id)} channels={channels} home={home} online={online}
      onChange={(next) => setDraft(w.id, next)} onCancel={() => setDraft(w.id, null)} onSave={() => save(w)} />
  );

  return (
    <PageFrame title="Workflows" description="What Relay Bot says on its own: when a word is used, when someone joins, or at a set time." actions={newMenu || undefined}>
      <VStack gap={3}>
        {fresh.map((w) => editor(w, true))}
        {snap.workflows.map((w) => {
          const draft = drafts.get(w.id);
          return draft ? editor(draft, false) : (
            <Reading key={w.id} w={w} mayEdit={mayEdit(w) && !guest} online={online}
              onEdit={() => setDraft(w.id, w)} onDelete={() => void remove(w)}
              onToggle={(enabled) => publish(snap.workflows.map((x) => (x.id === w.id ? { ...x, enabled } : x)))} />
          );
        })}
        {snap.workflows.length === 0 && fresh.length === 0 && (
          <EmptyState headingLevel={2} icon={<Icon n="zap" size={24} />} title="No workflows yet" description="Let Relay Bot greet new people, answer a question that keeps coming up, or start the daily standup." actions={guest ? undefined : <Button label="Start from scratch" onClick={() => start()} />} />
        )}
      </VStack>
    </PageFrame>
  );
}

function Reading({ w, mayEdit, online, onEdit, onDelete, onToggle }: { w: Workflow; mayEdit: boolean; online: boolean; onEdit: () => void; onDelete: () => void; onToggle: (on: boolean) => void }) {
  const { snap } = useRelayCtx();
  const says = (text: string) => <blockquote className="wf-says"><RichText text={replyPreview(text, w.trigger.type)} users={snap.users} groups={snap.groups} /></blockquote>;
  const owner = w.createdBy ? snap.users[w.createdBy]?.name ?? 'someone who left' : '';
  return (
    <Card padding={4} className={w.enabled ? undefined : 'wf-off'}>
      <VStack gap={2}>
        <HStack gap={3} hAlign="between" vAlign="center">
          <HStack gap={2} vAlign="center" className="page-names">
            <Heading level={2} className="page-section" maxLines={1}>{w.name}</Heading>
            {!w.enabled && <Token size="sm" color="gray" label="Off" />}
          </HStack>
          {mayEdit ? (
            <HStack gap={1} vAlign="center">
              <Switch size="sm" label={`${w.name} is on`} isLabelHidden value={w.enabled} isDisabled={!online} onChange={onToggle} />
              <Button size="sm" variant="ghost" label="Edit" aria-label={`Edit ${w.name}`} onClick={onEdit} />
              <IconButton size="sm" variant="ghost" label={`Delete ${w.name}`} tooltip="Delete" isDisabled={!online} icon={<Icon n="trash" size={15} />} onClick={onDelete} />
            </HStack>
          ) : <Text type="supporting" className="page-kind">{owner ? `Made by ${owner}` : 'Looked after by admins'}</Text>}
        </HStack>
        <Text as="p">{triggerSentence(w, (id) => snap.channels[id]?.name).map((p, i) => (p.strong ? <Text key={i} weight="semibold">{p.text}</Text> : p.text))}</Text>
        {says(w.reply)}
        {w.trigger.type === 'keyword' && w.branch && (
          <>
            <Text as="p">If the message also has <Text weight="semibold">“{w.branch.contains}”</Text>, it says this instead:</Text>
            {says(w.branch.reply)}
          </>
        )}
      </VStack>
    </Card>
  );
}

const TRIGGERS = [
  { value: 'keyword', label: 'A message has a word' },
  { value: 'join', label: 'Someone joins a channel' },
  { value: 'schedule', label: 'It is a set time' },
];
const PLACEHOLDERS: Record<Trigger['type'], string> = {
  keyword: '{user} becomes the person who wrote it, {channel} the channel.',
  join: '{user} becomes the person who joined, {channel} the channel.',
  schedule: '{channel} becomes the channel.',
};

function Editor({ w, isNew, saving, channels, home, online, onChange, onCancel, onSave }: {
  w: Workflow; isNew: boolean; saving: boolean; channels: { id: string; name: string }[]; home: string; online: boolean;
  onChange: (w: Workflow) => void; onCancel: () => void; onSave: () => void;
}) {
  const { snap } = useRelayCtx();
  const [first] = useState(w);
  const [tried, setTried] = useState(false);
  // The form is taller than the sentence it replaces, so its Save button may open below the edge.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.scrollIntoView({ block: 'nearest' }); }, []);
  const problems = workflowProblems(w);
  // Problems show once saving was tried, so an empty form doesn't open covered in errors.
  const status = (f: WorkflowField) => (tried && problems[f] ? { type: 'error' as const, message: problems[f] } : undefined);
  const t = w.trigger;
  const set = (patch: Partial<Trigger>) => onChange({ ...w, trigger: { ...t, ...patch } as Trigger });
  const pickTrigger = (type: string) => {
    const channelId = t.channelId === 'any' ? home : t.channelId;
    onChange({ ...w, trigger: type === 'join' ? { type, channelId } : type === 'schedule' ? { type, channelId, time: '09:30', weekdaysOnly: true } : { type: 'keyword', keyword: '', channelId: 'any' } });
  };
  // The channel it already uses stays in the list, even when this person can't pick it afresh.
  const kept = t.channelId !== 'any' && !channels.some((c) => c.id === t.channelId) ? [{ value: t.channelId, label: snap.channels[t.channelId] ? `#${snap.channels[t.channelId].name}` : 'A channel that is gone' }] : [];
  const where = [...(t.type === 'keyword' ? [{ value: 'any', label: 'Any channel' }] : []), ...channels.map((c) => ({ value: c.id, label: `#${c.name}` })), ...(t.channelId ? kept : [])];
  const dirty = isNew || JSON.stringify(first) !== JSON.stringify(w);
  const save = () => { if (Object.keys(problems).length) setTried(true); else onSave(); };
  const cancel = async () => {
    if (JSON.stringify(first) === JSON.stringify(w) || await confirmDialog({ title: 'Discard your changes?', message: isNew ? 'This workflow has not been saved.' : 'The workflow stays as it was.', confirmLabel: 'Discard', danger: true })) onCancel();
  };
  return (
    <Card ref={box} padding={4} className="wf-editing">
      <VStack gap={4} role="group" aria-label={isNew ? 'New workflow' : `Editing ${first.name}`}>
        <HStack gap={2} hAlign="between" vAlign="center">
          <Heading level={2} className="page-section">{isNew ? 'New workflow' : 'Edit workflow'}</Heading>
          {dirty && <Token size="sm" color="yellow" label={isNew ? 'Not saved yet' : 'Unsaved changes'} />}
        </HStack>
        <TextInput label="Name" value={w.name} hasAutoFocus status={status('name')} onChange={(name) => onChange({ ...w, name })} />
        <HStack gap={3} wrap="wrap" vAlign="start" className="wf-when">
          <Selector label="When" options={TRIGGERS} value={t.type} onChange={pickTrigger} />
          {t.type === 'keyword' && <TextInput label="Word or phrase" placeholder="!help" value={t.keyword} status={status('keyword')} onChange={(keyword) => set({ keyword })} />}
          {t.type === 'schedule' && <TimeInput label="Time" value={(t.time.length === 4 ? `0${t.time}` : t.time || undefined) as never} status={status('time')} onChange={(time) => set({ time: time?.slice(0, 5) ?? '' })} />}
          {t.type === 'schedule' && <Selector label="Days" options={[{ value: 'week', label: 'Weekdays' }, { value: 'all', label: 'Every day' }]} value={t.weekdaysOnly ? 'week' : 'all'} onChange={(v) => set({ weekdaysOnly: v === 'week' })} />}
          <Selector label="Channel" hasSearch={where.length > 8} options={where} value={t.channelId} status={status('channel')} onChange={(channelId) => set({ channelId })} />
        </HStack>
        <TextArea label="Relay Bot says" description={PLACEHOLDERS[t.type]} rows={3} value={w.reply} htmlMaxLength={WORKFLOW_MAX.reply} status={status('reply')} onChange={(reply) => onChange({ ...w, reply })} />
        {t.type === 'keyword' && (w.branch ? (
          <VStack gap={3} className="wf-branch" role="group" aria-label="A different answer">
            <HStack gap={2} hAlign="between" vAlign="end" wrap="wrap">
              <TextInput label="If the message also has" placeholder="urgent" value={w.branch.contains} status={status('contains')} onChange={(contains) => onChange({ ...w, branch: { ...w.branch!, contains } })} />
              <Button size="sm" variant="ghost" label="Remove this answer" onClick={() => onChange({ ...w, branch: undefined })} />
            </HStack>
            <TextArea label="Relay Bot says this instead" rows={2} value={w.branch.reply} htmlMaxLength={WORKFLOW_MAX.reply} status={status('branchReply')} onChange={(reply) => onChange({ ...w, branch: { ...w.branch!, reply } })} />
          </VStack>
        ) : <HStack><Button size="sm" variant="ghost" label="Add a different answer for some messages" icon={<Icon n="plus" size={14} />} onClick={() => onChange({ ...w, branch: { contains: '', reply: '' } })} /></HStack>)}
        <HStack gap={2} hAlign="end" vAlign="center">
          {!online && <Text type="supporting" role="status">You are offline. Your changes are kept here.</Text>}
          <Button variant="ghost" label="Cancel" isDisabled={saving} onClick={() => void cancel()} />
          <Button variant="primary" label="Save workflow" isLoading={saving} isDisabled={!online || !dirty} onClick={save} />
        </HStack>
      </VStack>
    </Card>
  );
}
