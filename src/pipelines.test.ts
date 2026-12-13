import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accept, addFile, addLink, check, cleanItems, cleanPipelines, cleanStages, comment, create, edit, escalations, giveBack, handoff, LIMITS, move, openDeps, progressOf, sees, setBlocked, setWaitsOn, stagesChange, waitingFor, withdraw, type Actor, type Pipeline, type TeamRef, type WorkItem } from './pipelines.ts';

const design: TeamRef = { kind: 'group', id: 'design' };
const dev: TeamRef = { kind: 'space', id: 'dev' };
const qa: TeamRef = { kind: 'group', id: 'qa' };
const line = (): Pipeline => ({
  id: 'car', name: 'Car', description: '', createdBy: 'boss', createdAt: 0,
  stages: [
    { id: 'design', name: 'Design', team: design, checklist: ['Sketch'] },
    { id: 'dev', name: 'Development', team: dev, checklist: [] },
    { id: 'qa', name: 'QA', team: qa, checklist: [] },
  ],
});
const actor = (id: string, teams: TeamRef[], extra: Partial<Actor> = {}): Actor => ({ id, on: (t) => teams.some((x) => x.kind === t.kind && x.id === t.id), manages: false, uploads: true, ...extra });
const ann = actor('ann', [design]);
const dan = actor('dan', [dev]);
const quinn = actor('quinn', [qa]);
const stranger = actor('sam', []);
const boss = actor('boss', [], { manages: true });
const file = (name: string, size = 3) => ({ name, type: 'text/plain', size, url: `https://x/${name}` });

function started(): { p: Pipeline; item: WorkItem } {
  const p = line();
  const r = create(p, ann, { id: 'i1', title: 'Door handle' }, 1);
  assert.ok(r.ok);
  return { p, item: r.item };
}
const ok = (v: { ok: boolean }) => assert.equal(v.ok, true, JSON.stringify(v));
const refused = (v: { ok: boolean; message?: string }, re: RegExp) => { assert.equal(v.ok, false); assert.match((v as { message: string }).message, re); };

test('only the first stage’s team (or a manager) starts an item, with its checklist copied', () => {
  const p = line();
  refused(create(p, dan, { id: 'x', title: 'Nope' }, 1), /Design/);
  refused(create(p, ann, { id: 'x', title: '   ' }, 1), /title/);
  const { item } = started();
  assert.equal(item.stageId, 'design');
  assert.deepEqual(item.checks.design, [{ text: 'Sketch', done: false }]);
  assert.equal(item.timeline[0].kind, 'created');
  ok(create(p, boss, { id: 'y', title: 'By the boss' }, 1));
  refused(create({ ...p, archived: true }, ann, { id: 'z', title: 'Late' }, 1), /archived/);
});

test('a handoff needs the stage’s checklist done, then waits for the next team to accept', () => {
  const { p, item } = started();
  refused(handoff(p, item, ann, 'ready', 2), /checklist first \(1 left\)/);
  refused(check(p, item, dan, 0, true, 2), /Design/);
  ok(check(p, item, ann, 0, true, 2));
  refused(handoff(p, item, dan, 'ready', 3), /Design/);
  ok(handoff(p, item, ann, 'Specs attached', 3));
  assert.deepEqual({ from: item.handoff!.from, to: item.handoff!.to, note: item.handoff!.note }, { from: 'design', to: 'dev', note: 'Specs attached' });
  assert.equal(item.stageId, 'design', 'it stays until accepted');
  refused(handoff(p, item, ann, 'again', 4), /already waiting/);
  assert.equal(waitingFor(p, item, dan), true);
  assert.equal(waitingFor(p, item, ann), false);
  assert.equal(waitingFor(p, item, boss), false, 'a manager could answer, but it isn’t their team’s queue');
  refused(accept(p, item, ann, 4), /Development/);
  refused(accept(p, item, quinn, 4), /Development/);
  ok(accept(p, item, dan, 5));
  assert.equal(item.stageId, 'dev');
  assert.equal(item.handoff, undefined);
  assert.deepEqual(item.timeline.map((t) => t.kind), ['created', 'handoff', 'accepted']);
});

test('the receiving team can return it with a reason; the sender can withdraw', () => {
  const { p, item } = started();
  check(p, item, ann, 0, true, 2);
  handoff(p, item, ann, 'go', 3);
  refused(giveBack(p, item, dan, '  ', 4), /why/);
  ok(giveBack(p, item, dan, 'Missing the bolt size', 4));
  assert.equal(item.handoff, undefined);
  assert.equal(item.stageId, 'design');
  handoff(p, item, ann, 'fixed', 5);
  refused(withdraw(p, item, dan, 6), /handed it on/);
  ok(withdraw(p, item, ann, 6));
  refused(withdraw(p, item, ann, 7), /Nothing/);
  assert.deepEqual(item.timeline.map((t) => t.kind), ['created', 'handoff', 'returned', 'handoff', 'withdrawn']);
});

