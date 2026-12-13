// What the pipeline board needs from a snapshot, worked out without React: who you are on which team (to show
// only the buttons the server would allow), the board's columns, the handoffs waiting for a space, and the
// timeline in words. The server decides everything (server/pipelineRuntime.ts).
import type { Snapshot } from './types.ts';
import { handoff, LIMITS, stageIndex, stageOf, waitingFor, type Actor, type Pipeline, type PipelineState, type TeamRef, type TimelineEntry, type WorkItem } from './pipelines.ts';

type Ctx = Pick<Snapshot, 'me' | 'users' | 'groups' | 'teamspaces' | 'myPermissions'>;

export function actorFromSnapshot(s: Ctx): Actor {
  const me = s.users[s.me];
  const on = (team: TeamRef): boolean => {
    if (!me || me.inactive) return false;
    if (team.kind === 'group') return !!s.groups.find((g) => g.id === team.id)?.members.includes(s.me);
    const space = s.teamspaces.find((t) => t.id === team.id);
    if (!space) return false;
    return space.kind === 'default' ? me.role !== 'guest' : Object.hasOwn(space.members, s.me);
  };
  return { id: s.me, on, manages: s.myPermissions.includes('managePipelines'), uploads: s.myPermissions.includes('uploadFiles') };
}

export function teamName(team: TeamRef, s: Pick<Snapshot, 'groups' | 'teamspaces'>): string {
  if (team.kind === 'group') return s.groups.find((g) => g.id === team.id)?.name ?? 'A removed group';
  return s.teamspaces.find((t) => t.id === team.id)?.name ?? 'A space you can’t see';
}

// Every team a stage can be given to: the spaces you see, then the user groups. Values are "space:id" / "group:id".
export function teamOptions(s: Pick<Snapshot, 'groups' | 'teamspaces'>): { value: string; label: string }[] {
  return [
    ...s.teamspaces.map((t) => ({ value: `space:${t.id}`, label: `${t.name} (space)` })),
    ...s.groups.map((g) => ({ value: `group:${g.id}`, label: `${g.name} (group)` })),
  ];
}
export const teamValue = (t: TeamRef): string => `${t.kind}:${t.id}`;
export function teamFromValue(v: string): TeamRef | null {
  const at = v.indexOf(':');
  const kind = v.slice(0, at);
  const id = v.slice(at + 1);
  return (kind === 'space' || kind === 'group') && id ? { kind, id } : null;
}

// The board: a column per stage with the active items in it, then the finished ones.
export function columnsOf(p: Pipeline, items: WorkItem[]): { columns: { stage: Pipeline['stages'][number]; items: WorkItem[] }[]; done: WorkItem[] } {
  const mine = items.filter((i) => i.pipelineId === p.id).sort((a, b) => b.updatedAt - a.updatedAt);
  return {
    columns: p.stages.map((stage) => ({ stage, items: mine.filter((i) => i.state === 'active' && i.stageId === stage.id) })),
    done: mine.filter((i) => i.state === 'done'),
  };
}

// Handoffs waiting for a stage owned by this space: the space's "Handoffs" row in the sidebar.
export function handoffsForSpace(state: PipelineState, spaceId: string): { pipeline: Pipeline; item: WorkItem }[] {
  const out: { pipeline: Pipeline; item: WorkItem }[] = [];
  for (const item of state.items) {
    const pipeline = state.pipelines.find((p) => p.id === item.pipelineId);
    const to = pipeline && item.handoff ? stageOf(pipeline, item.handoff.to) : undefined;
    if (pipeline && !pipeline.archived && to?.team.kind === 'space' && to.team.id === spaceId) out.push({ pipeline, item });
  }
  return out;
}

