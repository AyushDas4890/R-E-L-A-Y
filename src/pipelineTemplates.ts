// Ready-made pipelines, so setting one up is a pick rather than a blank form: common lines of work with stages
// and checklists. Each stage goes to the team whose name matches it (a "Design" space for a Design stage),
// otherwise to the first team, and everything stays editable before it is created.
export interface PipelineTemplate { id: string; name: string; description: string; stages: { name: string; checklist: string[]; team?: string[] }[] }

export const PIPELINE_TEMPLATES: PipelineTemplate[] = [
  {
    id: 'product', name: 'Product delivery', description: 'From design to release, with QA before anything ships.',
    stages: [
      { name: 'Design', checklist: ['Specs written', 'Design reviewed'] },
      { name: 'Development', checklist: ['Built', 'Code reviewed'], team: ['engineering', 'dev'] },
      { name: 'QA', checklist: ['Tested', 'Bugs fixed'], team: ['quality'] },
      { name: 'Release', checklist: ['Release notes', 'Shipped'] },
    ],
  },
  {
    id: 'content', name: 'Content', description: 'Briefs become published pieces, with a review in between.',
    stages: [
      { name: 'Brief', checklist: ['Audience and goal agreed'], team: ['marketing'] },
      { name: 'Draft', checklist: ['First draft'], team: ['marketing', 'content'] },
      { name: 'Review', checklist: ['Facts checked', 'Approved'] },
      { name: 'Publish', checklist: ['Scheduled', 'Shared'], team: ['marketing'] },
    ],
  },
  {
    id: 'sales', name: 'Sales to onboarding', description: 'A closed deal handed to the people who set the customer up.',
    stages: [
      { name: 'Closed deal', checklist: ['Contract signed', 'Handoff notes'], team: ['sales'] },
      { name: 'Kickoff', checklist: ['Kickoff call held'], team: ['success', 'customer success', 'onboarding'] },
      { name: 'Setup', checklist: ['Accounts created', 'Data imported'], team: ['operations', 'ops', 'support'] },
      { name: 'Live', checklist: ['Customer confirmed'], team: ['success', 'customer success'] },
    ],
  },
  {
    id: 'hiring', name: 'Hiring', description: 'From the role being opened to the new person’s first week.',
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

// The team for a stage: one named like the stage or one of its hints, then one whose name contains those words
// (or is contained in them); otherwise the first team.
export function teamFor(stage: PipelineTemplate['stages'][number], options: TeamOption[]): string {
  const names = [stage.name, ...(stage.team ?? [])].map(words);
  const exact = options.find((o) => names.some((n) => same(n, words(o.label))));
  const close = exact ?? options.find((o) => names.some((n) => within(n, words(o.label)) || within(words(o.label), n)));
  return (close ?? options[0])?.value ?? '';
}

export function draftFrom(t: PipelineTemplate, options: TeamOption[]): StageDraft[] {
  return t.stages.map((s) => ({ name: s.name, team: teamFor(s, options), checklist: s.checklist.join(', ') }));
}
