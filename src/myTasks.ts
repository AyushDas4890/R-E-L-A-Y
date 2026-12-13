// "My tasks": everything assigned to one person, wherever it lives, in one list grouped by when it is due.
// Sources: database rows that name them in a person property (sent by the server, which checks access), channel
// list tasks, pipeline items and open decisions. Done work is left out. Pure; tests in src/myTasks.test.ts.
import type { Decision } from './decisions.ts';
import type { PipelineState } from './pipelines.ts';
import type { Channel, ListItem, MyRowTask } from './types.ts';

export type TaskTarget =
  | { kind: 'row'; pageId: string; dbId: string; rowId: string; done?: { prop: string; value: string | boolean } }
  | { kind: 'list'; channelId: string; id: string }
  | { kind: 'item'; id: string }
  | { kind: 'decision'; id: string };

export interface MyTask { key: string; title: string; where: string; due?: string; target: TaskTarget }

export interface MyTasksInput {
  me: string;
  rows: MyRowTask[];
  lists: Record<string, ListItem[]>;
  channels: Record<string, Channel>;
  pipelines: PipelineState;
  decisions: Decision[];
}

const day = (d?: string) => (d && /^\d{4}-\d{2}-\d{2}/.test(d) ? d.slice(0, 10) : undefined);

export function myTasks(input: MyTasksInput): MyTask[] {
  const out: MyTask[] = [];
  for (const r of input.rows) {
    out.push({ key: `row:${r.dbId}.${r.rowId}`, title: r.title || 'Untitled', where: r.dbTitle || 'Untitled', due: day(r.due), target: { kind: 'row', pageId: `${r.dbId}.${r.rowId}`, dbId: r.dbId, rowId: r.rowId, ...(r.done ? { done: r.done } : {}) } });
  }
  for (const [channelId, items] of Object.entries(input.lists)) {
    const ch = input.channels[channelId];
    if (!ch) continue;
    for (const it of items) {
      if (it.assignee !== input.me || it.status === 'done' || it.done) continue;
      out.push({ key: `list:${channelId}.${it.id}`, title: it.title || 'Untitled', where: ch.kind === 'dm' ? 'Direct message' : `#${ch.name}`, due: day(it.due), target: { kind: 'list', channelId, id: it.id } });
    }
  }
  const live = new Map(input.pipelines.pipelines.filter((p) => !p.archived).map((p) => [p.id, p]));
  for (const it of input.pipelines.items) {
    const p = live.get(it.pipelineId);
    if (!p || it.state !== 'active' || it.assignee !== input.me) continue;
    const stage = p.stages?.find((s) => s.id === it.stageId)?.name;
    out.push({ key: `item:${it.id}`, title: it.title || 'Untitled', where: stage ? `${p.name} · ${stage}` : p.name, due: day(it.due), target: { kind: 'item', id: it.id } });
  }
  for (const d of input.decisions) {
    if (d.status !== 'open' || d.owner !== input.me) continue;
    out.push({ key: `decision:${d.id}`, title: d.title || 'Untitled', where: 'Decision', due: day(d.due), target: { kind: 'decision', id: d.id } });
  }
  return out;
}

export type Bucket = 'overdue' | 'today' | 'week' | 'later' | 'none';
export const BUCKETS: { id: Bucket; label: string }[] = [
  { id: 'overdue', label: 'Overdue' },
  { id: 'today', label: 'Today' },
  { id: 'week', label: 'Next 7 days' },
  { id: 'later', label: 'Later' },
  { id: 'none', label: 'No due date' },
];

const plusDays = (today: string, n: number) => new Date(Date.parse(`${today}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export function bucketOf(due: string | undefined, today: string): Bucket {
  if (!due) return 'none';
  if (due < today) return 'overdue';
  if (due === today) return 'today';
  return due <= plusDays(today, 7) ? 'week' : 'later';
}

// The groups that have something in them, in order; within a group, soonest first, then by title.
export function groupTasks(tasks: MyTask[], today: string): { id: Bucket; label: string; tasks: MyTask[] }[] {
  return BUCKETS.map((b) => ({
    ...b,
    tasks: tasks.filter((t) => bucketOf(t.due, today) === b.id).sort((a, c) => (a.due ?? '').localeCompare(c.due ?? '') || a.title.localeCompare(c.title)),
  })).filter((g) => g.tasks.length);
}

// For the sidebar badge: what is late or due today.
export const urgentCount = (tasks: MyTask[], today: string) => tasks.filter((t) => { const b = bucketOf(t.due, today); return b === 'overdue' || b === 'today'; }).length;
