// Regressions found by using the app as several people at once (alpha test, January 2027).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { serve, tabsOf, tokenOf, type Ev, type Served } from './testKit.ts';

let srv: Served;
const Tab = tabsOf(() => srv.port);
type Tab = InstanceType<typeof Tab>;
let ann: Tab; // owner
let ben: Tab;
let cy: Tab;
const err = (evs: Ev[]) => evs.find((e) => e.t === 'error')?.message as string | undefined;
const messages = (evs: Ev[]) => evs.filter((e) => e.t === 'message').map((e) => e.message);
const say = async (t: Tab, channelId: string, text: string, extra = {}) => messages(await t.ask({ t: 'send', channelId, text, ...extra })).findLast((m) => m.userId === t.snap.me)!;

before(async () => {
  srv = await serve();
  ann = await Tab.join('ann');
  ben = await Tab.join('ben');
  cy = await Tab.join('cy');
  for (const t of [ann, ben, cy]) await t.ask({ t: 'join', channelId: 'random' });
});
after(() => srv.stop());

test('people already here see a newcomer in the default channels', async () => {
  const from = ann.ev.length;
  await Tab.join('dee');
  const seen = ann.ev.slice(from).filter((e) => e.t === 'channel' && e.channel.id === 'general').at(-1);
  assert.ok(seen?.channel.members.includes('dee'));
});

test('a reminder and its mistakes are answered to the person alone, in the thread they asked from', async () => {
  const parent = await say(ben, 'random', 'parent');
  const from = ann.ev.length;
  const asked = messages(await ben.ask({ t: 'send', channelId: 'random', text: '/remind me ask for a raise in 2 hours', threadId: parent.id }));
  assert.match(asked.at(-1)!.text, /ask for a raise.*in 2h/);
  assert.deepEqual([asked.at(-1)!.threadId, asked.at(-1)!.onlyYou], [parent.id, true]);
  await ben.ask({ t: 'send', channelId: 'random', text: '/remind nonsense' });
  await ben.ask({ t: 'send', channelId: 'random', text: '/remind #nowhere x in 1m' });
  assert.deepEqual(messages(ann.ev.slice(from)), [], 'nobody else hears about it');
  assert.equal(ben.last('scheduled')!.list.length, 1);
  await ben.ask({ t: 'unschedule', id: ben.last('scheduled')!.list[0].id });
});

