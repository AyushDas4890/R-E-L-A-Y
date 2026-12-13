import { test } from 'node:test';
import assert from 'node:assert/strict';
import { actorFromSnapshot, columnsOf, daysOnStage, dropOn, durationText, flowOf, enteredStageAt, handoffsForSpace, itemFromMessage, matchesText, overdue, passes, teamFromValue, teamName, teamValue, timelineText } from './pipelineView.ts';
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

test('the board filters find what needs you, what is stuck and what is late', () => {
  const dan = actorFromSnapshot(snap('dan'));
  const handed = item('h', { handoff: { from: 's1', to: 's2', by: 'ann', note: '', at: 1 } });
  const onDev = item('d', { stageId: 's2' });
  const mine = item('m', { assignee: 'dan' });
  const stuck = item('b', { blocked: { by: 'ann', reason: 'Parts', at: 1 } });
  const late = item('l', { due: '2026-01-01' });
  const finished = item('f', { stageId: 's2', state: 'done', assignee: 'dan', blocked: { by: 'ann', reason: 'old', at: 1 } });
  const all = [handed, onDev, mine, stuck, late, finished];
  const ids = (f: Parameters<typeof passes>[0]) => all.filter((i) => passes(f, p, i, dan, '2026-02-01')).map((i) => i.id);
  assert.deepEqual(ids('all'), ['h', 'd', 'm', 'b', 'l', 'f']);
  assert.deepEqual(ids('mine'), ['m', 'f'], 'your finished work still counts as yours');
  assert.deepEqual(ids('teams'), ['d'], 'active items on a stage your team owns');
  assert.deepEqual(ids('waiting'), ['h'], 'a handoff to your team');
  assert.deepEqual(ids('blocked'), ['b'], 'a finished item is not stuck');
  assert.deepEqual(ids('overdue'), ['l']);
  assert.equal(matchesText(item('Door handle', { notes: 'chrome finish' }), 'CHROME'), true);
  assert.equal(matchesText(item('Door handle'), 'seat'), false);
  assert.equal(matchesText(item('Door handle'), '  '), true);
});

test('days on a stage count from when the item arrived there', () => {
  const day = 86_400_000;
  const it = item('x', {
    stageId: 's2', createdAt: 0,
    timeline: [
      { kind: 'created', stageId: 's1', at: 0, by: 'ann' },
      { kind: 'accepted', stageId: 's2', at: 2 * day, by: 'dan' },
      { kind: 'blocked', reason: 'x', at: 3 * day, by: 'dan' },
    ],
  });
  assert.equal(enteredStageAt(it), 2 * day);
  assert.equal(daysOnStage(it, 5 * day + 10), 3);
  assert.equal(enteredStageAt(item('y', { stageId: 's2', createdAt: 7, timeline: [] })), 7, 'an item whose arrival dropped off the timeline counts from when it was made');
  assert.equal(daysOnStage(item('z', { createdAt: 10 * day }), 0), 0, 'never negative when clocks disagree');
});

test('a chat message becomes an item: names for mentions, the first line for a title', () => {
  const users = { ann: { name: 'Ann Lee' } };
  const groups = [{ id: 'g1', handle: 'design' }];
  const made = itemFromMessage('\n> **Fix** the `door` hinge, <@ann> and <!g:g1>\nIt squeaks <@gone>', users, groups);
  assert.equal(made.title, 'Fix the door hinge, @Ann Lee and @design');
  assert.equal(made.notes, '\n> **Fix** the `door` hinge, @Ann Lee and @design\nIt squeaks @someone');
  const long = itemFromMessage(`${'word '.repeat(30)}end`, {}, []);
  assert.ok(long.title.length <= 81 && long.title.endsWith('word…'), long.title);
  assert.equal(itemFromMessage('', {}, []).title, '');
});

test('dropping a card hands it on, accepts it, or moves it, by the same rules as the buttons', () => {
  const three: Pipeline = { ...p, stages: [...p.stages, { id: 's3', name: 'QA', team: { kind: 'group', id: 'g1' }, checklist: [] }] };
  const ann = actorFromSnapshot(snap('ann'));
  const dan = actorFromSnapshot(snap('dan'));
  const boss = actorFromSnapshot(snap('boss', 'member', ['managePipelines']));
  const fresh = item('x');
  assert.deepEqual(dropOn(three, fresh, 's2', ann), { ok: true, action: 'handoff' });
  assert.equal(dropOn(three, fresh, 's1', ann), null, 'dropped where it is');
  assert.match((dropOn(three, fresh, 's3', ann) as { message: string }).message, /one stage at a time: drag it to Development/);
  assert.match((dropOn(three, fresh, 's2', dan) as { message: string }).message, /Only the team on Design/);
  assert.match((dropOn(three, item('c', { checks: { s1: [{ text: 'Sketch', done: false }] } }), 's2', ann) as { message: string }).message, /checklist first \(1 left\)/);
  assert.deepEqual(dropOn(three, fresh, 's3', boss), { ok: true, action: 'move', stageId: 's3' }, 'a manager can move it anywhere');
  assert.deepEqual(dropOn(three, item('q', { stageId: 's3', timeline: [] }), 'done', ann), { ok: true, action: 'handoff' }, 'the last stage finishes it on Done');
  const waiting = item('w', { handoff: { from: 's1', to: 's2', by: 'ann', note: '', at: 1 } });
  assert.deepEqual(dropOn(three, waiting, 's2', dan), { ok: true, action: 'accept' });
  assert.match((dropOn(three, waiting, 's2', ann) as { message: string }).message, /Only the team on Development can accept/);
  assert.equal(dropOn(three, waiting, 's1', ann), null);
  assert.deepEqual(dropOn(three, item('d', { state: 'done', stageId: 's3' }), 's1', boss), { ok: true, action: 'move', stageId: 's1' });
  assert.match((dropOn(three, item('d', { state: 'done' }), 's1', ann) as { message: string }).message, /finished/);
  assert.match((dropOn({ ...three, archived: true }, fresh, 's2', ann) as { message: string }).message, /archived/);
});

