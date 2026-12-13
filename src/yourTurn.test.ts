import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Actor, Pipeline, TeamRef, WorkItem } from './pipelines.ts';
import { stageTeams, turnBadge, yourTurn } from './yourTurn.ts';

const DAY = 86_400_000;
const g = (id: string): TeamRef => ({ kind: 'group', id });
const car: Pipeline = {
  id: 'car', name: 'Car', description: '', createdBy: 'boss', createdAt: 0,
  stages: [
    { id: 'design', name: 'Design', team: g('design'), checklist: ['Specs'] },
    { id: 'build', name: 'Build', team: g('build'), checklist: [] },
    { id: 'qa', name: 'QA', team: g('qa'), checklist: [] },
  ],
};
const intake: Pipeline = {
  id: 'in', name: 'Requests', description: '', createdBy: 'boss', createdAt: 0,
  stages: [
    { id: 'intake', name: 'Intake', team: { kind: 'space', id: 'general' }, checklist: ['Triage'] },
    { id: 'fix', name: 'Fix', team: g('build'), checklist: [] },
  ],
};
const item = (id: string, over: Partial<WorkItem> = {}): WorkItem => ({
  id, pipelineId: 'car', title: id, notes: '', stageId: 'build', state: 'active', checks: {}, files: [], links: [], comments: [],
  timeline: [], createdBy: 'ann', createdAt: 0, updatedAt: 0, ...over,
});
const actor = (id: string, teams: TeamRef[], manages = false): Actor => ({ id, on: (t) => teams.some((x) => x.kind === t.kind && x.id === t.id), manages, uploads: true });
const bo = actor('bo', [g('build'), { kind: 'space', id: 'general' }]);
const isEveryone = (t: TeamRef) => t.kind === 'space' && t.id === 'general';
const today = '1970-01-11';
const now = 10 * DAY;
const handoff = (from: string, to: string, at = 1) => ({ from, to, by: 'ann', note: 'Specs inside', at });

const items = [
  item('accept', { stageId: 'design', handoff: handoff('design', 'build') }),
  item('back', { timeline: [{ kind: 'handoff', from: 'build', to: 'qa', note: '', at: 1, by: 'bo' }, { kind: 'returned', stageId: 'build', note: 'Missing torque values', at: 2, by: 'quinn' }] }),
  item('ready'),
  item('blocked', { blocked: { by: 'bo', reason: 'Waiting on paint', at: 1 }, checks: { build: [{ text: 'x', done: false }] } }),
  item('working', { checks: { build: [{ text: 'Built', done: false }] } }),
  item('late', { checks: { build: [{ text: 'Built', done: false }] }, due: '1970-01-05' }),
  item('sent', { handoff: handoff('build', 'qa') }),
  item('finished', { stageId: 'qa', state: 'done', timeline: [{ kind: 'accepted', stageId: 'build', at: 5 * DAY, by: 'bo' }, { kind: 'finished', at: 9 * DAY, by: 'quinn' }] }),
  item('long ago', { stageId: 'qa', state: 'done', timeline: [{ kind: 'accepted', stageId: 'build', at: 0, by: 'bo' }, { kind: 'finished', at: 1 * DAY, by: 'quinn' }] }),
  item('elsewhere', { stageId: 'qa', checks: {} }),
  item('mine on intake', { pipelineId: 'in', stageId: 'intake', assignee: 'bo' }),
  ...['a', 'b', 'c'].map((x) => item(`anyone ${x}`, { pipelineId: 'in', stageId: 'intake' })),
];
const state = { pipelines: [car, intake], items, waiting: 0 };
const ids = (s: ReturnType<typeof yourTurn>) => Object.fromEntries(s.map((x) => [x.id, x.rows.map((r) => r.item.id)]));

test('each section holds what your teams have to do, in a fixed order', () => {
  const s = yourTurn(state, bo, today, { now, isEveryone });
  assert.deepEqual(s.map((x) => x.title), ['To accept', 'Sent back to your team', 'Ready to hand off', 'Blocked', 'Your team is working on', 'Waiting for others to accept', 'Finished this week']);
  assert.deepEqual(ids(s), {
    toAccept: ['accept'],
    sentBack: ['back'],
    ready: ['ready'],
    blocked: ['blocked'],
    working: ['late', 'working', 'mine on intake'],
    waitingOthers: ['sent'],
    finished: ['finished'],
  });
  assert.equal(s[0].explainer, 'Accept it to take it on, or send it back if something\'s missing.');
  assert.deepEqual(s[1].rows[0].sentBack, { by: 'quinn', note: 'Missing torque values', at: 2, stageName: 'QA' });
  assert.equal(turnBadge(s), 3, 'to accept, sent back and ready');
});

test('an item that fits two sections shows only in the first', () => {
  const both = item('both', { blocked: { by: 'bo', reason: 'x', at: 1 }, timeline: [{ kind: 'handoff', from: 'build', to: 'qa', note: '', at: 1, by: 'bo' }, { kind: 'returned', stageId: 'build', note: 'Why', at: 2, by: 'quinn' }] });
  const s = yourTurn({ ...state, items: [both] }, bo, today, { now });
  assert.deepEqual(ids(s), { sentBack: ['both'] });
  // Handed between two of my own teams: mine to accept, not "waiting for others".
  const twoTeams = actor('bo', [g('build'), g('qa')]);
  assert.deepEqual(ids(yourTurn({ ...state, items: [item('own', { handoff: handoff('build', 'qa') })] }, twoTeams, today, { now })), { toAccept: ['own'] });
});

test('on a stage everyone owns, only your items are listed, and the rest is a count', () => {
  const s = yourTurn(state, bo, today, { now, isEveryone });
  const working = s.find((x) => x.id === 'working')!;
  assert.ok(working.rows.some((r) => r.item.id === 'mine on intake'));
  assert.equal(working.rows.some((r) => r.item.id.startsWith('anyone')), false);
  assert.deepEqual(working.more.map((m) => [m.pipeline.id, m.stage.name, m.count]), [['in', 'Intake', 3]]);
  // Without knowing which team is Everyone, nothing is folded away.
  assert.equal(yourTurn(state, bo, today, { now }).find((x) => x.id === 'working')!.rows.length, 6);
});

test('the team lens narrows to one of your teams; a manager on no team gets nothing', () => {
  assert.deepEqual(stageTeams(state, bo), [g('build'), { kind: 'space', id: 'general' }]);
  const lens = yourTurn(state, bo, today, { now, isEveryone, team: { kind: 'space', id: 'general' } });
  assert.deepEqual(ids(lens), { working: ['mine on intake'] });
  assert.deepEqual(yourTurn(state, actor('boss', [], true), today, { now }), []);
  assert.deepEqual(yourTurn({ ...state, pipelines: [{ ...car, archived: true }, { ...intake, archived: true }] }, bo, today, { now }), [], 'archived pipelines are left out');
});