test('a blocked item can’t be handed on; blocking needs a reason', () => {
  const { p, item } = started();
  check(p, item, ann, 0, true, 2);
  refused(setBlocked(p, item, ann, '', 2), /waiting on/);
  refused(setBlocked(p, item, stranger, 'parts', 2), /Design/);
  ok(setBlocked(p, item, ann, 'Waiting on parts', 2));
  refused(handoff(p, item, ann, 'go', 3), /Unblock/);
  ok(setBlocked(p, item, ann, null, 4));
  refused(setBlocked(p, item, ann, null, 4), /isn’t blocked/);
  ok(handoff(p, item, ann, 'go', 5));
});

test('the last stage finishes the item; progress counts finished stages', () => {
  const { p, item } = started();
  assert.equal(progressOf(p, item), 0);
  check(p, item, ann, 0, true, 2);
  handoff(p, item, ann, '', 3);
  accept(p, item, dan, 4);
  assert.equal(progressOf(p, item), 1 / 3);
  handoff(p, item, dan, '', 5);
  accept(p, item, quinn, 6);
  ok(handoff(p, item, quinn, 'Shipped', 7));
  assert.equal(item.state, 'done');
  assert.equal(progressOf(p, item), 1);
  refused(edit(p, item, quinn, { title: 'x' }, 8, () => true), /finished/);
});

test('only a manager moves an item to any stage, and says why', () => {
  const { p, item } = started();
  refused(move(p, item, ann, 'qa', 'skip', 2), /Manage pipelines/);
  refused(move(p, item, boss, 'qa', '', 2), /why/);
  refused(move(p, item, boss, 'nowhere', 'x', 2), /no longer exists/);
  ok(move(p, item, boss, 'qa', 'Hotfix', 2));
  assert.equal(item.stageId, 'qa');
  assert.equal(item.timeline.at(-1)!.kind, 'moved');
});

test('editing, links and comments follow the stage; assignees must see the pipeline', () => {
  const { p, item } = started();
  refused(edit(p, item, dan, { title: 'x' }, 2, () => true), /Design/);
  refused(edit(p, item, ann, { assignee: 'sam' }, 2, (id) => id !== 'sam'), /can’t see/);
  ok(edit(p, item, ann, { assignee: 'ann', due: '2027-01-15', addCheck: 'Colour' }, 2, () => true));
  assert.equal(item.due, '2027-01-15');
  assert.equal(item.checks.design.length, 2);
  ok(edit(p, item, ann, { due: 'soon' }, 3, () => true));
  assert.equal(item.due, undefined, 'a bad date is dropped');
  refused(addLink(p, item, ann, { id: 'l', url: 'javascript:alert(1)', title: '' }, 3), /http/);
  ok(addLink(p, item, ann, { id: 'l', url: 'https://figma.example/f', title: '' }, 3));
  ok(comment(p, item, dan, { id: 'c', userId: 'dan', text: 'Looks good', ts: 4 }));
  refused(comment(p, item, stranger, { id: 'c2', userId: 'sam', text: 'hi', ts: 4 }), /can’t see/);
  assert.equal(sees(p, stranger), false);
  assert.equal(sees(p, boss), true);
});

test('files: the same name makes a new version, with limits on size, versions and permission', () => {
  const { p, item } = started();
  refused(addFile(p, item, { ...ann, uploads: false }, file('a.txt'), 'f1', 2), /can’t upload/);
  refused(addFile(p, item, dan, file('a.txt'), 'f1', 2), /Design/);
  refused(addFile(p, item, ann, file('big.bin', LIMITS.fileBytes + 1), 'f1', 2), /8 MB/);
  const first = addFile(p, item, ann, file('spec.pdf'), 'f1', 2);
  assert.ok(first.ok && first.version === 1);
  for (let n = 0; n < LIMITS.versions + 2; n++) addFile(p, item, ann, file('spec.pdf'), `x${n}`, 3 + n);
  assert.equal(item.files.length, 1);
  assert.equal(item.files[0].versions.length, LIMITS.versions, 'the oldest versions are dropped');
  ok(addFile(p, item, ann, file('other.png'), 'f2', 20));
  assert.equal(item.files.length, 2);
  assert.equal(item.timeline.filter((t) => t.kind === 'file').length, LIMITS.versions + 4);
});

