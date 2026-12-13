import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Pipeline, TeamRef, WorkItem } from './pipelines.ts';
import { alsoText, healthOf, HEALTH_KINDS } from './workHealth.ts';

const DAY = 86_400_000;
const p = (id: string, archived = false): Pipeline => ({
  id, name: id, description: '', createdBy: 'boss', createdAt: 0, archived,
  stages: [
    { id: 's1', name: 'Design', team: { kind: 'group', id: 'g' }, checklist: [] },
    { id: 's2', name: 'Build', team: { kind: 'group', id: 'b' }, checklist: [] },
  ],
});
const item = (id: string, over: Partial<WorkItem> = {}): WorkItem => ({
  id, pipelineId: 'car', title: id, notes: '', stageId: 's1', state: 'active', assignee: 'ann',
  checks: {}, files: [], links: [], comments: [], timeline: [], createdBy: 'ann', createdAt: 0, updatedAt: 0, ...over,
});

test('the reasons have plain labels, each with a definition', () => {
  assert.deepEqual(HEALTH_KINDS.map((k) => k.label), ['Blocked', 'Overdue', 'Not accepted for 2+ days', 'Held up by another item', 'Nobody on it', 'Due in 3 days']);
  assert.ok(HEALTH_KINDS.every((k) => k.tip.endsWith('.')));
});

test('one row per item, its worst reason first, with friendly dates', () => {
  const now = 10 * DAY;
  const today = '1970-01-11';
  const items = [
    item('fine'),
    item('blocked', { blocked: { by: 'ann', reason: 'No steel', at: 8 * DAY }, due: '1970-01-08' }),
    item('late', { due: '1970-01-08' }),
    item('stuck', { handoff: { from: 's1', to: 's2', by: 'ann', note: '', at: 7 * DAY } }),
    item('fresh handoff', { handoff: { from: 's1', to: 's2', by: 'ann', note: '', at: 9.5 * DAY } }),
    item('after blocked', { waitsOn: ['blocked'] }),
    item('tight', { waitsOn: ['fine'], due: '1970-01-12' }),
    item('nobody', { assignee: undefined }),
    item('done', { state: 'done', due: '1970-01-01', assignee: undefined }),
    item('elsewhere', { pipelineId: 'old', due: '1970-01-01' }),
  ];
  const h = healthOf({ pipelines: [p('car'), p('old', true)], items, waiting: 0 }, now, today);
  assert.deepEqual(h.rows.map((r) => `${r.kind} ${r.item.id}`), [
    'blocked blocked',
    'overdue late',
    'stuck stuck',
    'atRisk after blocked',
    'atRisk tight',
    'unowned nobody',
  ]);
  assert.equal(new Set(h.rows.map((r) => r.item.id)).size, h.rows.length, 'each item once');
  assert.equal(h.rows[0].detail, 'Blocked for 2 days on Design: “No steel”');
  assert.deepEqual(h.rows[0].kinds, ['blocked', 'overdue']);
  assert.equal(alsoText(h.rows[0]), 'also overdue');
  assert.equal(alsoText(h.rows[1]), '');
  assert.equal(h.rows[1].detail, '3 days overdue (due Thu 8 Jan)');
  assert.equal(h.rows[2].detail, 'Not accepted for 3 days by Build');
  assert.equal(h.rows[3].detail, 'Needs “blocked” first, which is blocked');
  assert.equal(h.rows[4].detail, 'Due Mon 12 Jan and still needs another item first');
  assert.deepEqual(h.rows[4].kinds, ['atRisk', 'dueSoon']);
  assert.equal(h.rows[5].detail, 'Nobody on it in Design');
  assert.equal(JSON.stringify(h.rows.map((r) => r.details)).includes('1970-'), false, 'no raw dates');
  assert.equal(h.active, 8, 'archived pipelines and finished items don’t count');
  assert.equal(h.pipelines.length, 1);
  assert.equal(h.pipelines[0].flagged, 6);
  assert.deepEqual(h.counts, { blocked: 1, overdue: 2, stuck: 1, atRisk: 2, unowned: 1, dueSoon: 1 }, 'an item counts under each of its reasons');
});

test('"Nobody on it" leaves out handoffs, blocked items and the first day on a stage, and checks the team', () => {
  const now = 10 * DAY;
  const kinds = (it: WorkItem, onTeam?: (u: string, t: TeamRef) => boolean) => healthOf({ pipelines: [p('car')], items: [it], waiting: 0 }, now, '1970-01-11', { onTeam }).rows.flatMap((r) => r.kinds);
  assert.deepEqual(kinds(item('x', { assignee: undefined })), ['unowned']);
  assert.deepEqual(kinds(item('x', { assignee: undefined, handoff: { from: 's1', to: 's2', by: 'ann', note: '', at: 9.5 * DAY } })), [], 'waiting to be accepted');
  assert.deepEqual(kinds(item('x', { assignee: undefined, blocked: { by: 'ann', reason: 'x', at: 9.5 * DAY } })), ['blocked']);
  assert.deepEqual(kinds(item('x', { assignee: undefined, stageId: 's2', timeline: [{ kind: 'accepted', stageId: 's2', at: 9.5 * DAY, by: 'bo' }] })), [], 'less than a day into its stage');
  // Assigned, but to someone who isn't on the stage's team.
  const onTeam = (u: string, t: TeamRef) => u === 'bo' && t.id === 'b';
  assert.deepEqual(kinds(item('x', { stageId: 's2', assignee: 'ann' }), onTeam), ['unowned']);
  assert.deepEqual(kinds(item('x', { stageId: 's2', assignee: 'bo' }), onTeam), []);
});

test('an item needing something the reader can’t see is still held up when due soon', () => {
  const h = healthOf({ pipelines: [p('car')], items: [item('x', { waitsOn: ['hidden'], openDeps: 1, due: '1970-01-11' })], waiting: 0 }, 10 * DAY, '1970-01-11');
  assert.deepEqual(h.rows.map((r) => r.kinds), [['atRisk', 'dueSoon']]);
  assert.equal(h.rows[0].details[1], 'Due today');
});
