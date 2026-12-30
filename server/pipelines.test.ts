// Pipelines on a real server: a Design → Development line, an item with a file handed on and accepted, and
// nothing for people outside the teams (docs/specs/2026-12-pipelines.md).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { emailsTo, serve, tabsOf, type Ev, type Served } from './testKit.ts';
import type { PipelineState, WorkItem } from '../src/pipelines.ts';

let srv: Served;
const Tab = tabsOf(() => srv.port);
type Tab = InstanceType<typeof Tab>;

before(async () => {
  srv = await serve();
});
after(() => srv.stop());

const errorIn = (evs: Ev[]) => evs.find((e) => e.t === 'error');
// The newest pipeline state a tab has: from a `pipelines` event or a fresh snapshot, whichever came last.
const stateOf = (tab: Tab): PipelineState => {
  const e = tab.ev.filter((x) => x.t === 'pipelines' || x.t === 'init').at(-1)!;
  return e.t === 'init' ? e.snapshot.pipelines : e;
};
const file = { name: 'door.txt', type: 'text/plain', size: 3, dataUrl: 'data:text/plain;base64,YWJj' };
let boss: Tab, ann: Tab, dan: Tab, sam: Tab;
let pipelineId = '';
let itemId = '';

test('only "Manage pipelines" sets up a pipeline, and its stages need real teams', async () => {
  boss = await Tab.join('boss');
  ann = await Tab.join('ann');
  dan = await Tab.join('dan');
  sam = await Tab.join('sam');
  assert.equal(boss.snap.users.boss.role, 'owner');
  await boss.ask({ t: 'groups', groups: [{ id: 'design', handle: 'design', name: 'Design', members: ['ann'] }, { id: 'dev', handle: 'dev', name: 'Development', members: ['dan'] }] });
  const stages = [
    { id: 'design', name: 'Design', team: { kind: 'group', id: 'design' }, checklist: ['Sketch'] },
    { id: 'dev', name: 'Development', team: { kind: 'group', id: 'dev' }, checklist: [] },
  ];
  assert.match(errorIn(await ann.ask({ t: 'pipeline', op: 'create', name: 'Car', stages }))!.message, /Manage pipelines/);
  assert.match(errorIn(await boss.ask({ t: 'pipeline', op: 'create', name: 'Car', stages: [stages[0], { ...stages[1], team: { kind: 'group', id: 'nobody' } }] }))!.message, /no longer exists/);
  await boss.ask({ t: 'pipeline', op: 'create', name: 'Car', stages }, 200);
  pipelineId = stateOf(boss).pipelines[0].id;
  assert.equal(stateOf(ann).pipelines.length, 1);
  assert.equal(stateOf(dan).pipelines.length, 1);
  assert.equal(stateOf(sam).pipelines.length, 0, 'not on any team: sees nothing');
  assert.ok(boss.last('admin')!.admin.audit.some((a: { action: string }) => a.action === 'pipeline.create'));
});