test('a reminder for a channel says when in words, not in the server’s own clock', async () => {
  const told = messages(await ben.ask({ t: 'send', channelId: 'random', text: '/remind #general ship notes in 2h' })).at(-1)!;
  assert.match(told.text, /#general in 2h/);
  await ben.ask({ t: 'unschedule', id: ben.last('scheduled')!.list[0].id });
});

test('a command that only changes the text keeps the files and “also send to channel”', async () => {
  const parent = await say(ben, 'random', 'parent two');
  const m = await say(ben, 'random', '/shrug no idea', { threadId: parent.id, alsoChannel: true, files: [{ name: 'a.txt', type: 'text/plain', size: 2, dataUrl: 'data:text/plain;base64,aGk=' }] });
  assert.deepEqual([m.text, m.inChannel, m.files?.length], ['no idea ¯\\_(ツ)_/¯', true, 1]);
});

test('in an admins-only channel everyone can still answer in threads, and nothing more', async () => {
  const news = await say(ann, 'random', 'big news');
  await ann.ask({ t: 'channelPolicy', channelId: 'random', postingPolicy: 'admins' });
  assert.match(err(await ben.ask({ t: 'send', channelId: 'random', text: 'me too' }))!, /Only admins/);
  const reply = await say(ben, 'random', 'congrats', { threadId: news.id, alsoChannel: true });
  assert.deepEqual([reply.threadId, reply.inChannel], [news.id, undefined]);
  await ben.ask({ t: 'edit', id: reply.id, text: 'congratulations' });
  assert.equal(messages(ann.ev).at(-1)!.text, 'congratulations');
  const topic = ann.snap.channels.random.topic;
  assert.match(err(await ben.ask({ t: 'send', channelId: 'random', text: '/topic mine now', threadId: news.id }))!, /Only admins/);
  assert.equal((await Tab.join('ann')).snap.channels.random.topic, topic);
  await ann.ask({ t: 'channelPolicy', channelId: 'random', postingPolicy: 'everyone' });
});

test('deleting the only role a channel is limited to does not open it to everyone', async () => {
  await ann.ask({ t: 'roleSave', role: { id: 'new', name: 'Board', color: '#123456', permissions: [] } }, 200);
  const board = ann.last('init')!.snapshot.roles.find((r: { name: string }) => r.name === 'Board')!.id;
  await ann.ask({ t: 'createChannel', name: 'boardroom', topic: '', kind: 'public' });
  const room = ann.last('channel')!.channel.id;
  await ann.ask({ t: 'channelRoles', channelId: room, roles: [board] }, 200);
  await ann.ask({ t: 'teamspace', op: 'create', name: 'Board papers', kind: 'open' }, 200);
  await ann.ask({ t: 'teamspace', op: 'update', id: ann.last('teamspaces')!.list.find((x: { name: string }) => x.name === 'Board papers').id, roles: [board] }, 200);
  const space = (t: Tab) => t.snap.teamspaces.find((x) => x.name === 'Board papers');
  assert.equal(ben.snap.channels[room], undefined);
  await ann.ask({ t: 'roleDelete', id: board }, 250);
  assert.equal(ben.snap.channels[room], undefined, 'still closed to members');
  assert.ok(ann.snap.channels[room]);
  assert.ok(space(ann), 'the space was made');
  assert.equal(space(ben), undefined, 'and its space is closed to members too');
});

test('removing a reported message keeps the whole thread for a legal hold', async () => {
  const parent = await say(ben, 'random', 'reported');
  await say(cy, 'random', 'a held reply', { threadId: parent.id });
  await ann.ask({ t: 'legalHold', userId: 'cy', on: true });
  const before = ann.last('admin')!.admin.preservedCount;
  await cy.ask({ t: 'flag', id: parent.id, reason: 'x' });
  const flag = ann.last('admin')!.admin.flags.at(-1);
  await ann.ask({ t: 'resolveFlag', id: flag.id, removeMessage: true });
  assert.equal(ann.last('admin')!.admin.preservedCount, before + 1);
  await ann.ask({ t: 'legalHold', userId: 'cy', on: false });
});

test('a scheduled message that can no longer go out comes back to its writer', async () => {
  await ben.ask({ t: 'schedule', channelId: 'random', text: 'for later', at: Date.now() + 700 });
  await ann.ask({ t: 'channelPolicy', channelId: 'random', postingPolicy: 'admins' });
  const got = messages(await ben.ask({ t: 'typing', channelId: 'random' }, 2200)).at(-1);
  assert.match(got?.text ?? '', /couldn’t post your scheduled message in #random[\s\S]*for later/);
  assert.equal(got!.channelId, 'dm-ben-relaybot');
  await ann.ask({ t: 'channelPolicy', channelId: 'random', postingPolicy: 'everyone' });
});

test('a summary names people without calling them again', async () => {
  await say(ben, 'random', 'hello <@ann> see `this`');
  const sum = messages(await ben.ask({ t: 'send', channelId: 'random', text: '/summarize' })).at(-1)!;
  assert.equal(sum.text.includes('<@'), false);
  assert.match(sum.text, /hello @ann/i);
});

test('an invite that has ended is said so, also to someone who is in another workspace', async () => {
  const t = await Tab.open();
  const token = await tokenOf(srv.port, 'ben');
  const got = await t.ask({ t: 'auth', token, invite: 'not-a-code' }, 300);
  assert.ok(got.some((e) => e.t === 'init'), 'they still get in where they belong');
  assert.match(err(got)!, /invite doesn’t work/);
});

test('a 10 MB file, the most a page offers to take, does not cut the connection', async () => {
  await ann.ask({ t: 'pageCreate', parentId: null, title: 'Files' }, 200);
  const id = ann.last('pageCreated')!.id as string;
  await ann.ask({ t: 'pageGet', id }, 200);
  await ann.ask({ t: 'blockOps', id, ops: [{ op: 'insert', parent: null, after: null, block: { id: 'f1', type: 'file', text: [], children: [], rev: 0 } }] }, 200);
  const bytes = Buffer.alloc(10 * 1024 * 1024, 65);
  const got = await ann.ask({ t: 'pageUpload', id, blockId: 'f1', file: { name: 'big.bin', type: 'application/octet-stream', size: bytes.length, dataUrl: `data:application/octet-stream;base64,${bytes.toString('base64')}` } }, 2500);
  // No file storage on this test server, so it answers that; what counts is that it answers.
  assert.ok(got.some((e) => e.t === 'pageUploaded') || /upload failed/.test(err(got) ?? ''), 'the connection was cut');
});

test('a channel can be renamed and given a topic by who may, and never to a name that is taken', async () => {
  await ben.ask({ t: 'createChannel', name: 'Launch Plan', topic: '', kind: 'public' });
  const id = ben.last('channel')!.channel.id as string;
  assert.equal(ben.last('channel')!.channel.name, 'launch-plan');
  await cy.ask({ t: 'join', channelId: id });
  assert.match(err(await cy.ask({ t: 'channelEdit', channelId: id, name: 'mine' }))!, /Only the person who made/);
  assert.match(err(await ben.ask({ t: 'channelEdit', channelId: id, name: 'Random' }))!, /already exists/);
  await ben.ask({ t: 'channelEdit', channelId: id, name: 'Launch 2027' });
  await cy.ask({ t: 'channelEdit', channelId: id, topic: 'ship it' });
  assert.deepEqual([ann.last('channel')!.channel.name, ann.last('channel')!.channel.topic], ['launch-2027', 'ship it']);
  await cy.ask({ t: 'channelEdit', channelId: id, topic: '' });
  assert.equal(ann.last('channel')!.channel.topic, '');
  const stranger = await Tab.join('eve');
  assert.match(err(await stranger.ask({ t: 'channelEdit', channelId: id, topic: 'x' }))!, /can't change the topic/);
});

test('a wrong code typed on Home says so and stays on Home', async () => {
  const t = await Tab.open();
  const got = await t.ask({ t: 'auth', token: await tokenOf(srv.port, 'ben'), workspace: 'home', invite: 'nope-nope' }, 300);
  assert.match(err(got)!, /invite doesn’t work/);
  assert.ok(got.some((e) => e.t === 'home') && !got.some((e) => e.t === 'init'));
});

test('a company workspace keeps to its own sign-up policy: domains and the role for new people', async () => {
  const boss = await Tab.join('boss');
  await boss.ask({ t: 'createWorkspace', name: 'Policy Co' }, 400);
  const id = boss.last('workspaceCreated')!.id as string;
  assert.equal((await Tab.join('fay', id)).last('init'), undefined, 'the owner seat waits for who made it');
  const own = await Tab.join('boss', id);
  assert.equal(own.snap.users.boss.role, 'owner');
  await own.ask({ t: 'settings', settings: { inviteOnly: false, allowedDomains: ['acme.test'], defaultRole: 'guest' } });
  const code = (t: Tab) => t.ev.filter((e) => e.t === 'error').at(-1)?.code;
  const outsider = await Tab.join('fay', id);
  assert.deepEqual([code(outsider), outsider.last('init')], ['domain', undefined], 'an address outside the list is refused');
  await own.ask({ t: 'inviteCreate' });
  const invite = own.last('admin')!.admin.invites.at(-1).code;
  const t = await Tab.open();
  await t.ask({ t: 'auth', token: await tokenOf(srv.port, 'fay'), invite }, 300);
  assert.equal(t.snap.users.fay.role, 'guest', 'an invite still lets them in, in the role for new people');
  await own.ask({ t: 'settings', settings: { inviteOnly: true, allowedDomains: ['relay.test'], defaultRole: 'member' } });
  const colleague = await Tab.join('gil', id);
  assert.equal(colleague.snap.users.gil.role, 'member', 'people from the company’s own domain need no invite');
});
