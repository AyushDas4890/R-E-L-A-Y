// Needs attention: across every pipeline a person can see, the items that are blocked, late, not accepted for
// days, held up by another item, owned by nobody on their stage's team, or due soon. One row per item, its
// worst reason first. Pure, so the view and its tests share it.
import { ESCALATE, openDeps, stageOf, type Pipeline, type PipelineState, type TeamRef, type WorkItem } from './pipelines.ts';
import { dayText, enteredStageAt } from './pipelineView.ts';

export type HealthKind = 'blocked' | 'overdue' | 'stuck' | 'atRisk' | 'unowned' | 'dueSoon';
// In order of how badly each needs someone, which is also the order reasons are listed in.
export const HEALTH_KINDS: { kind: HealthKind; label: string; tip: string }[] = [
  { kind: 'blocked', label: 'Blocked', tip: 'Marked blocked. Managers are told after 3 days.' },
  { kind: 'overdue', label: 'Overdue', tip: 'Past its due date. Managers are told after 2 days late.' },
  { kind: 'stuck', label: 'Not accepted for 2+ days', tip: 'Handed off 2 or more days ago and not accepted or sent back.' },
  { kind: 'atRisk', label: 'Held up by another item', tip: 'Something it needs first is blocked or overdue.' },
  { kind: 'unowned', label: 'Nobody on it', tip: 'Accepted more than a day ago and nobody on this stage\'s team is on it.' },
  { kind: 'dueSoon', label: 'Due in 3 days', tip: 'Due today or in the next 3 days.' },
];
const RANK = new Map(HEALTH_KINDS.map((k, i) => [k.kind, i]));
export const healthLabel = (kind: HealthKind): string => HEALTH_KINDS.find((k) => k.kind === kind)!.label;

// One row per item. `kind` and `detail` are its worst reason; `kinds` and `details` are all of them, worst first.
export interface HealthRow { kind: HealthKind; item: WorkItem; pipeline: Pipeline; detail: string; kinds: HealthKind[]; details: string[] }
export interface PipelineHealth { pipeline: Pipeline; active: number; counts: Record<HealthKind, number>; flagged: number }
// `counts` is how many items have each reason (an item can count under several).
export interface Health { rows: HealthRow[]; counts: Record<HealthKind, number>; pipelines: PipelineHealth[]; active: number }
export interface HealthOptions {
  // Whether a person is on a team (src/pipelineSetup.ts `onTeam`). Without it, only a missing assignee counts as
  // nobody on it.
  onTeam?: (userId: string, team: TeamRef) => boolean;
}

const DAY = 86_400_000;
const SOON_DAYS = 3;
const zero = (): Record<HealthKind, number> => ({ blocked: 0, overdue: 0, stuck: 0, atRisk: 0, unowned: 0, dueSoon: 0 });
const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
const addDays = (day: string, n: number) => new Date(Date.parse(day) + n * DAY).toISOString().slice(0, 10);

// Every reason an item needs attention, worst first, each with its detail. None for archived or finished work.
export function reasonsFor(p: Pipeline, item: WorkItem, all: readonly WorkItem[], now: number, today: string, opts: HealthOptions = {}): { kind: HealthKind; detail: string }[] {
  if (p.archived || item.state !== 'active') return [];
  const out: { kind: HealthKind; detail: string }[] = [];
  const add = (kind: HealthKind, detail: string) => out.push({ kind, detail });
  const stage = stageOf(p, item.stageId);
  const stageName = stage?.name ?? 'its stage';
  if (item.blocked) add('blocked', `Blocked for ${plural(Math.floor((now - item.blocked.at) / DAY), 'day')} on ${stageName}: “${item.blocked.reason}”`);
  if (item.due && item.due < today) add('overdue', `${plural(Math.round((Date.parse(today) - Date.parse(item.due)) / DAY), 'day')} overdue (due ${dayText(item.due)})`);
  if (item.handoff && now - item.handoff.at >= ESCALATE.handoffDays * DAY) {
    add('stuck', `Not accepted for ${plural(Math.floor((now - item.handoff.at) / DAY), 'day')} by ${stageOf(p, item.handoff.to)?.name ?? 'the next stage'}`);
  }
  // Held up: something it needs first is blocked or late, or it is due soon while it still needs others first.
  const deps = openDeps(item, all);
  const trouble = deps.find((d) => d.blocked || (d.due && d.due < today));
  const needs = Math.max(deps.length, item.openDeps ?? 0);
  const soon = !!item.due && item.due >= today && item.due <= addDays(today, SOON_DAYS);
  if (trouble) add('atRisk', `Needs “${trouble.title}” first, which is ${trouble.blocked ? 'blocked' : 'overdue'}`);
  else if (needs && soon) add('atRisk', `Due ${dayText(item.due!)} and still needs ${needs === 1 ? 'another item' : `${needs} other items`} first`);
  // Nobody on it: not while it waits to be accepted or is blocked, and not in its first day on the stage.
  const owned = !!item.assignee && (!opts.onTeam || !stage || opts.onTeam(item.assignee, stage.team));
  if (!owned && !item.handoff && !item.blocked && now - enteredStageAt(item) >= DAY) add('unowned', `Nobody on it in ${stageName}`);
  if (soon) add('dueSoon', item.due === today ? 'Due today' : `Due ${dayText(item.due!)}`);
  return out.sort((a, b) => RANK.get(a.kind)! - RANK.get(b.kind)!);
}

// The rows for one item: one, or none when nothing is wrong.
export function rowsFor(p: Pipeline, item: WorkItem, all: readonly WorkItem[], now: number, today: string, opts: HealthOptions = {}): HealthRow[] {
  const reasons = reasonsFor(p, item, all, now, today, opts);
  if (!reasons.length) return [];
  return [{ kind: reasons[0].kind, detail: reasons[0].detail, item, pipeline: p, kinds: reasons.map((r) => r.kind), details: reasons.map((r) => r.detail) }];
}

// "also overdue", for the reasons after the worst one; empty when there is only one.
export const alsoText = (row: HealthRow): string => (row.kinds.length > 1 ? `also ${row.kinds.slice(1).map((k) => healthLabel(k).toLowerCase()).join(', ')}` : '');

export function healthOf(state: PipelineState, now: number, today: string, opts: HealthOptions = {}): Health {
  const counts = zero();
  const rows: HealthRow[] = [];
  const pipelines: PipelineHealth[] = [];
  let active = 0;
  for (const p of state.pipelines) {
    if (p.archived) continue;
    const mine: PipelineHealth = { pipeline: p, active: 0, counts: zero(), flagged: 0 };
    for (const item of state.items) {
      if (item.pipelineId !== p.id || item.state !== 'active') continue;
      mine.active += 1;
      for (const r of rowsFor(p, item, state.items, now, today, opts)) {
        rows.push(r);
        mine.flagged += 1;
        for (const k of r.kinds) {
          mine.counts[k] += 1;
          counts[k] += 1;
        }
      }
    }
    active += mine.active;
    pipelines.push(mine);
  }
  // Worst reason first; within a reason, the oldest trouble (earliest due date, longest wait) first.
  const since = (r: HealthRow) => r.item.blocked?.at ?? r.item.handoff?.at ?? (r.item.due ? Date.parse(r.item.due) : r.item.updatedAt);
  rows.sort((a, b) => RANK.get(a.kind)! - RANK.get(b.kind)! || since(a) - since(b));
  return { rows, counts, pipelines, active };
}