test('an item with a file goes from Design to Development once Development accepts', async () => {
  assert.match(errorIn(await dan.ask({ t: 'pipeline', op: 'item', id: pipelineId, title: 'Door' }))!.message, /Design/);
  await ann.ask({ t: 'pipeline', op: 'item', id: pipelineId, title: 'Door', due: '2027-02-01' }, 200);
  itemId = stateOf(ann).items[0].id;
  await ann.ask({ t: 'pipeline', op: 'file', id: itemId, file }, 300);
  await ann.ask({ t: 'pipeline', op: 'file', id: itemId, file: { ...file, dataUrl: 'data:text/plain;base64,YWJjZA==', size: 4 } }, 300);
  let item = stateOf(ann).items[0];
  assert.equal(item.files.length, 1);
  assert.equal(item.files[0].versions.length, 2, 'the same name is a new version');

  assert.match(errorIn(await ann.ask({ t: 'pipeline', op: 'handoff', id: itemId, note: 'ready' }))!.message, /checklist/);
  await ann.ask({ t: 'pipeline', op: 'check', id: itemId, index: 0, done: true });
  await ann.ask({ t: 'pipeline', op: 'handoff', id: itemId, note: 'Specs in door.txt' }, 250);
  const news = dan.last('pipelineNews')!;
  assert.deepEqual({ kind: news.kind, title: news.title, stage: news.stage }, { kind: 'handoff', title: 'Door', stage: 'Development' });
  assert.equal(stateOf(dan).waiting, 1);
  assert.equal(stateOf(ann).waiting, 0);
  assert.match(errorIn(await ann.ask({ t: 'pipeline', op: 'accept', id: itemId }))!.message, /Development/);
  await dan.ask({ t: 'pipeline', op: 'accept', id: itemId }, 250);
  item = stateOf(ann).items[0];
  assert.equal(item.stageId, 'dev');
  assert.equal(item.handoff, undefined);
  assert.equal(stateOf(dan).waiting, 0);
  assert.deepEqual(item.timeline.map((t) => t.kind), ['created', 'file', 'file', 'handoff', 'accepted']);
  // The file came along, and Design can no longer change the item.
  assert.equal(stateOf(dan).items[0].files[0].name, 'door.txt');
  assert.match(errorIn(await ann.ask({ t: 'pipeline', op: 'itemUpdate', id: itemId, patch: { title: 'Mine' } }))!.message, /Development/);
});

test('people outside the teams can’t see or touch an item', async () => {
  assert.match(errorIn(await sam.ask({ t: 'pipeline', op: 'comment', id: itemId, text: 'hi' }))!.message, /no longer exists/);
  assert.match(errorIn(await sam.ask({ t: 'pipeline', op: 'item', id: pipelineId, title: 'x' }))!.message, /no longer exists/);
  assert.equal(JSON.stringify(sam.ev).includes('Door'), false, 'no event to Sam ever named the item');
});

test('a team member whose role lacks "Upload files" can’t add a file', async () => {
  await boss.ask({ t: 'roleSave', role: { id: 'new', name: 'Builder', color: '#3b9cff', permissions: ['dmMembers'] } });
  const builder = boss.snap.roles.find((r) => r.name === 'Builder')!;
  await boss.ask({ t: 'assignRole', userId: 'dan', roleId: builder.id }, 250);
  const r = await dan.ask({ t: 'pipeline', op: 'file', id: itemId, file: { ...file, name: 'more.txt' } }, 250);
  assert.match(errorIn(r)!.message, /can’t upload/);
  assert.equal(stateOf(dan).items[0].files.length, 1);
});

test('pipelines and items survive a restart', async () => {
  await srv.restart();
  const again = await Tab.join('dan');
  const s = again.snap.pipelines;
  assert.equal(s.pipelines[0].name, 'Car');
  assert.equal(s.items[0].stageId, 'dev');
  assert.equal(s.items[0].files[0].versions.length, 2);
  again.ws.close();
});

test('when nobody on the receiving team is online, they get one email per handoff', async () => {
  const a = await Tab.join('ann');
  await a.ask({ t: 'pipeline', op: 'item', id: pipelineId, title: 'Wheel' }, 200);
  const wheel = stateOf(a).items.find((i) => i.title === 'Wheel')!.id;
  await a.ask({ t: 'pipeline', op: 'check', id: wheel, index: 0, done: true });
  await a.ask({ t: 'pipeline', op: 'handoff', id: wheel, note: 'Rim size in the notes' }, 250);
  // Withdrawn and handed off again: still one email.
  await a.ask({ t: 'pipeline', op: 'withdraw', id: wheel }, 150);
  await a.ask({ t: 'pipeline', op: 'handoff', id: wheel, note: 'again' }, 300);
  const mails = emailsTo(srv.port, 'dan@relay.test').filter((m) => m.subject.includes('Wheel'));
  assert.equal(mails.length, 1, JSON.stringify(mails));
  assert.match(mails[0].subject, /“Wheel” is waiting for Development/);
  assert.match(mails[0].text, /^ann handed “Wheel” to Development in Car/);
  assert.match(mails[0].text, /Rim size in the notes/);
  assert.equal(emailsTo(srv.port, 'ann@relay.test').some((m) => m.subject.includes('Wheel')), false, 'not the sender');
  a.ws.close();
});

