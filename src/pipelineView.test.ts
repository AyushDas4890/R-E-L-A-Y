import { test } from 'node:test';
import assert from 'node:assert/strict';
import { actorFromSnapshot, columnsOf, handoffsForSpace, overdue, teamFromValue, teamName, teamValue, timelineText } from './pipelineView.ts';
import type { Pipeline, WorkItem } from './pipelines.ts';
import type { Snapshot, Teamspace, User } from './types.ts';

const user = (id: string, role: User['role'] = 'member') => ({ id, name: id.toUpperCase(), role }) as User;
const space = (id: string, kind: Teamspace['kind'], members: Record<string, 'owner' | 'member'> = {}): Teamspace => ({ id, name: `Space ${id}`, icon: '', description: '', kind, members });
const snap = (me: string, role: User['role'] = 'member', perms: Snapshot['myPermissions'] = []) => ({
  me,
  users: { [me]: user(me, role) },
  groups: [{ id: 'g1', handle: 'g', name: 'Group one', members: ['ann'] }],
  teamspaces: [space('general', 'default'), space('dev', 'open', { dan: 'member' })],
  myPermissions: perms,
});
const p: Pipeline = {
  id: 'p', name: 'Car', description: '', createdBy: 'x', createdAt: 0,
  stages: [
    { id: 's1', name: 'Design', team: { kind: 'group', id: 'g1' }, checklist: [] },
    { id: 's2', name: 'Development', team: { kind: 'space', id: 'dev' }, checklist: [] },
  ],
};
const item = (id: string, over: Partial<WorkItem> = {}): WorkItem => ({
  id, pipelineId: 'p', title: id, notes: '', stageId: 's1', state: 'active', checks: {}, files: [], links: [], comments: [], timeline: [], createdBy: 'ann', createdAt: 0, updatedAt: 0, ...over,
});

test('the client knows your teams the way the server does', () => {
  const ann = actorFromSnapshot(snap('ann'));
  assert.equal(ann.on({ kind: 'group', id: 'g1' }), true);
  assert.equal(ann.on({ kind: 'space', id: 'dev' }), false, 'an open space you haven’t joined isn’t your team');
  assert.equal(ann.on({ kind: 'space', id: 'general' }), true, 'everyone but guests is on the default space');
  assert.equal(actorFromSnapshot(snap('gus', 'guest')).on({ kind: 'space', id: 'general' }), false);
  assert.equal(actorFromSnapshot(snap('dan')).on({ kind: 'space', id: 'dev' }), true);
  assert.equal(actorFromSnapshot(snap('boss', 'member', ['managePipelines'])).manages, true);
});

test('teams have names and round-trip through a picker value', () => {
  const s = snap('ann');
  assert.equal(teamName({ kind: 'group', id: 'g1' }, s), 'Group one');
  assert.equal(teamName({ kind: 'space', id: 'gone' }, s), 'A space you can’t see');
  assert.deepEqual(teamFromValue(teamValue({ kind: 'space', id: 'dev' })), { kind: 'space', id: 'dev' });
  assert.equal(teamFromValue('channel:x'), null);
});

test('the board has a column per stage, and a space sees the handoffs waiting for it', () => {
  const items = [item('a'), item('b', { stageId: 's2', updatedAt: 5 }), item('c', { state: 'done' }), item('d', { handoff: { from: 's1', to: 's2', by: 'ann', note: '', at: 1 } })];
  const board = columnsOf(p, items);
  assert.deepEqual(board.columns.map((c) => c.items.map((i) => i.id)), [['a', 'd'], ['b']]);
  assert.deepEqual(board.done.map((i) => i.id), ['c']);
  const state = { pipelines: [p], items, waiting: 0 };
  assert.deepEqual(handoffsForSpace(state, 'dev').map((h) => h.item.id), ['d']);
  assert.deepEqual(handoffsForSpace(state, 'general'), []);
  assert.deepEqual(handoffsForSpace({ ...state, pipelines: [{ ...p, archived: true }] }, 'dev'), []);
});

test('the timeline reads as sentences, and overdue means active and past due', () => {
  const name = (id: string) => id.toUpperCase();
  assert.equal(timelineText({ kind: 'handoff', from: 's1', to: 's2', note: 'Specs inside', at: 0, by: 'ann' }, name, p), 'ANN handed it from Design to Development: “Specs inside”');
  assert.equal(timelineText({ kind: 'file', name: 'a.pdf', version: 2, at: 0, by: 'ann' }, name, p), 'ANN added version 2 of a.pdf');
  assert.equal(timelineText({ kind: 'accepted', stageId: 'gone', at: 0, by: 'dan' }, name, p), 'DAN accepted it into a removed stage');
  assert.equal(overdue(item('x', { due: '2026-01-01' }), '2026-02-01'), true);
  assert.equal(overdue(item('x', { due: '2026-01-01', state: 'done' }), '2026-02-01'), false);
  assert.equal(overdue(item('x'), '2026-02-01'), false);
});
