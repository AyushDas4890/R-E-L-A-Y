// Ready-made whiteboards. Each builds plain shapes around (0, 0); the board places them where there is room. The ones
// whose words match the board's title are offered first.
import { make, type NewId } from './boardLayout.ts';
import { layoutMind } from './mindmap.ts';
import type { Color, Shape } from './whiteboard.ts';

export interface BoardTemplate {
  id: string;
  name: string;
  description: string;
  // Words in a board's title that call for it.
  words: string[];
  build: (newId: NewId) => Shape[];
}

const note = (newId: NewId, text: string, x: number, y: number, fill: Color, over: Partial<Shape> = {}) => make('sticky', newId, { text, x, y, fill, ...over });
const title = (newId: NewId, text: string, x: number, y: number, w = 640) => make('text', newId, { text, x, y, w, h: 48, font: 'heading', size: 'l' });

// Sections in a row, each with a first note that says what goes there.
function columns(newId: NewId, heading: string, cols: { name: string; hint: string; fill: Color }[], w = 300, h = 520): Shape[] {
  return [
    title(newId, heading, 0, -80, cols.length * (w + 32) - 32),
    ...cols.flatMap((c, i) => [
      make('section', newId, { text: c.name, x: i * (w + 32), y: 0, w, h, fill: c.fill }),
      note(newId, c.hint, i * (w + 32) + 50, 72, c.fill),
    ]),
  ];
}

// Four sections, two by two.
function quarters(newId: NewId, heading: string, cells: { name: string; hint: string; fill: Color }[]): Shape[] {
  return [
    title(newId, heading, 0, -80, 960),
    ...cells.flatMap((c, i) => {
      const x = (i % 2) * 496;
      const y = Math.floor(i / 2) * 376;
      return [make('section', newId, { text: c.name, x, y, w: 480, h: 360, fill: c.fill }), note(newId, c.hint, x + 24, y + 72, c.fill)];
    }),
  ];
}

const arrow = (newId: NewId, from: Shape, to: Shape, text = ''): Shape => make('arrow', newId, { from: { shape: from.id, x: from.x, y: from.y }, to: { shape: to.id, x: to.x, y: to.y }, text, elbow: true, size: 's' });