test('a pipeline’s updates channel hears what happens, and the assignee hears about their item', async () => {
  const b = await Tab.join('boss');
  const a = await Tab.join('ann');
  const d = await Tab.join('dan');
  assert.match(errorIn(await b.ask({ t: 'pipeline', op: 'update', id: pipelineId, channelId: 'nope' }))!.message, /channel/);
  assert.match(errorIn(await b.ask({ t: 'pipeline', op: 'update', id: pipelineId, channelId: 'dm-ann-boss' }))!.message, /channel/);
  await b.ask({ t: 'pipeline', op: 'update', id: pipelineId, channelId: 'general' }, 200);
  assert.equal(stateOf(b).pipelines[0].channelId, 'general');

  // A title can't mention anyone through the bot.
  await a.ask({ t: 'pipeline', op: 'item', id: pipelineId, title: 'Hood <@boss> **x**', assignee: 'dan' }, 300);
  const bot = (tab: Tab, channel: (id: string) => boolean) => tab.ev.filter((e) => e.t === 'message' && e.message.userId === 'relaybot' && channel(e.message.channelId)).map((e) => e.message);
  const hood = stateOf(a).items.find((i) => i.title.startsWith('Hood'))!;
  const started = bot(d, (c) => c === 'general').at(-1)!;
  assert.equal(started.pipelineItem, hood.id);
  assert.match(started.text, /^\*\*Hood ‹@boss> ∗∗x∗∗\*\* · Car\nann started it in Design$/);
  assert.equal(started.text.includes('<@'), false);
  const toDan = bot(d, (c) => c.startsWith('dm-')).at(-1)!;
  assert.equal(toDan.pipelineItem, hood.id);
  assert.match(toDan.text, /ann assigned it to you$/);

  // Work on Dan's item by someone else reaches him; his own doesn't.
  const dms = () => bot(d, (c) => c.startsWith('dm-')).length;
  await a.ask({ t: 'pipeline', op: 'comment', id: hood.id, text: 'Paint <@boss> first' }, 250);
  assert.match(bot(d, (c) => c.startsWith('dm-')).at(-1)!.text, /ann commented: “Paint ‹@boss> first”$/);
  const before = dms();
  await d.ask({ t: 'pipeline', op: 'comment', id: hood.id, text: 'on it' }, 250);
  assert.equal(dms(), before, 'not about their own comment');
  await a.ask({ t: 'pipeline', op: 'block', id: hood.id, reason: 'Waiting on paint' }, 250);
  assert.match(bot(d, (c) => c === 'general').at(-1)!.text, /ann marked it blocked: “Waiting on paint”$/);
  assert.equal(dms(), before + 1);
  await a.ask({ t: 'pipeline', op: 'block', id: hood.id, reason: null }, 250);
  assert.match(bot(d, (c) => c === 'general').at(-1)!.text, /ann unblocked it$/);
  assert.equal(dms(), before + 1, 'unblocking goes to the channel only');

  // An archived channel hears nothing more.
  await b.ask({ t: 'pipeline', op: 'update', id: pipelineId, channelId: 'random' }, 200);
  await b.ask({ t: 'archive', channelId: 'random', on: true });
  await a.ask({ t: 'pipeline', op: 'block', id: hood.id, reason: 'Archived' }, 250);
  assert.equal(bot(d, (c) => c === 'random').some((m) => m.pipelineItem === hood.id), false);
  await a.ask({ t: 'pipeline', op: 'block', id: hood.id, reason: null }, 250);
  await b.ask({ t: 'archive', channelId: 'random', on: false });

  // Turned off: nothing more in the channel.
  await b.ask({ t: 'pipeline', op: 'update', id: pipelineId, channelId: null }, 200);
  const posts = bot(d, (c) => c === 'general').length;
  await a.ask({ t: 'pipeline', op: 'block', id: hood.id, reason: 'Again' }, 250);
  assert.equal(bot(d, (c) => c === 'general').length, posts);
  for (const t of [a, b, d]) t.ws.close();
});