test('stages are cleaned and kept between 2 and 12; removing a stage in use is refused', () => {
  assert.equal(cleanStages([{ id: 'a', name: 'A', team: design }]), null, 'one stage is not a pipeline');
  assert.equal(cleanStages([{ id: 'a', name: 'A', team: design }, { id: 'a', name: 'B', team: dev }]), null, 'ids are unique');
  assert.equal(cleanStages([{ id: 'a', name: 'A', team: design }, { id: 'b', name: 'B', team: { kind: 'channel', id: 'x' } }]), null);
  assert.equal(cleanStages([{ id: 'a', name: 'A', team: design }, { id: '__proto__', name: 'B', team: dev }]), null, 'no special ids');
  assert.equal(cleanStages(Array.from({ length: 20 }, (_, i) => ({ id: `s${i}`, name: `S${i}`, team: design })))!.length, LIMITS.stagesMax);
  const { p, item } = started();
  refused(stagesChange(p, p.stages.filter((s) => s.id !== 'design'), [item]), /Move the item/);
  ok(stagesChange(p, p.stages.filter((s) => s.id !== 'qa'), [item]));
});

test('stored pipelines and items are cleaned on load', () => {
  const ps = cleanPipelines([line(), { id: 'bad', name: '', stages: [] }, null, { id: '__proto__', name: 'x', stages: line().stages }]);
  assert.deepEqual(ps.map((p) => p.id), ['car']);
  const items = cleanItems([
    { id: 'i1', pipelineId: 'car', title: 'Kept', stageId: 'gone', handoff: { from: 'design', to: 'gone' }, due: 'nope', files: [{ name: 'a', versions: [] }] },
    { id: 'i2', pipelineId: 'missing', title: 'Dropped' },
    { id: 'i3', pipelineId: 'car', title: 'Odd checks', stageId: 'design', checks: { design: [{ text: 'Sketch', done: 'yes' }, null], nowhere: [{ text: 'x' }] }, remindedFor: '2026-12-08', source: { channelId: 'general', messageId: 'm1', threadId: 'm1' } },
    'junk',
  ], ps);
  assert.equal(items.length, 2);
  assert.equal(items[1].remindedFor, '2026-12-08', 'a reminder sent before a restart isn’t sent again');
  assert.deepEqual(items[1].source, { channelId: 'general', messageId: 'm1', threadId: 'm1' });
  assert.equal(cleanItems([{ id: 'i4', pipelineId: 'car', title: 'x', source: { channelId: 'general' } }], ps)[0].source, undefined, 'a partial source is dropped');
  assert.deepEqual(items[1].checks, { design: [{ text: 'Sketch', done: false }] }, 'checks only for real stages, cleaned');
  assert.equal(items[0].stageId, 'design', 'an unknown stage falls back to the first');
  assert.equal(items[0].handoff, undefined);
  assert.equal(items[0].due, undefined);
  assert.deepEqual(items[0].files, []);
  assert.deepEqual(cleanPipelines(undefined), []);
  assert.deepEqual(cleanItems(undefined, ps), []);
});

test('an item can wait on others it can see; no self, no loops, hidden ones are kept', () => {
  const p = line();
  const mk = (id: string, title: string) => { const r = create(p, ann, { id, title }, 1); assert.ok(r.ok); return r.item; };
  const a = mk('a', 'Spec'), b = mk('b', 'Build'), c = mk('c', 'Ship'), secret = mk('s', 'Secret');
  const all = [a, b, c, secret];
  const see = (i: WorkItem) => i.id !== 's';
  refused(setWaitsOn(p, b, dan, ['a'], all, see, 2), /Design/);
  refused(setWaitsOn(p, b, ann, ['b'], all, see, 2), /itself/);
  refused(setWaitsOn(p, b, ann, ['s'], all, see, 2), /can’t see/);
  refused(setWaitsOn(p, b, ann, ['gone'], all, see, 2), /no longer exists/);
  ok(setWaitsOn(p, b, ann, ['a'], all, see, 2));
  ok(setWaitsOn(p, c, ann, ['b'], all, see, 2));
  refused(setWaitsOn(p, a, ann, ['c'], all, see, 3), /Ship.*each other/);
  assert.deepEqual(openDeps(b, all).map((i) => i.id), ['a']);
  assert.deepEqual(b.timeline.at(-1), { kind: 'waits', count: 1, at: 2, by: 'ann' });
  // Someone who can see "Secret" adds it; someone who can't then edits the list and it stays.
  ok(setWaitsOn(p, b, ann, ['a', 's'], all, () => true, 4));
  ok(setWaitsOn(p, b, ann, [], all, see, 5));
  assert.deepEqual(b.waitsOn, ['s']);
  refused(setWaitsOn(p, b, ann, Array.from({ length: LIMITS.waitsOn + 1 }, (_, i) => `x${i}`), all, () => true, 6), /up to/);
  // A finished item holds nothing up.
  a.state = 'done';
  ok(setWaitsOn(p, b, ann, ['a'], all, see, 7));
  assert.deepEqual(openDeps(b, all).map((i) => i.id), ['s']);
  const cleaned = cleanItems([{ ...b, waitsOn: ['s', 's', 'b', '__proto__', 7] }], [p]);
  assert.deepEqual(cleaned[0].waitsOn, ['s']);
});

