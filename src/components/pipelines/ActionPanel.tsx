// The item drawer's inline panels (docs/specs/2026-12-pipelines-redesign.md, section 3.4): Hand off, Finish,
// Accept, Send back, Take back, Mark blocked and Move. Each replaces the status card's contents, asks only what
// its move needs, and has "Cancel" (Take back: "Keep it sent") and one primary verb, disabled until the required
// text is there. It waits for the server with usePipelineRequest: a refusal keeps it open with the message in a
// Banner inside it; a success calls onDone with the line the card shows for 4 s.
//
// The stage names and the sender's note are captured when the panel opens, because a push can take the handoff
// away underneath it (someone else accepted it). That is the race case: a refusal that says the handoff is gone,
// while the item shows someone else's move, reads "Priya accepted this a moment ago." instead.
import { useEffect, useMemo, useState } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Banner } from '@astryxdesign/core/Banner';
import { Selector } from '@astryxdesign/core/Selector';
import { TextArea } from '@astryxdesign/core/TextArea';
import { checksAt, openDeps, sees, stageIndex, stageOf, type PipelineEvent, type PipelineState, type TimelineEntry, type WorkItem } from '../../pipelines.ts';
import { actorFromSnapshot, rowActions } from '../../pipelineView.ts';
import { usePipelineRequest, type Expect } from './usePipelineRequest.ts';
import type { ActionPanelProps, PanelKind, PipelineCtx } from './types.ts';

// The timeline kinds that move an item between teams (the same set sentBackOf walks).
const TURNS = new Set<TimelineEntry['kind']>(['handoff', 'accepted', 'returned', 'withdrawn', 'moved', 'created', 'finished']);
const latestTurn = (item: WorkItem | undefined): TimelineEntry | undefined => {
  if (!item) return undefined;
  for (let i = item.timeline.length - 1; i >= 0; i -= 1) if (TURNS.has(item.timeline[i].kind)) return item.timeline[i];
  return undefined;
};

// Done when the newest turn on the item is this kind, by me, and newer than the item was at send time. The
// default expectations ("no handoff", "on the target stage") would also be met by someone else's move, which
// would show a false confirmation and hide the race case.
function mine(id: string, before: PipelineState, me: string, kinds: TimelineEntry['kind'][]): Expect {
  const since = before.items.find((i) => i.id === id)?.updatedAt ?? 0;
  return (s) => {
    const e = latestTurn(s.items.find((i) => i.id === id));
    return !!e && kinds.includes(e.kind) && e.by === me && e.at > since;
  };
}

// A refusal that means the handoff isn't there to answer any more (the server's own wording).
const GONE = /Nothing is waiting|Only the team/;

// "Priya accepted this a moment ago.", from the newest turn on the item.
function raceText(ctx: PipelineCtx, e: TimelineEntry): string {
  const who = ctx.nameOf(e.by);
  switch (e.kind) {
    case 'accepted': return `${who} accepted this a moment ago.`;
    case 'returned': return `${who} sent this back a moment ago.`;
    case 'withdrawn': return `${who} took this back a moment ago.`;
    case 'handoff': return `${who} handed this off a moment ago.`;
    case 'moved': return `${who} moved this a moment ago.`;
    case 'finished': return `${who} finished this a moment ago.`;
    default: return `${who} changed this a moment ago.`;
  }
}

// What the panel needs to know, read once when it opens.
interface Opened {
  item: WorkItem;
  stageName: string;
  nextName: string | null;
  fromName: string;
  toName: string;
  note: string;
  hasHandoff: boolean;
}

const QUICK_REASONS = ['Missing information', 'Not ready yet', 'Wrong team'];
// The sentinel for "Decide later" in the Accept panel's selector (a Selector value has to be a string).
const LATER = '__later';