test('an item can wait on another; when that one finishes, its team hears it is ready', async () => {
  const a = await Tab.join('ann');
  const d = await Tab.join('dan');
  const b = await Tab.join('boss');
  await a.ask({ t: 'pipeline', op: 'item', id: pipelineId, title: 'Frame' }, 200);
  await a.ask({ t: 'pipeline', op: 'item', id: pipelineId, title: 'Paint' }, 200);
  const find = (tab: Tab, title: string) => stateOf(tab).items.find((i) => i.title === title)!;
  const frame = find(a, 'Frame').id;
  const paint = find(a, 'Paint').id;
  assert.match(errorIn(await d.ask({ t: 'pipeline', op: 'depends', id: paint, ids: [frame] }))!.message, /Design/);
  await a.ask({ t: 'pipeline', op: 'depends', id: paint, ids: [frame] }, 200);
  assert.deepEqual(find(d, 'Paint').waitsOn, [frame]);
  assert.equal(find(d, 'Paint').openDeps, 1);
  assert.match(errorIn(await a.ask({ t: 'pipeline', op: 'depends', id: frame, ids: [paint] }))!.message, /each other/);

  // A pipeline Ann can't see: Boss makes Paint wait on an item there too. Ann sees only that one more is open.
  const stages = [
    { id: 'x1', name: 'Plan', team: { kind: 'group', id: 'dev' }, checklist: [] },
    { id: 'x2', name: 'Do', team: { kind: 'group', id: 'dev' }, checklist: [] },
  ];
  await b.ask({ t: 'pipeline', op: 'create', name: 'Back office', stages }, 200);
  const office = stateOf(b).pipelines.find((p) => p.name === 'Back office')!.id;
  await d.ask({ t: 'pipeline', op: 'item', id: office, title: 'Steel order' }, 200);
  const steel = find(d, 'Steel order').id;
  assert.match(errorIn(await a.ask({ t: 'pipeline', op: 'depends', id: paint, ids: [frame, steel] }))!.message, /can’t see/);
  await b.ask({ t: 'pipeline', op: 'depends', id: paint, ids: [frame, steel] }, 200);
  assert.equal(find(a, 'Paint').openDeps, 2);
  assert.equal(stateOf(a).items.some((i) => i.id === steel), false);
  // Ann edits the list without the item she can't see: it stays.
  await a.ask({ t: 'pipeline', op: 'depends', id: paint, ids: [frame] }, 200);
  assert.deepEqual(find(b, 'Paint').waitsOn?.sort(), [frame, steel].sort());

  // Frame goes through Design and finishes in Development; Paint still waits on the steel.
  await a.ask({ t: 'pipeline', op: 'check', id: frame, index: 0, done: true });
  await a.ask({ t: 'pipeline', op: 'handoff', id: frame, note: '' }, 200);
  await d.ask({ t: 'pipeline', op: 'accept', id: frame }, 200);
  await d.ask({ t: 'pipeline', op: 'handoff', id: frame, note: '' }, 250);
  assert.equal(find(a, 'Paint').openDeps, 1);
  assert.equal(find(a, 'Paint').timeline.some((t) => t.kind === 'ready'), false);
  // The steel finishes too: now Paint is ready, and Design (Ann) hears it, without the steel's name.
  await d.ask({ t: 'pipeline', op: 'handoff', id: steel, note: '' }, 200);
  await d.ask({ t: 'pipeline', op: 'accept', id: steel }, 200);
  await d.ask({ t: 'pipeline', op: 'handoff', id: steel, note: '' }, 300);
  assert.equal(find(a, 'Paint').openDeps, 0);
  assert.equal(find(a, 'Paint').timeline.at(-1)!.kind, 'ready');
  const news = a.ev.filter((e) => e.t === 'pipelineNews').at(-1)!;
  assert.deepEqual({ kind: news.kind, title: news.title, stage: news.stage }, { kind: 'ready', title: 'Paint', stage: 'Design' });
  assert.equal(JSON.stringify(a.ev.filter((e) => e.t === 'message' && e.message.userId === 'relaybot')).includes('Steel'), false);
  for (const t of [a, d, b]) t.ws.close();
});

