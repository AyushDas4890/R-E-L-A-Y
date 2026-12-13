// Ready-made pipelines, so setting one up is a pick rather than a blank form: common lines of work with stages
// and checklists. Each stage goes to the team whose name matches it (a "Design" space for a Design stage); the
// current dialog falls back to the first team (`teamFor`), the redesigned one asks for a pick (`matchTeam`).
// Everything stays editable before it is created.
// `why`: one line on when to pick it, shown in set-up next to the stage strip.
export interface PipelineTemplate { id: string; name: string; description: string; why: string; stages: { name: string; checklist: string[]; team?: string[] }[] }

export const PIPELINE_TEMPLATES: PipelineTemplate[] = [
  {
    id: 'product', name: 'Product delivery', description: 'From design to release, with QA before anything ships.',
    why: 'For things your teams design, build and test before anyone gets them.',
    stages: [
      { name: 'Design', checklist: ['Specs written', 'Design reviewed'] },
      { name: 'Development', checklist: ['Built', 'Code reviewed'], team: ['engineering', 'dev'] },
      { name: 'QA', checklist: ['Tested', 'Bugs fixed'], team: ['quality'] },
      { name: 'Release', checklist: ['Release notes', 'Shipped'] },
    ],
  },
  {
    id: 'content', name: 'Content', description: 'Briefs become published pieces, with a review in between.',
    why: 'For posts, guides and campaigns that someone checks before they go out.',
    stages: [
      { name: 'Brief', checklist: ['Audience and goal agreed'], team: ['marketing'] },
      { name: 'Draft', checklist: ['First draft'], team: ['marketing', 'content'] },
      { name: 'Review', checklist: ['Facts checked', 'Approved'] },
      { name: 'Publish', checklist: ['Scheduled', 'Shared'], team: ['marketing'] },
    ],
  },
  {
    id: 'sales', name: 'Sales to onboarding', description: 'A closed deal handed to the people who set the customer up.',
    why: 'For new customers, so nothing said in the sale is lost before they go live.',
    stages: [
      { name: 'Closed deal', checklist: ['Contract signed', 'Handoff notes'], team: ['sales'] },
      { name: 'Kickoff', checklist: ['Kickoff call held'], team: ['success', 'customer success', 'onboarding'] },
      { name: 'Setup', checklist: ['Accounts created', 'Data imported'], team: ['operations', 'ops', 'support'] },
      { name: 'Live', checklist: ['Customer confirmed'], team: ['success', 'customer success'] },
    ],
  },
  {
    id: 'hiring', name: 'Hiring', description: 'From the role being opened to the new person’s first week.',
    why: 'For each open role, from the job post to the new person’s first week.',
    stages: [
      { name: 'Sourcing', checklist: ['Role described', 'Posted'], team: ['people', 'hr', 'recruiting'] },
      { name: 'Interviews', checklist: ['Interviews done', 'Feedback in'] },
      { name: 'Offer', checklist: ['Offer approved', 'Offer accepted'], team: ['people', 'hr'] },
      { name: 'Onboarding', checklist: ['Accounts ready', 'Buddy assigned'], team: ['people', 'hr', 'operations'] },
    ],
  },
];

export interface TeamOption { value: string; label: string }
export interface StageDraft { name: string; team: string; checklist: string }

// Words of a name, without the "(space)" or "(group)" the team picker adds.
const words = (s: string) => s.toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
const same = (a: string[], b: string[]) => a.length === b.length && a.every((w, i) => w === b[i]);
const within = (a: string[], b: string[]) => a.length > 0 && a.every((w) => b.includes(w));

// The team named like a stage: one named like the stage or one of its hints, then one whose name contains those
// words (or is contained in them). '' when none matches, so set-up asks for a pick instead of guessing.
export function matchTeam(stage: PipelineTemplate['stages'][number], options: TeamOption[]): string {
  const names = [stage.name, ...(stage.team ?? [])].map(words);
  const exact = options.find((o) => names.some((n) => same(n, words(o.label))));
  const close = exact ?? options.find((o) => names.some((n) => within(n, words(o.label)) || within(words(o.label), n)));
  return close?.value ?? '';
}

// The current set-up dialog's choice: the matched team, otherwise the first team.
export function teamFor(stage: PipelineTemplate['stages'][number], options: TeamOption[]): string {
  return matchTeam(stage, options) || (options[0]?.value ?? '');
}

// A template's stages for the redesigned set-up: the matched team or '' (with whether it matched), and the
// checklist one check per entry, so a check can hold a comma.
export interface TemplateStage { name: string; team: string; matched: boolean; checklist: string[] }
export function templateStages(t: PipelineTemplate, options: TeamOption[]): TemplateStage[] {
  return t.stages.map((s) => { const team = matchTeam(s, options); return { name: s.name, team, matched: !!team, checklist: [...s.checklist] }; });
}

export function draftFrom(t: PipelineTemplate, options: TeamOption[]): StageDraft[] {
  return t.stages.map((s) => ({ name: s.name, team: teamFor(s, options), checklist: s.checklist.join(', ') }));
}
