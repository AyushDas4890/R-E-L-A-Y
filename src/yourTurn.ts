// "Your turn": across every live pipeline, what your teams have to do now, in fixed sections. Each item shows
// in exactly one section, the first that matches, and empty sections are left out. Pure, so the page and its
// tests share it. See docs/specs/2026-12-pipelines-redesign.md, section 3.2.
import { stageOf, type Actor, type Pipeline, type PipelineState, type Stage, type TeamRef, type WorkItem } from './pipelines.ts';
import { enteredStageAt, itemState, overdue, sentBackOf, type SentBack } from './pipelineView.ts';

export type TurnSectionId = 'toAccept' | 'sentBack' | 'ready' | 'blocked' | 'working' | 'waitingOthers' | 'finished';
export interface TurnRow { pipeline: Pipeline; stage: Stage | undefined; item: WorkItem; sentBack?: SentBack }
// "12 more anyone can pick up in Intake": items on a stage owned by Everyone that aren't assigned to you.
export interface TurnMore { pipeline: Pipeline; stage: Stage; count: number }
export interface TurnSection { id: TurnSectionId; title: string; explainer: string; rows: TurnRow[]; more: TurnMore[] }

export interface YourTurnOptions {
  // For "Finished this week"; defaults to now.
  now?: number;
  // Whether a team is the default space (Everyone). Its stages list only what is assigned to you.
  isEveryone?: (team: TeamRef) => boolean;
  // The team lens: only this one of your teams.
  team?: TeamRef;
}

const SECTIONS: { id: TurnSectionId; title: string; explainer: string }[] = [
  { id: 'toAccept', title: 'To accept', explainer: 'Accept it to take it on, or send it back if something\'s missing.' },
  { id: 'sentBack', title: 'Sent back to your team', explainer: 'Another team sent these back with a reason. Fix what\'s missing, then hand them off again.' },
  { id: 'ready', title: 'Ready to hand off', explainer: 'Every check is done, so these can go to the next team.' },
  { id: 'blocked', title: 'Blocked', explainer: 'Stuck on something outside your team. Unblock them when they can go on.' },
  { id: 'working', title: 'Your team is working on', explainer: 'Work on your team\'s stages, late and long-waiting first.' },
  { id: 'waitingOthers', title: 'Waiting for others to accept', explainer: 'You handed these off. You can take one back until it\'s accepted.' },
  { id: 'finished', title: 'Finished this week', explainer: 'Items that went through your team\'s stages and finished in the last 7 days.' },
];

const WEEK = 7 * 86_400_000;
const same = (a: TeamRef, b: TeamRef) => a.kind === b.kind && a.id === b.id;

// Your teams that own a stage in a live pipeline, once each, for the team lens.
export function stageTeams(state: PipelineState, a: Actor): TeamRef[] {
  const out: TeamRef[] = [];
  for (const p of state.pipelines) {
    if (p.archived) continue;
    for (const s of p.stages) if (a.on(s.team) && !out.some((t) => same(t, s.team))) out.push(s.team);
  }
  return out;
}

export function yourTurn(state: PipelineState, a: Actor, today: string, opts: YourTurnOptions = {}): TurnSection[] {
  const now = opts.now ?? Date.now();
  // "Your turn" means your own teams' stages. Managing pipelines lets you act anywhere, but isn't a team.
  const mine = (team: TeamRef | undefined) => !!team && a.on(team) && (!opts.team || same(team, opts.team));
  const rows = new Map<TurnSectionId, TurnRow[]>(SECTIONS.map((s) => [s.id, []]));
  const more = new Map<string, TurnMore>();
  const live = new Map(state.pipelines.filter((p) => !p.archived).map((p) => [p.id, p]));

  for (const item of state.items) {
    const p = live.get(item.pipelineId);
    if (!p) continue;
    const stage = stageOf(p, item.stageId);
    const row: TurnRow = { pipeline: p, stage, item };
    const put = (id: TurnSectionId, extra: Partial<TurnRow> = {}) => rows.get(id)!.push({ ...row, ...extra });
    if (item.state === 'done') {
      if (finishedThrough(p, item, mine, now)) put('finished');
      continue;
    }
    const to = item.handoff ? stageOf(p, item.handoff.to) : undefined;
    const from = item.handoff ? stageOf(p, item.handoff.from) : undefined;
    if (item.handoff && mine(to?.team)) { put('toAccept'); continue; }
    const onStage = mine(stage?.team);
    const back = onStage ? sentBackOf(item, p) : null;
    if (back) { put('sentBack', { sentBack: back }); continue; }
    if (onStage && itemState(p, item, a).kind === 'ready') { put('ready'); continue; }
    if (onStage && item.blocked) { put('blocked'); continue; }
    if (onStage && !item.handoff) {
      // On a stage everyone owns, only what is yours shows; the rest is a count, so a new workspace isn't a flood.
      if (stage && opts.isEveryone?.(stage.team) && item.assignee !== a.id) {
        const key = `${p.id} ${stage.id}`;
        const m = more.get(key) ?? { pipeline: p, stage, count: 0 };
        m.count += 1;
        more.set(key, m);
      } else put('working');
      continue;
    }
    if (item.handoff && mine(from?.team)) put('waitingOthers');
  }

  const dueRank = (i: WorkItem) => (overdue(i, today) ? 0 : i.due === today ? 1 : 2);
  rows.get('toAccept')!.sort((x, y) => x.item.handoff!.at - y.item.handoff!.at);
  rows.get('sentBack')!.sort((x, y) => x.sentBack!.at - y.sentBack!.at);
  rows.get('ready')!.sort((x, y) => enteredStageAt(x.item) - enteredStageAt(y.item));
  rows.get('blocked')!.sort((x, y) => x.item.blocked!.at - y.item.blocked!.at);
  rows.get('working')!.sort((x, y) => dueRank(x.item) - dueRank(y.item) || enteredStageAt(x.item) - enteredStageAt(y.item));
  rows.get('waitingOthers')!.sort((x, y) => x.item.handoff!.at - y.item.handoff!.at);
  rows.get('finished')!.sort((x, y) => finishedAt(y.item) - finishedAt(x.item));

  return SECTIONS.map((s) => ({ ...s, rows: rows.get(s.id)!, more: s.id === 'working' ? [...more.values()] : [] }))
    .filter((s) => s.rows.length || s.more.length);
}

// The "Your turn" tab's badge: what is waiting on your team to act.
export const turnBadge = (sections: TurnSection[]): number =>
  sections.filter((s) => s.id === 'toAccept' || s.id === 'sentBack' || s.id === 'ready').reduce((n, s) => n + s.rows.length, 0);

const finishedAt = (item: WorkItem): number => [...item.timeline].reverse().find((e) => e.kind === 'finished')?.at ?? item.updatedAt;

// Finished in the last 7 days, after passing through one of your teams' stages.
function finishedThrough(p: Pipeline, item: WorkItem, mine: (t: TeamRef | undefined) => boolean, now: number): boolean {
  if (now - finishedAt(item) > WEEK) return false;
  const visited = new Set<string>([item.stageId]);
  for (const e of item.timeline) {
    if (e.kind === 'created' || e.kind === 'accepted' || e.kind === 'moved') visited.add(e.stageId);
    else if (e.kind === 'handoff') visited.add(e.from);
  }
  return [...visited].some((id) => mine(stageOf(p, id)?.team));
}