test('an item made from a chat message remembers it, and the conversation hears where it went', async () => {
  const a = await Tab.join('ann');
  const s = await Tab.join('sam');
  const said = (await a.ask({ t: 'send', channelId: 'general', text: 'The hinge squeaks' }, 250)).find((e) => e.t === 'message')!.message;
  assert.match(errorIn(await a.ask({ t: 'pipeline', op: 'item', id: pipelineId, title: 'Hinge', messageId: 'nope' }))!.message, /message is gone/);
  await a.ask({ t: 'pipeline', op: 'item', id: pipelineId, title: 'Hinge', messageId: said.id }, 300);
  const hinge = stateOf(a).items.find((i) => i.title === 'Hinge')!;
  assert.deepEqual(hinge.source, { channelId: 'general', messageId: said.id, threadId: said.id });
  assert.equal(hinge.notes, 'The hinge squeaks', 'the message is the notes unless others are given');
  const reply = s.ev.filter((e) => e.t === 'message' && e.message.threadId === said.id).at(-1)!.message;
  assert.equal(reply.userId, 'relaybot');
  assert.equal(reply.pipelineItem, hinge.id);
  assert.match(reply.text, /ann added this to Design$/);
  // A message in a channel you can't see can't be turned into an item.
  const secret = (await s.ask({ t: 'createChannel', name: 'secret-hinges', topic: '', kind: 'private' }, 200)).find((e) => e.t === 'channel')!.channel;
  const hidden = (await s.ask({ t: 'send', channelId: secret.id, text: 'private' }, 250)).find((e) => e.t === 'message')!.message;
  assert.match(errorIn(await a.ask({ t: 'pipeline', op: 'item', id: pipelineId, title: 'Peek', messageId: hidden.id }))!.message, /message is gone/);
  assert.equal(stateOf(a).items.some((i) => i.title === 'Peek'), false);
  // In a channel only admins may post in, the item is made but the bot doesn't reply for them.
  const b = await Tab.join('boss');
  const news = (await a.ask({ t: 'send', channelId: 'random', text: 'Bumper rattles' }, 250)).find((e) => e.t === 'message')!.message;
  await b.ask({ t: 'channelPolicy', channelId: 'random', postingPolicy: 'admins' }, 200);
  await a.ask({ t: 'pipeline', op: 'item', id: pipelineId, title: 'Bumper', messageId: news.id }, 300);
  assert.ok(stateOf(a).items.some((i) => i.title === 'Bumper' && i.source?.messageId === news.id));
  assert.equal(b.ev.some((e) => e.t === 'message' && e.message.threadId === news.id), false);
  await b.ask({ t: 'channelPolicy', channelId: 'random', postingPolicy: 'everyone' }, 150);
  // One person can't start hundreds of items (each one a post) in a minute.
  let refused = '';
  for (let n = 0; n < 32 && !refused; n += 1) refused = errorIn(await a.ask({ t: 'pipeline', op: 'item', id: pipelineId, title: `Bulk ${n}` }, 20))?.message ?? '';
  assert.match(refused, /a lot of new items/);
  for (const t of [a, s, b]) t.ws.close();
});