export function timelineText(e: TimelineEntry, nameOf: (userId: string) => string, p: Pipeline): string {
  const who = nameOf(e.by);
  const stage = (id: string) => stageOf(p, id)?.name ?? 'a removed stage';
  const note = (n: string) => (n.trim() ? `: “${n.trim()}”` : '');
  switch (e.kind) {
    case 'created': return `${who} started it in ${stage(e.stageId)}`;
    case 'handoff': return `${who} handed it from ${stage(e.from)} to ${stage(e.to)}${note(e.note)}`;
    case 'accepted': return `${who} accepted it into ${stage(e.stageId)}`;
    case 'returned': return `${who} returned it to ${stage(e.stageId)}${note(e.note)}`;
    case 'withdrawn': return `${who} withdrew the handoff`;
    case 'blocked': return `${who} marked it blocked${note(e.reason)}`;
    case 'unblocked': return `${who} unblocked it`;
    case 'finished': return `${who} finished it`;
    case 'file': return e.version > 1 ? `${who} added version ${e.version} of ${e.name}` : `${who} added ${e.name}`;
    case 'assigned': return e.to ? `${who} assigned it to ${nameOf(e.to)}` : `${who} unassigned it`;
    case 'moved': return `${who} moved it to ${stage(e.stageId)}${note(e.note)}`;
    case 'waits': return e.count ? `${who} said it waits on ${e.count === 1 ? 'another item' : `${e.count} other items`}` : `${who} said it no longer waits on anything`;
    case 'ready': return 'Everything it waited on is finished, so it can go ahead';
  }
}

// A due date that has passed shows as overdue until the item is done.
export const overdue = (item: WorkItem, today: string): boolean => item.state === 'active' && !!item.due && item.due < today;

// The board's filters: what needs you, what is stuck, what is late.
export type BoardFilter = 'all' | 'mine' | 'teams' | 'waiting' | 'blocked' | 'overdue';
export const BOARD_FILTERS: { value: BoardFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'mine', label: 'Assigned to me' },
  { value: 'teams', label: 'My teams' },
  { value: 'waiting', label: 'Waiting for my team' },
  { value: 'blocked', label: 'Blocked' },
  { value: 'overdue', label: 'Overdue' },
];

export function passes(filter: BoardFilter, p: Pipeline, item: WorkItem, a: Actor, today: string): boolean {
  const active = item.state === 'active';
  switch (filter) {
    case 'all': return true;
    case 'mine': return item.assignee === a.id;
    case 'teams': {
      const stage = stageOf(p, item.stageId);
      return active && !!stage && a.on(stage.team);
    }
    case 'waiting': return waitingFor(p, item, a);
    case 'blocked': return active && !!item.blocked;
    case 'overdue': return overdue(item, today);
  }
}

export const matchesText = (item: WorkItem, query: string): boolean => {
  const q = query.trim().toLowerCase();
  return !q || item.title.toLowerCase().includes(q) || item.notes.toLowerCase().includes(q);
};

// When the item arrived on the stage it is on: the last time it was started, accepted or moved there. The
// timeline keeps only the latest entries, so an item older than that counts from when it was made.
export function enteredStageAt(item: WorkItem): number {
  for (let i = item.timeline.length - 1; i >= 0; i -= 1) {
    const e = item.timeline[i];
    if ((e.kind === 'created' || e.kind === 'accepted' || e.kind === 'moved') && e.stageId === item.stageId) return e.at;
  }
  return item.createdAt;
}

export const daysOnStage = (item: WorkItem, now: number): number => Math.max(0, Math.floor((now - enteredStageAt(item)) / 86_400_000));

// A work item from a chat message: mentions read as names, the first line (without formatting) is the title,
// and the whole message becomes the notes.
export function itemFromMessage(text: string, users: Record<string, { name: string }>, groups: { id: string; handle: string }[]): { title: string; notes: string } {
  const notes = text
    .replace(/<@([\w-]+)>/g, (_, id: string) => `@${users[id]?.name ?? 'someone'}`)
    .replace(/<!g:([\w-]+)>/g, (_, id: string) => `@${groups.find((g) => g.id === id)?.handle ?? 'group'}`)
    .slice(0, LIMITS.notes);
  const first = notes.split('\n').map((l) => l.replace(/^>\s?/, '').replace(/```|\*\*|[`~]/g, '').replace(/\s+/g, ' ').trim()).find(Boolean) ?? '';
  const max = 80;
  const title = first.length <= max ? first : `${first.slice(0, first.lastIndexOf(' ', max) > 40 ? first.lastIndexOf(' ', max) : max).trimEnd()}…`;
  return { title, notes };
}

