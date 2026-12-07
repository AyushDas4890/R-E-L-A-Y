// What the pipeline board needs from a snapshot, worked out without React: who you are on which team (to show
// only the buttons the server would allow), the board's columns, the handoffs waiting for a space, and the
// timeline in words. The server decides everything (server/pipelineRuntime.ts).
import type { Snapshot } from './types.ts';
import { LIMITS, stageOf, waitingFor, type Actor, type Pipeline, type PipelineState, type TeamRef, type TimelineEntry, type WorkItem } from './pipelines.ts';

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