test('a due date reminds the assignee once, or the updates channel when nobody is assigned', async () => {
  const { createPipelines } = await import('./pipelineRuntime.ts');
  const stages = [
    { id: 'a', name: 'Build', team: { kind: 'group' as const, id: 'g' }, checklist: [] },
    { id: 'b', name: 'Ship', team: { kind: 'group' as const, id: 'g' }, checklist: [] },
  ];
  const item = (id: string, over: Partial<WorkItem>): WorkItem => ({ id, pipelineId: 'p', title: id, notes: '', stageId: 'a', state: 'active', checks: {}, files: [], links: [], comments: [], timeline: [], createdBy: 'ann', createdAt: 0, updatedAt: 0, ...over });
  const db = {
    pipelines: [{ id: 'p', name: 'Line', description: '', stages, createdBy: 'ann', createdAt: 0, channelId: 'ops' }],
    workItems: [
      item('today', { due: '2026-12-08', assignee: 'dan' }),
      item('late', { due: '2026-12-01' }),
      item('later', { due: '2026-12-20', assignee: 'dan' }),
      item('finished', { due: '2026-12-01', assignee: 'dan', state: 'done' }),
      item('outsider', { due: '2026-12-08', assignee: 'sam' }),
    ],
    groups: [{ id: 'g', handle: 'g', name: 'Team', members: ['ann', 'dan'] }],
    users: Object.fromEntries(['ann', 'dan', 'sam'].map((id) => [id, { id, name: id, role: 'member' }])),
    roles: [],
  };
  const sent: string[] = [];
  const rt = createPipelines({
    db: db as never, onSpace: () => false, spacesFor: () => [], online: () => [], sendToUser: () => undefined, offload: async (f) => f, persist: () => undefined, audit: () => undefined,
    dm: (to, text) => sent.push(`dm ${to}: ${text.split('\n')[1]}`), post: (ch, text, itemId) => sent.push(`post ${ch} ${itemId}: ${text.split('\n')[1]}`),
  });
  assert.equal(rt.remindDue('2026-12-08'), true);
  assert.deepEqual(sent, [
    'dm dan: It’s due today (2026-12-08).',
    'post ops late: It was due on 2026-12-01 and isn’t finished.',
    'post ops outsider: It’s due today (2026-12-08).',
  ], 'not the finished item, not one due later, and not an assignee who can no longer see the pipeline');
  assert.equal(rt.remindDue('2026-12-09'), false, 'once per due date');
  db.workItems[0].due = '2026-12-10';
  rt.remindDue('2026-12-10');
  assert.equal(sent.at(-1), 'dm dan: It’s due today (2026-12-10).', 'a new due date is reminded again');
});