export const BOARD_TEMPLATES: BoardTemplate[] = [
  {
    id: 'brainstorm', name: 'Brainstorm', description: 'One question, room for ideas, and a place for the best ones.', words: ['brainstorm', 'ideas', 'idea', 'ideation', 'workshop', 'naming', 'concept'],
    build: (n) => [
      title(n, 'What are we trying to solve?', 0, -80, 960),
      make('section', n, { text: 'Ideas', x: 0, y: 0, w: 960, h: 560, fill: 'yellow' }),
      ...['One idea per note', 'Build on each other’s', 'Judge later'].map((t, i) => note(n, t, 24 + i * 224, 72, 'yellow')),
      make('section', n, { text: 'Worth trying', x: 992, y: 0, w: 480, h: 560, fill: 'green' }),
    ],
  },
  {
    id: 'mindmap', name: 'Mind map', description: 'A topic with branches. Tab adds an idea, Enter one beside it.', words: ['mind', 'map', 'mindmap', 'topic', 'outline', 'research', 'study'],
    build: (n) => {
      const root = make('mind', n, { text: 'Main topic', w: 200, h: 60, fill: 'violet', bold: true });
      const kids = ['Branch one', 'Branch two', 'Branch three', 'Branch four'].map((text, i) => make('mind', n, { text, parent: root.id, x: i % 2 ? -400 : 400, y: i, z: i + 1, stroke: (['blue', 'green', 'orange', 'pink'] as Color[])[i] }));
      const all = [root, ...kids];
      const at = layoutMind(Object.fromEntries(all.map((s) => [s.id, s])), root.id);
      return all.map((s) => ({ ...s, ...at[s.id] }));
    },
  },
  {
    id: 'flowchart', name: 'Flowchart', description: 'Start, steps and a decision with two ways out.', words: ['flow', 'flowchart', 'process', 'workflow', 'steps', 'approval', 'onboarding', 'pipeline'],
    build: (n) => {
      const start = make('ellipse', n, { text: 'Start', x: 0, y: 0, w: 180, h: 90, fill: 'green' });
      const step = make('rect', n, { text: 'First step', x: 0, y: 160, w: 180, h: 100, fill: 'blue' });
      const ask = make('diamond', n, { text: 'All good?', x: -10, y: 330, w: 200, h: 160, fill: 'yellow' });
      const fix = make('rect', n, { text: 'Fix it', x: 320, y: 360, w: 180, h: 100, fill: 'red' });
      const end = make('ellipse', n, { text: 'Done', x: 0, y: 570, w: 180, h: 90, fill: 'green' });
      return [start, step, ask, fix, end, arrow(n, start, step), arrow(n, step, ask), arrow(n, ask, end, 'Yes'), arrow(n, ask, fix, 'No'), arrow(n, fix, step)];
    },
  },
  {
    id: 'retro', name: 'Retrospective', description: 'What went well, what didn’t, and what to do about it.', words: ['retro', 'retrospective', 'sprint', 'review', 'postmortem', 'lessons'],
    build: (n) => columns(n, 'Retrospective', [
      { name: 'Went well', hint: 'What should we keep doing?', fill: 'green' }, { name: 'Could be better', hint: 'What slowed us down?', fill: 'orange' },
      { name: 'Ideas', hint: 'What could we try?', fill: 'violet' }, { name: 'Actions', hint: 'Who does what by when? Turn these into tasks.', fill: 'blue' },
    ]),
  },
  {
    id: 'kickoff', name: 'Project kickoff', description: 'Goal, people, scope, risks and first steps.', words: ['kickoff', 'project', 'launch', 'plan', 'planning', 'roadmap', 'release'],
    build: (n) => columns(n, 'Project kickoff', [
      { name: 'Goal', hint: 'What is true when this is done?', fill: 'yellow' }, { name: 'People', hint: 'Who decides, who does, who should know?', fill: 'pink' },
      { name: 'Scope', hint: 'What is in, and what is not?', fill: 'blue' }, { name: 'Risks', hint: 'What could stop us?', fill: 'red' }, { name: 'First steps', hint: 'What happens this week?', fill: 'green' },
    ]),
  },
  {
    id: 'swot', name: 'SWOT', description: 'Strengths, weaknesses, opportunities and threats.', words: ['swot', 'strategy', 'market', 'competitor', 'competitors', 'business', 'analysis'],
    build: (n) => quarters(n, 'SWOT', [
      { name: 'Strengths', hint: 'What do we do well?', fill: 'green' }, { name: 'Weaknesses', hint: 'Where do we fall short?', fill: 'orange' },
      { name: 'Opportunities', hint: 'What could we use?', fill: 'blue' }, { name: 'Threats', hint: 'What could hurt us?', fill: 'red' },
    ]),
  },
  {
    id: 'priorities', name: 'Priorities', description: 'Sort work by how urgent and how important it is.', words: ['priority', 'priorities', 'prioritise', 'prioritize', 'eisenhower', 'matrix', 'backlog', 'triage', 'week', 'weekly'],
    build: (n) => quarters(n, 'Priorities', [
      { name: 'Urgent and important', hint: 'Do now', fill: 'red' }, { name: 'Important, not urgent', hint: 'Plan a time', fill: 'blue' },
      { name: 'Urgent, not important', hint: 'Hand over', fill: 'orange' }, { name: 'Neither', hint: 'Drop', fill: 'gray' },
    ]),
  },
  {
    id: 'journey', name: 'Customer journey', description: 'What people do, think and feel at each step.', words: ['journey', 'customer', 'user', 'ux', 'experience', 'persona', 'story'],
    build: (n) => {
      const steps = ['Finds us', 'Tries it', 'Signs up', 'Comes back'];
      const rows: [string, Color][] = [['Does', 'blue'], ['Thinks', 'yellow'], ['Feels', 'pink'], ['We could', 'green']];
      return [
        title(n, 'Customer journey', 0, -80),
        ...steps.map((text, i) => make('rect', n, { text, x: 140 + i * 224, y: 0, w: 200, h: 64, fill: 'black', bold: true })),
        ...rows.flatMap(([text, fill], r) => [
          make('text', n, { text, x: 0, y: 160 + r * 224, w: 120, bold: true }),
          ...steps.map((_, i) => note(n, '', 140 + i * 224, 88 + r * 224, fill)),
        ]),
      ];
    },
  },
  {
    id: 'meeting', name: 'Meeting', description: 'Agenda, notes, decisions and who does what.', words: ['meeting', 'agenda', 'standup', 'sync', '1:1', 'call'],
    build: (n) => columns(n, 'Meeting', [
      { name: 'Agenda', hint: 'What do we need to talk about?', fill: 'blue' }, { name: 'Notes', hint: 'What was said?', fill: 'yellow' },
      { name: 'Decisions', hint: 'What did we agree on?', fill: 'violet' }, { name: 'Actions', hint: 'Who does what by when?', fill: 'green' },
    ]),
  },
];

const wordsOf = (s: string): string[] => s.toLowerCase().match(/[\p{L}\p{N}:]+/gu) ?? [];

// The templates, best match for a title first. `fits` says how many of them the title calls for.
export function templatesFor(boardTitle: string): { list: BoardTemplate[]; fits: number } {
  const said = new Set(wordsOf(boardTitle));
  const score = (t: BoardTemplate) => t.words.filter((w) => said.has(w)).length;
  const list = [...BOARD_TEMPLATES].sort((a, b) => score(b) - score(a));
  return { list, fits: list.filter((t) => score(t) > 0).length };
}

// A template ready to put on the board: its corner at `at`, over what is there.
export function fromTemplate(t: BoardTemplate, at: { x: number; y: number }, z: number, newId: NewId): Shape[] {
  const list = t.build(newId);
  const solid = list.filter((s) => s.kind !== 'arrow');
  const x = Math.min(...solid.map((s) => s.x));
  const y = Math.min(...solid.map((s) => s.y));
  return list.map((s, i) => ({ ...s, x: s.x - x + at.x, y: s.y - y + at.y, z: z + i + 1 }));
}

export const templateSize = (t: BoardTemplate): { w: number; h: number } => {
  let n = 0;
  const solid = t.build(() => `t${(n += 1)}`).filter((s) => s.kind !== 'arrow');
  const x = Math.min(...solid.map((s) => s.x));
  const y = Math.min(...solid.map((s) => s.y));
  return { w: Math.max(...solid.map((s) => s.x + s.w)) - x, h: Math.max(...solid.map((s) => s.y + s.h)) - y };
};
