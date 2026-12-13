// Setting up a pipeline, worked out without React: who is on each team (and how many), the team choices with
// counts, and the problems a set-up has (a stage with no team, a team with nobody in it, every stage owned by
// everyone). The same checks run on a draft in the set-up dialog and on live pipelines in Needs attention.
// See docs/specs/2026-12-pipelines-redesign.md, sections 3.7 and 3.8.
import type { Snapshot } from './types.ts';
import type { Pipeline, Stage, TeamRef } from './pipelines.ts';
import { teamFromValue, teamName } from './pipelineView.ts';

export type TeamCtx = Pick<Snapshot, 'users' | 'groups' | 'teamspaces'>;

const defaultSpace = (s: Pick<Snapshot, 'teamspaces'>) => s.teamspaces.find((t) => t.kind === 'default');

// The default space: every member of the workspace. It is shown as "Everyone".
export const isEveryone = (team: TeamRef, s: Pick<Snapshot, 'teamspaces'>): boolean =>
  team.kind === 'space' && s.teamspaces.some((t) => t.id === team.id && t.kind === 'default');

export const teamLabel = (team: TeamRef, s: Pick<Snapshot, 'groups' | 'teamspaces'>): string => (isEveryone(team, s) ? 'Everyone' : teamName(team, s));

// The people on a team who can act for it: active people who aren't bots. The default space leaves out guests,
// the way the server does.
export function teamMembers(team: TeamRef, s: TeamCtx): string[] {
  const real = (id: string) => { const u = s.users[id]; return !!u && !u.inactive && !u.bot; };
  if (team.kind === 'group') return (s.groups.find((g) => g.id === team.id)?.members ?? []).filter(real);
  const space = s.teamspaces.find((t) => t.id === team.id);
  if (!space) return [];
  if (space.kind === 'default') return Object.keys(s.users).filter((id) => real(id) && s.users[id].role !== 'guest');
  return Object.keys(space.members).filter(real);
}

export const memberCount = (team: TeamRef, s: TeamCtx): number => teamMembers(team, s).length;
export const peopleText = (n: number): string => `${n} ${n === 1 ? 'person' : 'people'}`;

// Whether one person is on a team, from the snapshot (for anyone, not only the viewer).
export const onTeam = (s: TeamCtx) => (userId: string, team: TeamRef): boolean => teamMembers(team, s).includes(userId);

// The team picker's choices: user groups, then spaces, then Everyone, each with how many people it has.
export type TeamChoice = { value: string; label: string };
export type TeamChoiceItem = TeamChoice | { type: 'section'; title: string; options: TeamChoice[] };
export function teamChoices(s: TeamCtx): TeamChoiceItem[] {
  const out: TeamChoiceItem[] = [];
  const groups = s.groups.map((g) => ({ value: `group:${g.id}`, label: `${g.name} · ${peopleText(memberCount({ kind: 'group', id: g.id }, s))}` }));
  const spaces = s.teamspaces.filter((t) => t.kind !== 'default').map((t) => ({ value: `space:${t.id}`, label: `${t.name} · ${peopleText(memberCount({ kind: 'space', id: t.id }, s))}` }));
  if (groups.length) out.push({ type: 'section', title: 'Groups: people picked by an admin', options: groups });
  if (spaces.length) out.push({ type: 'section', title: 'Spaces: everyone in the space', options: spaces });
  const all = defaultSpace(s);
  if (all) out.push({ value: `space:${all.id}`, label: `Everyone in the workspace (${peopleText(memberCount({ kind: 'space', id: all.id }, s))})` });
  return out;
}

// --- Problems ---

// blocking: can't be saved. tick: can be saved once someone ticks "Use Everyone anyway". advisory: a warning.
export type ProblemLevel = 'blocking' | 'tick' | 'advisory';
export type DraftProblemCode = 'noTeam' | 'emptyTeam' | 'allEveryone' | 'sameTeamNext' | 'everyoneStage';
// `stage` is the index of the stage it is about, or null for the whole pipeline.
export interface DraftProblem { level: ProblemLevel; code: DraftProblemCode; stage: number | null; text: string }
// A stage's team in a draft: a TeamRef, a picker value ("group:id"), or nothing picked yet.
export interface SetupDraft { stages: { name: string; team: TeamRef | string | null | undefined }[] }