// What dropping a card on a column does: hand it on (to the next stage, or Done from the last), accept a
// handoff (on the stage it waits for), or move it (people who manage pipelines, anywhere else). null when it
// was dropped where it already is. The handoff rules are the server's own, tried on a copy of the item.
export type DropTarget = string | 'done';
export type Drop = { ok: true; action: 'handoff' } | { ok: true; action: 'accept' } | { ok: true; action: 'move'; stageId: string } | { ok: false; message: string };
export function dropOn(p: Pipeline, item: WorkItem, target: DropTarget, a: Actor): Drop | null {
  const refuse = (message: string): Drop => ({ ok: false, message });
  const moveTo = (): Drop => (target !== 'done' && stageOf(p, target) ? { ok: true, action: 'move', stageId: target } : refuse('Only the last stage can finish an item.'));
  if (p.archived) return refuse('This pipeline is archived.');
  if (item.state === 'done') return target === 'done' ? null : a.manages ? moveTo() : refuse('This item is finished.');
  if (item.handoff) {
    if (target === item.handoff.to) return a.manages || waitingFor(p, item, a) ? { ok: true, action: 'accept' } : refuse(`Only the team on ${stageOf(p, target)?.name ?? 'that stage'} can accept it.`);
    if (target === item.stageId) return null;
    return a.manages && target !== 'done' ? moveTo() : refuse('A handoff is waiting to be accepted.');
  }
  if (target === item.stageId) return null;
  const next = p.stages[stageIndex(p, item.stageId) + 1];
  if (target === (next ? next.id : 'done')) {
    const v = handoff(p, structuredClone(item), a, '', 0);
    return v.ok ? { ok: true, action: 'handoff' } : refuse(v.message);
  }
  return a.manages ? moveTo() : refuse(`Items go one stage at a time: drag it to ${next ? next.name : 'Done'} to hand it on.`);
}

