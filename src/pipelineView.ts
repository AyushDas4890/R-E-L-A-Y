// What the pipeline board needs from a snapshot, worked out without React: who you are on which team (to show
// only the buttons the server would allow), the board's columns, the handoffs waiting for a space, and the
// timeline in words. The server decides everything (server/pipelineRuntime.ts).
import type { Snapshot } from './types.ts';
import { stageOf, type Actor, type Pipeline, type PipelineState, type TeamRef, type TimelineEntry, type WorkItem } from './pipelines.ts';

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