test('stuck work goes up once: the updates channel and the people who manage pipelines hear', async () => {
  const { createPipelines } = await import('./pipelineRuntime.ts');
  const stages = [
    { id: 'a', name: 'Build', team: { kind: 'group' as const, id: 'g' }, checklist: [] },
    { id: 'b', name: 'Ship', team: { kind: 'group' as const, id: 'g' }, checklist: [] },
  ];
  const day = 86_400_000;
  const item = (id: string, over: Partial<WorkItem>): WorkItem => ({ id, pipelineId: 'p', title: id, notes: '', stageId: 'a', state: 'active', checks: {}, files: [], links: [], comments: [], timeline: [], createdBy: 'ann', createdAt: 0, updatedAt: 0, ...over });
  const db = {
    pipelines: [{ id: 'p', name: 'Line', description: '', stages, createdBy: 'ann', createdAt: 0, channelId: 'ops' }],
    workItems: [
      item('stuck', { handoff: { from: 'a', to: 'b', by: 'ann', note: '', at: 7 * day } }),
      item('fresh', { handoff: { from: 'a', to: 'b', by: 'ann', note: '', at: 9.5 * day } }),
      item('after', { waitsOn: ['stuck'] }),
    ],
    groups: [{ id: 'g', handle: 'g', name: 'Team', members: ['ann', 'dan'] }],
    users: { ann: { id: 'ann', name: 'ann', role: 'member' }, dan: { id: 'dan', name: 'dan', role: 'member' }, boss: { id: 'boss', name: 'boss', role: 'owner' } },
    roles: [],
  };
  const sent: string[] = [];
  const rt = createPipelines({
    db: db as never, onSpace: () => false, spacesFor: () => [], online: () => [], sendToUser: () => undefined, offload: async (f) => f, persist: () => undefined, audit: () => undefined,
    dm: (to, text) => sent.push(`dm ${to}: ${text.split('\n')[1]}`), post: (ch, text, itemId) => sent.push(`post ${ch} ${itemId}: ${text.split('\n')[1]}`),
    now: () => 10 * day,
  });
  assert.equal(rt.escalate('1970-01-11'), true);
  const line = 'Escalated: The handoff to Ship has waited 3 days to be accepted. Another item waits on it.';
  assert.deepEqual(sent, [`post ops stuck: ${line}`, `dm boss: ${line}`], 'the creator no longer manages pipelines, so only the owner is told');
  assert.equal(rt.escalate('1970-01-11'), false, 'once');
  assert.deepEqual(db.workItems[0].escalated, [`handoff:${7 * day}`]);
});

// Accepting sets or clears the owner in the same op, and every entry it adds is announced
// (docs/specs/2026-12-pipelines-redesign.md, section 9).
async function acceptRig() {
  const { createPipelines } = await import('./pipelineRuntime.ts');
  const stages = [
    { id: 'design', name: 'Design', team: { kind: 'group' as const, id: 'design' }, checklist: [] },
    { id: 'build', name: 'Build', team: { kind: 'group' as const, id: 'build' }, checklist: [] },
    { id: 'qa', name: 'QA', team: { kind: 'group' as const, id: 'qa' }, checklist: [] },
  ];
  const waiting = (id: string, over: Partial<WorkItem> = {}): WorkItem => ({
    id, pipelineId: 'p', title: id, notes: '', stageId: 'design', state: 'active', assignee: 'ann', checks: {}, files: [], links: [], comments: [],
    handoff: { from: 'design', to: 'build', by: 'ann', note: '', at: 1 },
    timeline: [{ kind: 'handoff', from: 'design', to: 'build', note: '', at: 1, by: 'ann' }], createdBy: 'ann', createdAt: 0, updatedAt: 0, ...over,
  });
  const db = {
    pipelines: [{ id: 'p', name: 'Line', description: '', stages, createdBy: 'boss', createdAt: 0, channelId: 'ops' }],
    workItems: [waiting('cleared'), waiting('named'), waiting('self'), waiting('outsider')],
    groups: [
      { id: 'design', handle: 'design', name: 'Design', members: ['ann'] },
      { id: 'build', handle: 'build', name: 'Build', members: ['bo', 'bea'] },
      { id: 'qa', handle: 'qa', name: 'QA', members: ['quinn'] },
    ],
    users: Object.fromEntries([...['ann', 'bo', 'bea', 'quinn'].map((id) => [id, { id, name: id, role: 'member' }]), ['boss', { id: 'boss', name: 'boss', role: 'owner' }]]),
    roles: [],
  };
  const sent: string[] = [];
  const rt = createPipelines({
    db: db as never, onSpace: () => false, spacesFor: () => [], online: () => [], sendToUser: () => undefined, offload: async (f) => f, persist: () => undefined, audit: () => undefined,
    dm: (to, text, itemId) => sent.push(`dm ${to} ${itemId}: ${text.split('\n')[1]}`), post: (ch, text, itemId) => sent.push(`post ${ch} ${itemId}: ${text.split('\n')[1]}`),
    now: () => 5,
  });
  const find = (id: string) => db.workItems.find((i) => i.id === id)!;
  return { rt, db, sent, find };
}