// How work flows through a pipeline, from the items' timelines: per stage, how many items are on it, how long
// a stay there lasts, how long a handoff to it waits to be accepted, and how often work was sent back to it;
// and for the pipeline, how many finished in the last 30 days and how long start to finish took. Averages are
// in milliseconds, null when nothing has happened yet to measure.
export interface StageFlow { stage: Pipeline['stages'][number]; now: number; stay: number | null; wait: number | null; sentBack: number }
export interface Flow { stages: StageFlow[]; finishedLately: number; cycle: number | null }
const MONTH = 30 * 86_400_000;
const mean = (xs: number[] | undefined): number | null => (xs?.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

export function flowOf(p: Pipeline, items: WorkItem[], now: number): Flow {
  const stays = new Map<string, number[]>();
  const waits = new Map<string, number[]>();
  const sentBack = new Map<string, number>();
  const add = (m: Map<string, number[]>, k: string, v: number) => m.set(k, [...(m.get(k) ?? []), Math.max(0, v)]);
  const cycles: number[] = [];
  let finishedLately = 0;
  for (const item of items) {
    if (item.pipelineId !== p.id) continue;
    let at: { stageId: string; since: number } | null = null;
    let waiting: { to: string; since: number } | null = null;
    for (const e of item.timeline) {
      if (e.kind === 'created') at = { stageId: e.stageId, since: e.at };
      else if (e.kind === 'handoff') waiting = { to: e.to, since: e.at };
      else if (e.kind === 'withdrawn') waiting = null;
      else if (e.kind === 'returned') {
        waiting = null;
        sentBack.set(e.stageId, (sentBack.get(e.stageId) ?? 0) + 1);
      } else if (e.kind === 'accepted' || e.kind === 'moved') {
        if (e.kind === 'accepted' && waiting?.to === e.stageId) add(waits, e.stageId, e.at - waiting.since);
        if (at) add(stays, at.stageId, e.at - at.since);
        at = { stageId: e.stageId, since: e.at };
        waiting = null;
      } else if (e.kind === 'finished') {
        if (at) add(stays, at.stageId, e.at - at.since);
        at = null;
        cycles.push(Math.max(0, e.at - item.createdAt));
        if (now - e.at <= MONTH) finishedLately += 1;
      }
    }
  }
  return {
    stages: p.stages.map((stage) => ({
      stage,
      now: items.filter((i) => i.pipelineId === p.id && i.state === 'active' && i.stageId === stage.id).length,
      stay: mean(stays.get(stage.id)), wait: mean(waits.get(stage.id)), sentBack: sentBack.get(stage.id) ?? 0,
    })),
    finishedLately,
    cycle: mean(cycles),
  };
}

export function durationText(ms: number | null): string {
  if (ms === null) return '—';
  const hours = ms / 3_600_000;
  if (hours < 1) return 'under an hour';
  if (hours < 24) return `${Math.round(hours)} ${Math.round(hours) === 1 ? 'hour' : 'hours'}`;
  const days = Math.round((hours / 24) * 10) / 10;
  return `${days} ${days === 1 ? 'day' : 'days'}`;
}

// What should happen next to an item, said plainly, and whether it is this person's move. Shown on every card
// and at the top of the item's panel, so nobody has to know the rules to know what to do.
export type NextAction = 'checklist' | 'handoff' | 'finish' | 'accept' | 'unblock';
export interface NextStep { text: string; mine: boolean; tone: 'action' | 'waiting' | 'blocked' | 'done'; action?: NextAction }

export function nextStep(p: Pipeline, item: WorkItem, a: Actor, teamOf: (t: Pipeline['stages'][number]['team']) => string): NextStep {
  if (item.state === 'done') return { text: 'Finished', mine: false, tone: 'done' };
  if (p.archived) return { text: 'This pipeline is archived', mine: false, tone: 'waiting' };
  // "Your turn" means your team's stage. People who manage pipelines can act anywhere, but it isn't their turn.
  const on = (s: Pipeline['stages'][number] | undefined) => !!s && a.on(s.team);
  const at = p.stages.findIndex((s) => s.id === item.stageId);
  const stage = p.stages[at];
  const next = p.stages[at + 1];
  if (item.handoff) {
    const to = p.stages.find((s) => s.id === item.handoff!.to);
    const from = p.stages.find((s) => s.id === item.handoff!.from);
    return on(to)
      ? { text: `Your team’s turn: accept it, or return it to ${from?.name ?? 'the last stage'} with a reason`, mine: true, tone: 'action', action: 'accept' }
      : { text: `Waiting for ${to?.name ?? 'the next stage'} (${to ? teamOf(to.team) : 'its team'}) to accept`, mine: false, tone: 'waiting' };
  }
  if (item.blocked) {
    return on(stage)
      ? { text: `Blocked: ${item.blocked.reason}. Unblock it when it can go on`, mine: true, tone: 'blocked', action: 'unblock' }
      : { text: `Blocked on ${stage?.name ?? 'its stage'}: ${item.blocked.reason}`, mine: false, tone: 'blocked' };
  }
  if (!on(stage)) return { text: `With ${stage?.name ?? 'another stage'} (${stage ? teamOf(stage.team) : 'another team'})`, mine: false, tone: 'waiting' };
  const left = (item.checks[item.stageId] ?? stage.checklist.map((text) => ({ text, done: false }))).filter((c) => !c.done).length;
  if (left) {
    const then = next ? `, then hand it to ${next.name}` : ', then finish it';
    return { text: `Your team’s turn: ${left} checklist ${left === 1 ? 'item' : 'items'} left${then}`, mine: true, tone: 'action', action: 'checklist' };
  }
  return next
    ? { text: `Ready: hand it to ${next.name}`, mine: true, tone: 'action', action: 'handoff' }
    : { text: 'Ready: this is the last stage, so finish it', mine: true, tone: 'action', action: 'finish' };
}
