// Decisions on a real server: recorded from a message, owned, done by hand or when the pipeline item tracking it
// finishes, and seen only by people who can see the conversation (src/decisions.ts).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { serve, tabsOf, type Ev, type Served } from './testKit.ts';
import type { Decision } from '../src/decisions.ts';
import type { PipelineState } from '../src/pipelines.ts';

let srv: Served;
const Tab = tabsOf(() => srv.port);
type Tab = InstanceType<typeof Tab>;
before(async () => { srv = await serve(); });
after(() => srv.stop());

const errorIn = (evs: Ev[]) => evs.find((e) => e.t === 'error');
const decisionsOf = (tab: Tab): Decision[] => {
  const e = tab.ev.filter((x) => x.t === 'decisions' || x.t === 'init').at(-1)!;
  return e.t === 'init' ? e.snapshot.decisions : e.decisions;
};
const pipelinesOf = (tab: Tab): PipelineState => {
  const e = tab.ev.filter((x) => x.t === 'pipelines' || x.t === 'init').at(-1)!;
  return e.t === 'init' ? e.snapshot.pipelines : e;
};
const bot = (tab: Tab, where: (channelId: string) => boolean) =>
  tab.ev.filter((e) => e.t === 'message' && e.message.userId === 'relaybot' && where(e.message.channelId)).map((e) => e.message);
let boss: Tab, ann: Tab, dan: Tab, sam: Tab;
let decisionId = '';
let threadId = '';

test('a decision is recorded from a message, with an owner who hears about it', async () => {
  boss = await Tab.join('boss');
  ann = await Tab.join('ann');
  dan = await Tab.join('dan');
  sam = await Tab.join('sam');
  const said = (await ann.ask({ t: 'send', channelId: 'general', text: 'We ship the door on Friday <@boss>' }, 250)).find((e) => e.t === 'message')!.message;
  threadId = said.id;
  assert.match(errorIn(await ann.ask({ t: 'decision', op: 'create', title: '   ', messageId: said.id }))!.message, /what was decided/);
  await ann.ask({ t: 'decision', op: 'create', title: 'Ship the door on Friday', messageId: said.id, owner: 'dan', due: '2027-01-10' }, 300);
  const d = decisionsOf(dan)[0];
  decisionId = d.id;
  assert.deepEqual({ title: d.title, owner: d.owner, due: d.due, status: d.status, source: d.source, channel: d.channelId },
    { title: 'Ship the door on Friday', owner: 'dan', due: '2027-01-10', status: 'open', source: { messageId: said.id, threadId: said.id }, channel: 'general' });
  assert.equal(d.detail, 'We ship the door on Friday <@boss>', 'the message is kept with it');
  const reply = bot(sam, (c) => c === 'general').find((m) => m.threadId === said.id)!;
  assert.equal(reply.decision, d.id);
  assert.match(reply.text, /^\*\*Decision: Ship the door on Friday\*\*\nann recorded this decision\. Owner: dan · due 2027-01-10$/);
  const dm = bot(dan, (c) => c.startsWith('dm-')).at(-1)!;
  assert.equal(dm.decision, d.id);
  assert.match(dm.text, /ann made you the owner of this decision, due 2027-01-10\.$/);
  assert.equal(decisionsOf(sam).length, 1, 'everyone in the conversation sees it');
});

test('a decision in a private conversation stays there, and its owner must be in it', async () => {
  const secret = (await ann.ask({ t: 'createChannel', name: 'secret-doors', topic: '', kind: 'private' }, 200)).find((e) => e.t === 'channel')!.channel;
  assert.match(errorIn(await ann.ask({ t: 'decision', op: 'create', title: 'Hidden', channelId: secret.id, owner: 'dan' }))!.message, /owner has to be someone/);
  await ann.ask({ t: 'decision', op: 'create', title: 'Hidden', channelId: secret.id }, 250);
  assert.ok(decisionsOf(ann).some((x) => x.title === 'Hidden'));
  assert.equal(decisionsOf(dan).some((x) => x.title === 'Hidden'), false);
  const hidden = decisionsOf(ann).find((x) => x.title === 'Hidden')!;
  assert.match(errorIn(await dan.ask({ t: 'decision', op: 'status', id: hidden.id, status: 'done' }))!.message, /no longer exists/);
  // And a message in a conversation you can't see can't become a decision.
  const msg = (await ann.ask({ t: 'send', channelId: secret.id, text: 'psst' }, 250)).find((e) => e.t === 'message')!.message;
  assert.match(errorIn(await dan.ask({ t: 'decision', op: 'create', title: 'Peek', messageId: msg.id }))!.message, /message is gone/);
});

