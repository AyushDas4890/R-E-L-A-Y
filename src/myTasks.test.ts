import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bucketOf, groupTasks, myTasks, urgentCount, type MyTasksInput } from './myTasks.ts';

const input = (): MyTasksInput => ({
  me: 'ann',
  rows: [{ dbId: 'db', dbTitle: 'Tasks', rowId: 'r1', title: 'Write copy', due: '2026-12-10', done: { prop: 'st', value: 'done' } }],
  lists: {
    launch: [
      { id: 'l1', title: 'QA pass', done: false, assignee: 'ann', due: '2026-12-14', status: 'todo' },
      { id: 'l2', title: 'Old', done: true, assignee: 'ann', due: '', status: 'done' },
      { id: 'l3', title: 'Not mine', done: false, assignee: 'bob', due: '', status: 'todo' },
    ],
    gone: [{ id: 'l4', title: 'Lost channel', done: false, assignee: 'ann', due: '', status: 'todo' }],
  },
  channels: { launch: { id: 'launch', name: 'launch', kind: 'public' } as never },
  pipelines: {
    pipelines: [{ id: 'p', name: 'Hiring', archived: false, stages: [{ id: 'offer', name: 'Offer' }] } as never, { id: 'old', name: 'Old', archived: true } as never],
    items: [
      { id: 'i1', pipelineId: 'p', title: 'Offer letter', state: 'active', assignee: 'ann', due: '2026-12-30', stageId: 'offer' } as never,
      { id: 'i2', pipelineId: 'old', title: 'Archived', state: 'active', assignee: 'ann' } as never,
      { id: 'i3', pipelineId: 'p', title: 'Finished', state: 'done', assignee: 'ann' } as never,
    ],
    waiting: 0,
  },
  decisions: [
    { id: 'd1', title: 'Pick a vendor', status: 'open', owner: 'ann', due: '2026-12-16' } as never,
    { id: 'd2', title: 'Closed', status: 'done', owner: 'ann' } as never,
  ],
});

test('gathers what is assigned to me from every source, and leaves out done, archived and other people’s work', () => {
  const titles = myTasks(input()).map((t) => `${t.target.kind}:${t.title}`).sort();
  assert.deepEqual(titles, ['decision:Pick a vendor', 'item:Offer letter', 'list:QA pass', 'row:Write copy']);
  const list = myTasks(input()).find((t) => t.target.kind === 'list')!;
  assert.equal(list.where, '#launch');
  assert.equal(myTasks(input()).find((t) => t.target.kind === 'item')!.where, 'Hiring · Offer', 'a pipeline item says its pipeline and stage');
});

test('groups by due date, soonest first', () => {
  const today = '2026-12-14';
  assert.equal(bucketOf('2026-12-13', today), 'overdue');
  assert.equal(bucketOf('2026-12-14', today), 'today');
  assert.equal(bucketOf('2026-12-21', today), 'week');
  assert.equal(bucketOf('2026-12-22', today), 'later');
  assert.equal(bucketOf(undefined, today), 'none');
  const groups = groupTasks(myTasks(input()), today);
  assert.deepEqual(groups.map((g) => [g.id, g.tasks.map((t) => t.title)]), [
    ['overdue', ['Write copy']], ['today', ['QA pass']], ['week', ['Pick a vendor']], ['later', ['Offer letter']],
  ]);
  assert.equal(urgentCount(myTasks(input()), today), 2);
});