test('accepting clears an assignee who isn’t on the receiving team, and can name who is on it now', async () => {
  const { rt, sent, find } = await acceptRig();
  // Bo (Build) accepts: Ann (Design) was on it and isn't on Build, so she is cleared.
  assert.equal(await rt.handle('bo', { t: 'pipeline', op: 'accept', id: 'cleared' }), undefined);
  assert.equal(find('cleared').stageId, 'build');
  assert.equal(find('cleared').assignee, undefined);
  assert.deepEqual(sent.filter((s) => s.includes(' cleared:')), ['post ops cleared: bo accepted it into Build'], 'the channel still hears it; Ann no longer does');

  // Bo accepts and names Bea: both entries are announced, and Bea hears she has it.
  await rt.handle('bo', { t: 'pipeline', op: 'accept', id: 'named', assignee: 'bea' });
  assert.equal(find('named').assignee, 'bea');
  assert.deepEqual(find('named').timeline.map((e) => e.kind), ['handoff', 'accepted', 'assigned']);
  assert.deepEqual(sent.filter((s) => s.includes(' named:')), [
    'post ops named: bo accepted it into Build',
    'dm bea named: bo accepted it into Build',
    'dm bea named: bo assigned it to bea',
  ]);

  // Naming yourself: no DM about your own doing.
  await rt.handle('bo', { t: 'pipeline', op: 'accept', id: 'self', assignee: 'bo' });
  assert.equal(find('self').assignee, 'bo');
  assert.deepEqual(sent.filter((s) => s.includes(' self:')), ['post ops self: bo accepted it into Build']);

  // Someone who isn't on Build is ignored (and Ann is still cleared).
  await rt.handle('bo', { t: 'pipeline', op: 'accept', id: 'outsider', assignee: 'quinn' });
  assert.equal(find('outsider').stageId, 'build');
  assert.equal(find('outsider').assignee, undefined);
  assert.deepEqual(find('outsider').timeline.map((e) => e.kind), ['handoff', 'accepted']);
  assert.equal(sent.some((s) => s.startsWith('dm quinn')), false);
});

test('a reorder can’t make a waiting handoff skip a stage; a rename still saves', async () => {
  const { rt, db, find } = await acceptRig();
  assert.ok(find('named').handoff?.from, 'stored handoffs carry where they came from');
  const [design, build, qa] = db.pipelines[0].stages;
  assert.match(String(await rt.handle('boss', { t: 'pipeline', op: 'update', id: 'p', stages: [design, qa, build] })), /Accept or take back the handoff into Build first/);
  assert.deepEqual(db.pipelines[0].stages.map((s) => s.id), ['design', 'build', 'qa'], 'nothing changed');
  assert.equal(await rt.handle('boss', { t: 'pipeline', op: 'update', id: 'p', name: 'Line two' }), undefined);
  assert.equal(db.pipelines[0].name, 'Line two');
  assert.equal(await rt.handle('boss', { t: 'pipeline', op: 'update', id: 'p', stages: [design, build, { ...qa, name: 'Testing' }] }), undefined, 'same order, renamed stage');
  assert.equal(db.pipelines[0].stages[2].name, 'Testing');
  // Once nothing is waiting, any order is fine.
  for (const i of db.workItems) i.handoff = undefined;
  assert.equal(await rt.handle('boss', { t: 'pipeline', op: 'update', id: 'p', stages: [design, qa, build] }), undefined);
  assert.deepEqual(db.pipelines[0].stages.map((s) => s.id), ['design', 'qa', 'build']);
});
