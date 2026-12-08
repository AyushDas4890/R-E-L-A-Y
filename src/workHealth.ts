// Work health across every pipeline a person can see: what is blocked, late, stuck in a handoff, owned by
// nobody, or at risk because something it waits on is in trouble. Pure, so the view and its tests share it.
import { ESCALATE, openDeps, stageOf, type Pipeline, type PipelineState, type WorkItem } from './pipelines.ts';

export type HealthKind = 'blocked' | 'overdue' | 'stuck' | 'atRisk' | 'unowned' | 'dueSoon';
// In order of how badly each needs someone, which is also the order rows are listed in.
export const HEALTH_KINDS: { kind: HealthKind; label: string }[] = [
  { kind: 'blocked', label: 'Blocked' },
  { kind: 'overdue', label: 'Overdue' },
  { kind: 'stuck', label: 'Stuck in a handoff' },
  { kind: 'atRisk', label: 'At risk' },
  { kind: 'unowned', label: 'Nobody assigned' },
  { kind: 'dueSoon', label: 'Due in 3 days' },
];
const RANK = new Map(HEALTH_KINDS.map((k, i) => [k.kind, i]));

export interface HealthRow { kind: HealthKind; item: WorkItem; pipeline: Pipeline; detail: string }
export interface PipelineHealth { pipeline: Pipeline; active: number; counts: Record<HealthKind, number> }
export interface Health { rows: HealthRow[]; counts: Record<HealthKind, number>; pipelines: PipelineHealth[]; active: number }

const DAY = 86_400_000;
const SOON_DAYS = 3;
const zero = (): Record<HealthKind, number> => ({ blocked: 0, overdue: 0, stuck: 0, atRisk: 0, unowned: 0, dueSoon: 0 });
const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
const addDays = (day: string, n: number) => new Date(Date.parse(day) + n * DAY).toISOString().slice(0, 10);

// One item can be in several rows (blocked and overdue, say): each is something different to fix.
export function rowsFor(p: Pipeline, item: WorkItem, all: readonly WorkItem[], now: number, today: string): HealthRow[] {
  if (p.archived || item.state !== 'active') return [];
  const rows: HealthRow[] = [];
  const add = (kind: HealthKind, detail: string) => rows.push({ kind, item, pipeline: p, detail });
  const stage = stageOf(p, item.stageId)?.name ?? 'its stage';
  if (item.blocked) add('blocked', `Blocked for ${plural(Math.floor((now - item.blocked.at) / DAY), 'day')} on ${stage}: “${item.blocked.reason}”`);
  if (item.due && item.due < today) add('overdue', `${plural(Math.round((Date.parse(today) - Date.parse(item.due)) / DAY), 'day')} overdue (due ${item.due})`);
  if (item.handoff && now - item.handoff.at >= ESCALATE.handoffDays * DAY) {
    add('stuck', `Waiting ${plural(Math.floor((now - item.handoff.at) / DAY), 'day')} for ${stageOf(p, item.handoff.to)?.name ?? 'the next stage'} to accept`);
  }
  // At risk: something it waits on is blocked or late, or it is due soon while still waiting.
  const deps = openDeps(item, all);
  const trouble = deps.find((d) => d.blocked || (d.due && d.due < today));
  const waiting = Math.max(deps.length, item.openDeps ?? 0);
  if (trouble) add('atRisk', `Waits on “${trouble.title}”, which is ${trouble.blocked ? 'blocked' : 'overdue'}`);
  else if (waiting && item.due && item.due >= today && item.due <= addDays(today, SOON_DAYS)) add('atRisk', `Due ${item.due} and still waits on ${plural(waiting, 'item')}`);
  if (!item.assignee) add('unowned', `Nobody assigned on ${stage}`);
  if (item.due && item.due >= today && item.due <= addDays(today, SOON_DAYS)) add('dueSoon', item.due === today ? 'Due today' : `Due ${item.due}`);
  return rows;
}

export function healthOf(state: PipelineState, now: number, today: string): Health {
  const counts = zero();
  const rows: HealthRow[] = [];
  const pipelines: PipelineHealth[] = [];
  let active = 0;
  for (const p of state.pipelines) {
    if (p.archived) continue;
    const mine: PipelineHealth = { pipeline: p, active: 0, counts: zero() };
    for (const item of state.items) {
      if (item.pipelineId !== p.id || item.state !== 'active') continue;
      mine.active += 1;
      for (const r of rowsFor(p, item, state.items, now, today)) {
        rows.push(r);
        mine.counts[r.kind] += 1;
        counts[r.kind] += 1;
      }
    }
    active += mine.active;
    pipelines.push(mine);
  }
  // Worst kind first; within a kind, the oldest trouble (earliest due date, longest wait) first.
  const since = (r: HealthRow) => r.item.blocked?.at ?? r.item.handoff?.at ?? (r.item.due ? Date.parse(r.item.due) : r.item.updatedAt);
  rows.sort((a, b) => RANK.get(a.kind)! - RANK.get(b.kind)! || since(a) - since(b));
  return { rows, counts, pipelines, active };
}