test('the flow shows how long stages hold work, how long handoffs wait, and what was sent back', () => {
  const H = 3_600_000;
  const D = 24 * H;
  const by = 'ann';
  const done = item('done', {
    state: 'done', stageId: 's2', createdAt: 0,
    timeline: [
      { kind: 'created', stageId: 's1', at: 0, by },
      { kind: 'handoff', from: 's1', to: 's2', note: '', at: 1 * D, by },
      { kind: 'returned', stageId: 's1', note: 'No specs', at: 1 * D + 2 * H, by: 'dan' },
      { kind: 'handoff', from: 's1', to: 's2', note: '', at: 2 * D, by },
      { kind: 'accepted', stageId: 's2', at: 2 * D + 4 * H, by: 'dan' },
      { kind: 'finished', at: 5 * D, by: 'dan' },
    ],
  });
  const open = item('open', { createdAt: 0, timeline: [{ kind: 'created', stageId: 's1', at: 0, by }] });
  const flow = flowOf(p, [done, open, item('elsewhere', { pipelineId: 'other' })], 10 * D);
  const [design, dev] = flow.stages;
  assert.equal(design.now, 1);
  assert.equal(design.stay, 2 * D + 4 * H, 'from arrival until the next team accepted it');
  assert.equal(design.sentBack, 1);
  assert.equal(design.wait, null, 'nothing was handed to the first stage');
  assert.equal(dev.wait, 4 * H, 'only the handoff that was accepted counts');
  assert.equal(dev.stay, 2 * D + 20 * H);
  assert.equal(flow.cycle, 5 * D);
  assert.equal(flow.finishedLately, 1);
  assert.equal(flowOf(p, [done], 40 * D).finishedLately, 0, 'only the last 30 days');
  assert.deepEqual([durationText(null), durationText(H / 2), durationText(H), durationText(5 * H), durationText(D), durationText(2.25 * D)], ['—', 'under an hour', '1 hour', '5 hours', '1 day', '2.3 days']);
});

test('next step says plainly what happens next, and whose move it is', async () => {
  const { nextStep } = await import('./pipelineView.ts');
  const team = () => 'Team';
  const line: Pipeline = { ...p, stages: [
    { id: 'a', name: 'Design', team: { kind: 'group', id: 'g1' }, checklist: ['Mockups'] },
    { id: 'b', name: 'Build', team: { kind: 'group', id: 'g2' }, checklist: [] },
  ] };
  const onA = { id: 'ann', on: (t: { id: string }) => t.id === 'g1', manages: false, uploads: true };
  const onB = { id: 'bo', on: (t: { id: string }) => t.id === 'g2', manages: false, uploads: true };
  const base = { id: 'i', pipelineId: 'p', title: 'Door', notes: '', stageId: 'a', state: 'active', checks: { a: [{ text: 'Mockups', done: false }] }, files: [], links: [], comments: [], timeline: [], createdBy: 'ann', createdAt: 0, updatedAt: 0 } as unknown as WorkItem;
  assert.deepEqual(nextStep(line, base, onA, team), { text: 'Your team’s turn: 1 checklist item left, then hand it to Build', mine: true, tone: 'action', action: 'checklist' });
  assert.equal(nextStep(line, base, onB, team).text, 'With Design (Team)');
  const ready = { ...base, checks: { a: [{ text: 'Mockups', done: true }] } } as WorkItem;
  assert.equal(nextStep(line, ready, onA, team).action, 'handoff');
  const sent = { ...ready, handoff: { from: 'a', to: 'b', by: 'ann', note: '', at: 0 } } as WorkItem;
  assert.equal(nextStep(line, sent, onA, team).text, 'Waiting for Build (Team) to accept');
  assert.equal(nextStep(line, sent, onB, team).action, 'accept');
  const blocked = { ...base, blocked: { by: 'ann', reason: 'Need copy', at: 0 } } as WorkItem;
  assert.equal(nextStep(line, blocked, onA, team).action, 'unblock');
  assert.equal(nextStep(line, blocked, onB, team).tone, 'blocked');
  const last = { ...base, stageId: 'b', checks: {} } as WorkItem;
  assert.equal(nextStep(line, last, onB, team).action, 'finish');
  assert.equal(nextStep(line, { ...base, state: 'done' } as WorkItem, onA, team).tone, 'done');
  const boss = { id: 'boss', on: () => false, manages: true, uploads: true };
  assert.equal(nextStep(line, sent, boss, team).mine, false, 'a manager is not told it is their turn');
});