test('stuck work is escalated once per handoff, due date and block', () => {
  const { p, item } = started();
  const day = 86_400_000;
  assert.deepEqual(escalations(p, item, 10 * day, '2027-01-10'), []);
  item.due = '2027-01-09';
  assert.deepEqual(escalations(p, item, 10 * day, '2027-01-10'), [], 'one day late is not yet escalated');
  item.due = '2027-01-07';
  item.handoff = { from: 'design', to: 'dev', by: 'ann', note: '', at: 7 * day };
  item.blocked = { by: 'ann', reason: 'No steel', at: 6 * day };
  const out = escalations(p, item, 10 * day, '2027-01-10');
  assert.deepEqual(out.map((e) => e.key), [`handoff:${7 * day}`, 'due:2027-01-07', `blocked:${6 * day}`]);
  assert.match(out[0].line, /Development has waited 3 days/);
  assert.match(out[1].line, /3 days overdue/);
  assert.match(out[2].line, /blocked for 4 days: “No steel”/);
  item.escalated = out.map((e) => e.key);
  assert.deepEqual(escalations(p, item, 11 * day, '2027-01-11'), []);
  item.due = '2027-01-08';
  assert.deepEqual(escalations(p, item, 11 * day, '2027-01-11').map((e) => e.key), ['due:2027-01-08'], 'a new due date is escalated again');
  assert.deepEqual(escalations({ ...p, archived: true }, item, 11 * day, '2027-01-11'), []);
  item.state = 'done';
  assert.deepEqual(escalations(p, item, 11 * day, '2027-01-11'), []);
});

test('accepting can set or clear who is on it, in the same step', () => {
  const ready = () => {
    const { p, item } = started();
    check(p, item, ann, 0, true, 2);
    item.assignee = 'ann';
    handoff(p, item, ann, 'go', 3);
    return { p, item };
  };
  const cleared = ready();
  ok(accept(cleared.p, cleared.item, dan, 4, { clear: true }));
  assert.equal(cleared.item.assignee, undefined);
  assert.equal(cleared.item.timeline.at(-1)!.kind, 'accepted', 'clearing adds no entry');

  const set = ready();
  ok(accept(set.p, set.item, dan, 4, { clear: true, to: 'u2' }));
  assert.equal(set.item.assignee, 'u2');
  assert.deepEqual(set.item.timeline.slice(-2).map((t) => t.kind), ['accepted', 'assigned']);
  assert.deepEqual(set.item.timeline.at(-1), { kind: 'assigned', to: 'u2', at: 4, by: 'dan' });

  const kept = ready();
  ok(accept(kept.p, kept.item, dan, 4));
  assert.equal(kept.item.assignee, 'ann', 'without an owner the assignee is left alone');
  assert.deepEqual(kept.item.timeline.slice(-1).map((t) => t.kind), ['accepted']);

  const refusedOne = ready();
  refused(accept(refusedOne.p, refusedOne.item, ann, 4, { clear: true, to: 'u2' }), /Development/);
  assert.equal(refusedOne.item.assignee, 'ann', 'a refused accept changes nothing');
});

test('stages can be reordered, but not so a waiting handoff skips a stage', () => {
  const { p, item } = started();
  const [d, v, q] = p.stages;
  assert.equal(stagesChange(p, [d, q, v], [item]).ok, true, 'nothing is waiting, so any order is fine');
  check(p, item, ann, 0, true, 2);
  handoff(p, item, ann, 'go', 3);
  refused(stagesChange(p, [d, q, v], [item]), /Accept or take back the handoff into Development first/);
  refused(stagesChange(p, [v, d, q], [item]), /take back the handoff/);
  assert.equal(stagesChange(p, [d, v, q], [item]).ok, true, 'the same order');
  assert.equal(stagesChange(p, [{ ...d, name: 'Sketching' }, v, q], [item]).ok, true, 'renaming a stage is fine');
  assert.equal(stagesChange(p, [d, q, v], [{ ...item, state: 'done' }]).ok, true, 'finished items don’t count');
  assert.equal(stagesChange(p, [d, q, v], [{ ...item, pipelineId: 'other' }]).ok, true, 'nor items in other pipelines');
});