export type LiveProblemCode = 'emptyTeam' | 'goneTeam';
export interface LiveProblem { pipeline: Pipeline; stage: Stage; code: LiveProblemCode; text: string }

const refOf = (t: TeamRef | string | null | undefined): TeamRef | null => (typeof t === 'string' ? teamFromValue(t) : t ?? null);
const sameTeam = (a: TeamRef, b: TeamRef) => a.kind === b.kind && a.id === b.id;
const exists = (t: TeamRef, s: TeamCtx) => (t.kind === 'group' ? s.groups.some((g) => g.id === t.id) : s.teamspaces.some((x) => x.id === t.id));

// A draft in the set-up dialog: every problem, in stage order, the whole-pipeline one last.
export function setupProblems(draft: SetupDraft, s: TeamCtx): DraftProblem[];
// Live pipelines, for Needs attention: only what stops work, a stage nobody can accept work into.
export function setupProblems(pipelines: Pipeline[], s: TeamCtx): LiveProblem[];
export function setupProblems(x: SetupDraft | Pipeline[], s: TeamCtx): DraftProblem[] | LiveProblem[] {
  return Array.isArray(x) ? liveProblems(x, s) : draftProblems(x, s);
}

function draftProblems(draft: SetupDraft, s: TeamCtx): DraftProblem[] {
  const out: DraftProblem[] = [];
  const name = (i: number) => draft.stages[i].name.trim() || `Stage ${i + 1}`;
  const teams = draft.stages.map((st) => { const t = refOf(st.team); return t && exists(t, s) ? t : null; });
  teams.forEach((t, i) => {
    if (!t) out.push({ level: 'blocking', code: 'noTeam', stage: i, text: `Pick a team for ${name(i)}.` });
    else if (!memberCount(t, s)) out.push({ level: 'blocking', code: 'emptyTeam', stage: i, text: `${teamLabel(t, s)} has no active members. Nobody could accept work in ${name(i)}.` });
  });
  const allEveryone = teams.length > 0 && teams.every((t) => !!t && isEveryone(t, s));
  if (!allEveryone) {
    teams.forEach((t, i) => {
      const next = teams[i + 1];
      if (t && next && sameTeam(t, next)) {
        out.push({ level: 'advisory', code: 'sameTeamNext', stage: i, text: `${teamLabel(t, s)} also owns the next stage, so they'd hand off to themselves. Merge the stages, or pick another team.` });
      }
      if (t && isEveryone(t, s)) out.push({ level: 'advisory', code: 'everyoneStage', stage: i, text: `Everyone in the workspace can work on ${name(i)}. A stage usually belongs to one team.` });
    });
  } else {
    out.push({ level: 'tick', code: 'allEveryone', stage: null, text: 'Every stage belongs to everyone, so every member will see \'your turn\' on every stage.' });
  }
  return out;
}

function liveProblems(pipelines: Pipeline[], s: TeamCtx): LiveProblem[] {
  const out: LiveProblem[] = [];
  for (const p of pipelines) {
    if (p.archived) continue;
    for (const stage of p.stages) {
      const t = stage.team;
      // A space missing from the snapshot may only be one this person can't see, so it isn't reported.
      if (t.kind === 'group' && !s.groups.some((g) => g.id === t.id)) {
        out.push({ pipeline: p, stage, code: 'goneTeam', text: `The team for ${stage.name} no longer exists, so nobody can accept work in it.` });
      } else if (exists(t, s) && !memberCount(t, s)) {
        out.push({ pipeline: p, stage, code: 'emptyTeam', text: `${teamLabel(t, s)} has no active members, so nobody can accept work in ${stage.name}.` });
      }
    }
  }
  return out;
}

// Whether a draft can be saved: nothing blocking, and "Use Everyone anyway" ticked when it has to be.
export const canSave = (problems: DraftProblem[], everyoneOk: boolean): boolean =>
  !problems.some((x) => x.level === 'blocking') && (everyoneOk || !problems.some((x) => x.level === 'tick'));