test('only its recorder, its owner or an admin changes it; dropping needs a reason', async () => {
  assert.match(errorIn(await sam.ask({ t: 'decision', op: 'status', id: decisionId, status: 'done' }))!.message, /Only whoever recorded it/);
  assert.match(errorIn(await sam.ask({ t: 'decision', op: 'update', id: decisionId, owner: 'sam' }))!.message, /Only whoever recorded it/);
  assert.match(errorIn(await dan.ask({ t: 'decision', op: 'status', id: decisionId, status: 'dropped' }))!.message, /why/);
  await dan.ask({ t: 'decision', op: 'status', id: decisionId, status: 'done', note: 'Shipped' }, 250);
  assert.equal(decisionsOf(sam)[0].status, 'done');
  assert.match(bot(sam, (c) => c === 'general').filter((m) => m.threadId === threadId).at(-1)!.text, /dan marked it done: “Shipped”$/);
  await boss.ask({ t: 'decision', op: 'status', id: decisionId, status: 'open' }, 250);
  assert.equal(decisionsOf(ann)[0].status, 'open', 'an admin can reopen it');
  assert.deepEqual(decisionsOf(ann)[0].history.map((h) => h.kind), ['made', 'status', 'status']);
  // A refused change leaves everything as it was, the valid parts included: the next change that is sent shows it.
  assert.match(errorIn(await dan.ask({ t: 'decision', op: 'update', id: decisionId, title: 'Renamed', owner: 'sam', due: 'soon' }))!.message, /date/);
  await dan.ask({ t: 'decision', op: 'update', id: decisionId, due: '2027-01-11' }, 250);
  const after = decisionsOf(sam)[0];
  assert.deepEqual({ title: after.title, owner: after.owner, due: after.due }, { title: 'Ship the door on Friday', owner: 'dan', due: '2027-01-11' });
});

test('when the pipeline item tracking it finishes, the decision is done', async () => {
  await boss.ask({ t: 'groups', groups: [{ id: 'doors', handle: 'doors', name: 'Doors', members: ['ann'] }] });
  const team = { kind: 'group', id: 'doors' };
  await boss.ask({ t: 'pipeline', op: 'create', name: 'Line', stages: [{ id: 'a', name: 'Build', team, checklist: [] }, { id: 'b', name: 'Ship', team, checklist: [] }] }, 250);
  const pipelineId = pipelinesOf(ann).pipelines[0].id;
  await ann.ask({ t: 'pipeline', op: 'item', id: pipelineId, title: 'Door' }, 250);
  const itemId = pipelinesOf(ann).items[0].id;
  assert.match(errorIn(await dan.ask({ t: 'decision', op: 'link', id: decisionId, itemId }))!.message, /can’t see/);
  await ann.ask({ t: 'decision', op: 'link', id: decisionId, itemId }, 250);
  assert.equal(decisionsOf(dan)[0].itemId, itemId);
  await ann.ask({ t: 'pipeline', op: 'handoff', id: itemId, note: '' }, 200);
  await ann.ask({ t: 'pipeline', op: 'accept', id: itemId }, 200);
  assert.equal(decisionsOf(dan)[0].status, 'open');
  await ann.ask({ t: 'pipeline', op: 'handoff', id: itemId, note: '' }, 300);
  const d = decisionsOf(dan)[0];
  assert.equal(d.status, 'done');
  assert.equal(d.history.at(-1)!.kind, 'implemented');
  assert.match(bot(dan, (c) => c.startsWith('dm-')).at(-1)!.text, /Its pipeline item finished, so it’s done\.$/);
});

test('decisions survive a restart', async () => {
  await srv.restart();
  const again = await Tab.join('dan');
  assert.equal(decisionsOf(again).find((x) => x.id === decisionId)?.status, 'done');
  again.ws.close();
});

test('a due date reminds the owner once, or the conversation when nobody owns it', async () => {
  const { createDecisions } = await import('./decisionRuntime.ts');
  const d = (id: string, over: Partial<Decision>): Decision => ({ id, title: id, detail: '', channelId: 'general', status: 'open', createdBy: 'ann', createdAt: 0, updatedAt: 0, history: [], ...over });
  const db = {
    decisions: [d('today', { due: '2026-12-08', owner: 'dan' }), d('late', { due: '2026-12-01' }), d('later', { due: '2026-12-20', owner: 'dan' }), d('closed', { due: '2026-12-01', status: 'done' })],
    users: { ann: { name: 'ann' }, dan: { name: 'dan' } },
  };
  const sent: string[] = [];
  const rt = createDecisions({
    db, canSeeChannel: () => true, mayPost: () => true, messageFor: () => null, itemFor: () => null, isAdmin: () => false, online: () => [], sendToUser: () => undefined,
    post: (ch, text, id) => sent.push(`post ${ch} ${id}: ${text.split('\n')[1]}`), dm: (to, text) => sent.push(`dm ${to}: ${text.split('\n')[1]}`), persist: () => undefined,
  });
  assert.equal(rt.remindDue('2026-12-08'), true);
  assert.deepEqual(sent, ['dm dan: It’s due today (2026-12-08).', 'post general late: It was due on 2026-12-01 and isn’t done.']);
  assert.equal(rt.remindDue('2026-12-09'), false, 'once per due date');
});