export function ActionPanel({ ctx, pipeline, item, kind, moveTo, onCancel, onDone }: ActionPanelProps) {
  const req = usePipelineRequest();
  const [opened] = useState<Opened>(() => {
    const at = stageIndex(pipeline, item.stageId);
    const h = item.handoff;
    return {
      item,
      stageName: pipeline.stages[at]?.name ?? 'this stage',
      nextName: pipeline.stages[at + 1]?.name ?? null,
      fromName: (h && stageOf(pipeline, h.from)?.name) || 'the last stage',
      toName: (h && stageOf(pipeline, h.to)?.name) || 'the next stage',
      note: h?.note ?? '',
      hasHandoff: !!h,
    };
  });
  const [text, setText] = useState('');
  const [target, setTarget] = useState<string>(moveTo && stageOf(pipeline, moveTo) && (moveTo !== item.stageId || item.state === 'done') ? moveTo : '');

  // Accept: "Me" first when the viewer is on the receiving team, then that team's members, then "Decide later".
  const receiving = item.handoff ? stageOf(pipeline, item.handoff.to) : undefined;
  const onReceiving = !!receiving && ctx.a.on(receiving.team);
  const members = useMemo(() => (receiving
    ? Object.values(ctx.snap.users)
      .filter((u) => !u.bot && !u.inactive && u.id !== ctx.me && ctx.onTeam(u.id, receiving.team) && sees(pipeline, actorFromSnapshot({ ...ctx.snap, me: u.id })))
      .sort((x, y) => x.name.localeCompare(y.name))
    : []), [ctx, pipeline, receiving]);
  const [owner, setOwner] = useState<string>(onReceiving ? ctx.me : LATER);

  // The confirmation for each panel, built from the names captured on open.
  const confirmation = (k: PanelKind): string => {
    switch (k) {
      case 'handoff': return `Handed off. Waiting for ${opened.nextName ?? 'the next stage'} to accept.`;
      case 'finish': return "Finished. It's in Done now.";
      case 'accept': return `Accepted. ${opened.toName} has it now.`;
      case 'sendBack': return `Sent back to ${opened.fromName}.`;
      case 'takeBack': return `Taken back. It stays with ${opened.fromName}.`;
      case 'block': return 'Marked blocked.';
      case 'move': return `Moved to ${stageOf(pipeline, target)?.name ?? 'another stage'}.`;
    }
  };

  useEffect(() => {
    if (req.status === 'ok') onDone(confirmation(kind));
    // onDone and confirmation change every render; only a new success matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [req.status]);

  const send = (ev: Omit<PipelineEvent, 't'>, kinds?: TimelineEntry['kind'][]) => {
    req.send(ev, kinds ? mine(item.id, ctx.state, ctx.me, kinds) : undefined);
  };

  // The server's refusal, or the race-case sentence when the handoff went away because someone else moved it.
  const errorText = useMemo(() => {
    if (!req.error) return null;
    if (GONE.test(req.error)) {
      const was = latestTurn(opened.item);
      const now = latestTurn(item);
      if (now && now.by !== ctx.me && (!was || now.at !== was.at || now.kind !== was.kind)) return raceText(ctx, now);
    }
    return req.error;
  }, [req.error, opened.item, item, ctx]);

  const busy = req.isBusy;
  const cancel = (label = 'Cancel') => <Button label={label} isDisabled={busy} onClick={() => { req.reset(); onCancel(); }} />;
  const verb = (label: string, onClick: () => void, isDisabled = false, destructive = false) => (
    <Button variant={destructive ? 'destructive' : 'primary'} label={label} isLoading={busy} isDisabled={isDisabled} onClick={onClick} />
  );
  const footer = (main: ReturnType<typeof verb>, cancelLabel?: string) => (
    <HStack gap={2} wrap="wrap" hAlign="end" className="pl-panel-foot">
      {cancel(cancelLabel)}
      {main}
    </HStack>
  );
  const refusal = errorText && <Banner status="error" title={errorText} />;
  const needsHandoff = kind === 'accept' || kind === 'sendBack' || kind === 'takeBack';

  // A panel about a handoff that was already gone when it opened (a stale link): say so, and offer only Cancel.
  if (needsHandoff && !opened.hasHandoff) {
    return (
      <VStack gap={3} className="pl-panel">
        <Text>Nothing is waiting to be accepted any more.</Text>
        <HStack gap={2} hAlign="end" className="pl-panel-foot">{cancel()}</HStack>
      </VStack>
    );
  }

  switch (kind) {
    case 'handoff': {
      const next = opened.nextName ?? 'the next stage';
      const checks = checksAt(pipeline, opened.item, opened.item.stageId);
      // Why the rules would refuse it right now (checks left, blocked), said the way a row says it.
      const reason = rowActions(pipeline, item, ctx.a).find((x) => x.kind === 'action' && x.id === 'handoff');
      const refused = reason && reason.kind === 'action' ? reason.disabledReason : undefined;
      const open = openDeps(item, ctx.state.items);
      const hidden = Math.max(0, (item.openDeps ?? 0) - open.length);
      const names = [...open.map((i) => `“${i.title}”`), ...(hidden ? [`${hidden} ${hidden === 1 ? 'item' : 'items'} you can't see`] : [])];
      const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0];
      return (
        <VStack gap={3} className="pl-panel">
          <Heading level={3}>{`Hand off to ${next}`}</Heading>
          <Text>{`${next} will be asked to accept it. Until they do, you can take it back.`}</Text>
          {checks.length > 0 && checks.every((c) => c.done) && <Text type="supporting">{`All ${checks.length} ${checks.length === 1 ? 'check' : 'checks'} done`}</Text>}
          {list && <Banner status="warning" title={`It still needs ${list} first. You can hand it off anyway.`} />}
          <TextArea label={`Note for ${next} (optional)`} value={text} rows={3} onChange={setText} />
          {refused && !busy && req.status !== 'ok' && <Text type="supporting">{refused}</Text>}
          {refusal}
          {footer(verb('Hand off', () => send({ op: 'handoff', id: item.id, note: text.trim() }, ['handoff', 'finished']), !!refused))}
        </VStack>
      );
    }
    case 'finish': {
      const reason = rowActions(pipeline, item, ctx.a).find((x) => x.kind === 'action' && x.id === 'finish');
      const refused = reason && reason.kind === 'action' ? reason.disabledReason : undefined;
      return (
        <VStack gap={3} className="pl-panel">
          <Heading level={3}>Finish this item?</Heading>
          <Text>It moves to Done. Items that need it first are told.</Text>
          {refused && !busy && req.status !== 'ok' && <Text type="supporting">{refused}</Text>}
          {refusal}
          {footer(verb('Finish', () => send({ op: 'handoff', id: item.id, note: '' }, ['finished']), !!refused))}
        </VStack>
      );
    }
    case 'accept': {
      const options = [
        ...(onReceiving ? [{ value: ctx.me, label: 'Me' }] : []),
        ...members.map((u) => ({ value: u.id, label: u.name })),
        { value: LATER, label: 'Decide later' },
      ];
      return (
        <VStack gap={3} className="pl-panel">
          <Heading level={3}>{`Accept from ${opened.fromName}?`}</Heading>
          {opened.note.trim() && <Text>{`“${opened.note.trim()}”`}</Text>}
          <Text>{`It moves to ${opened.toName} and gets ${opened.toName}'s checklist.`}</Text>
          <Selector label="Who's on it" options={options} value={owner} width="100%" presentation="adaptive" onChange={(v: string) => setOwner(v)} />
          {refusal}
          {footer(verb('Accept', () => send(owner && owner !== LATER ? { op: 'accept', id: item.id, assignee: owner } : { op: 'accept', id: item.id }, ['accepted'])))}
        </VStack>
      );
    }
    case 'sendBack':
      return (
        <VStack gap={3} className="pl-panel">
          <Heading level={3}>{`Send back to ${opened.fromName}`}</Heading>
          <HStack gap={1} wrap="wrap">
            {QUICK_REASONS.map((r) => <Button key={r} size="sm" label={r} isDisabled={busy} onClick={() => setText(r)} />)}
          </HStack>
          <TextArea label="What's missing?" isRequired value={text} rows={3} onChange={setText} />
          <Text type="supporting">{`It goes back to ${opened.fromName} with your reason. Nothing is lost.`}</Text>
          {refusal}
          {footer(verb('Send back', () => send({ op: 'return', id: item.id, note: text.trim() }, ['returned']), !text.trim()))}
        </VStack>
      );
    case 'takeBack':
      return (
        <VStack gap={3} className="pl-panel">
          <Heading level={3}>{`Take it back from ${opened.toName}?`}</Heading>
          <Text>{`It stays with ${opened.fromName}.`}</Text>
          {refusal}
          {footer(verb('Take back', () => send({ op: 'withdraw', id: item.id }, ['withdrawn'])), 'Keep it sent')}
        </VStack>
      );
    case 'block':
      return (
        <VStack gap={3} className="pl-panel">
          <Heading level={3}>Mark blocked</Heading>
          <TextArea label="What's stopping it?" isRequired value={text} rows={3} onChange={setText} />
          <Text type="supporting">Everyone sees this on the item.</Text>
          {refusal}
          {footer(verb('Mark blocked', () => send({ op: 'block', id: item.id, reason: text.trim() }), !text.trim()))}
        </VStack>
      );
    case 'move': {
      const done = item.state === 'done';
      const options = pipeline.stages.map((s) => ({ value: s.id, label: s.name, disabled: !done && s.id === item.stageId }));
      return (
        <VStack gap={3} className="pl-panel">
          <Heading level={3}>Move to another stage</Heading>
          <Selector label="Move to" placeholder="Pick a stage" options={options} value={target || undefined} width="100%" presentation="adaptive" onChange={(v: string) => setTarget(v)} />
          <Text type="supporting">This skips accepting. It's saved in the audit log.</Text>
          {done && <Text type="supporting">This reopens a finished item.</Text>}
          <TextArea label="Why?" isRequired value={text} rows={3} onChange={setText} />
          {refusal}
          {footer(verb('Move', () => send({ op: 'move', id: item.id, stageId: target, note: text.trim() }, ['moved']), !target || !text.trim()))}
        </VStack>
      );
    }
  }
}
