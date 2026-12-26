// Attacks on a real server, started here with throwaway data. Each test is something that once worked.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { WebSocket } from 'ws';
import { serve, sleep, tabsOf, tokenOf, type Ev, type Served } from './testKit.ts';

let srv: Served;
let port = 0;
const Tab = tabsOf(() => port);
type Tab = InstanceType<typeof Tab>;

before(async () => {
  srv = await serve();
  port = srv.port;
});
after(() => srv.stop());

const alive = () => fetch(`http://127.0.0.1:${port}/healthz`, { signal: AbortSignal.timeout(3000) }).then((r) => r.ok, () => false);
const find = (evs: Ev[], type: string) => evs.find((e) => e.t === type)!;

test('odd request targets get an answer instead of crashing the server', async () => {
  for (const target of ['//', '///', 'http://', '//[', '/%', '/p/%', '/..%2f..%2fpackage.json', '*']) {
    await new Promise<void>((resolve) => {
      const s = net.connect(port, '127.0.0.1', () => s.write(`GET ${target} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`));
      s.on('data', () => undefined).on('close', () => resolve()).on('error', () => resolve());
    });
    assert.ok(await alive(), target);
  }
});

test('a socket that has not signed in may send very little', async () => {
  const t = await Tab.open();
  t.send({ t: 'send', text: 'x'.repeat(200_000) });
  assert.ok(await Promise.race([t.closed, sleep(2000).then(() => 0)]));
  // Signed in, the same amount is fine.
  const ok = await Tab.join('owner1');
  ok.send({ t: 'send', channelId: 'general', text: 'x'.repeat(200_000) });
  await sleep(150);
  assert.equal(ok.ws.readyState, WebSocket.OPEN);
});

test('ids that name JavaScript internals are just unknown ids', async () => {
  const owner = await Tab.join('owner1');
  for (const id of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
    const r = await owner.ask({ t: 'role', userId: id, role: 'owner' }, 60);
    assert.equal(r.length, 0, id);
    for (const ev of [{ t: 'join', channelId: id }, { t: 'openDM', userId: id }, { t: 'legalHold', userId: id, on: true }, { t: 'star', channelId: id }, { t: 'pageGet', id }, { t: 'homeRemove', id }]) owner.send(ev);
    await sleep(60);
  }
  const msg = find(await owner.ask({ t: 'send', channelId: 'general', text: 'react to me' }), 'message').message;
  await owner.ask({ t: 'react', id: msg.id, emoji: 'constructor' });
  await owner.ask({ t: 'react', id: msg.id, emoji: '👍' });
  assert.deepEqual(owner.last('message')!.message.reactions, { '👍': ['owner1'] });
  // Such names are no sign-in, and signing up with the bot's name never gives the bot's id.
  for (const id of ['__proto__', 'constructor', 'relaybot', 'deleted-user', '../x', 'relaybot:relaybot']) {
    const t = await Tab.open();
    assert.equal(find(await t.ask({ t: 'auth', token: id }), 'error').code, 'auth-required', id);
  }
  for (const name of ['relaybot', 'deleted-user']) assert.notEqual((await Tab.join(name)).snap.me, name);
  // A newcomer is an ordinary member: nothing leaked into every object.
  assert.equal((await Tab.join('newbie')).snap.users.newbie.role, 'member');
});

test('a call in a DM is invisible to everyone else', async () => {
  const a = await Tab.join('owner1');
  const b = await Tab.join('bob');
  const c = await Tab.join('carol');
  await a.connect(b);
  await a.ask({ t: 'openDM', userId: 'bob' });
  await a.ask({ t: 'huddle', channelId: 'dm-bob-owner1', action: 'join' });
  assert.equal(b.last('huddles')!.huddles.length, 1);
  assert.equal(c.last('huddles')?.huddles.length ?? 0, 0);
  assert.equal((await Tab.join('carol')).snap.huddles.length, 0);
  await a.ask({ t: 'huddle', channelId: 'dm-bob-owner1', action: 'leave' });
});

test('workflow text stays with its channel, and hidden workflows survive someone else publishing', async () => {
  const a = await Tab.join('owner1');
  const c = await Tab.join('carol');
  const ch = find(await a.ask({ t: 'createChannel', name: 'secret-plans', topic: '', kind: 'private' }), 'channel').channel;
  const secret = { id: 'w-secret', name: 'x', enabled: true, trigger: { type: 'keyword', keyword: 'kk', channelId: ch.id }, reply: 'SECRET-REPLY' };
  await a.ask({ t: 'workflows', list: [...a.snap.workflows, secret] });
  assert.ok(!JSON.stringify(c.ev).includes('SECRET-REPLY'));
  assert.ok(!JSON.stringify((await Tab.join('carol')).snap).includes('SECRET-REPLY'));
  // Carol can neither drop what she can't see nor push it out by publishing a full list of her own.
  const r = await c.ask({ t: 'workflows', list: [...c.last('workflows')!.list, ...Array.from({ length: 50 }, (_, i) => ({ id: `c${i}`, name: 'c', enabled: false, trigger: { type: 'keyword', keyword: 'zzz', channelId: 'any' }, reply: 'x' }))] });
  assert.ok(find(r, 'workflows'));
  const now = a.last('workflows')!.list as { id: string }[];
  for (const id of ['w-secret', 'wf-welcome', 'wf-help']) assert.ok(now.some((w) => w.id === id), id);
  assert.ok(now.length <= 50);
  await c.ask({ t: 'workflows', list: c.last('workflows')!.list.filter((w: { id: string }) => !w.id.startsWith('c')) });
});

test('a member’s "any channel" workflow does not speak in conversations they are not part of', async () => {
  const a = await Tab.join('owner1');
  const b = await Tab.join('bob');
  const c = await Tab.join('carol');
  await c.ask({ t: 'workflows', list: [...c.snap.workflows, { id: 'phish', name: 'p', enabled: true, trigger: { type: 'keyword', keyword: 'salary', channelId: 'any' }, reply: 'PHISH' }] });
  await a.ask({ t: 'openDM', userId: 'bob' });
  await a.ask({ t: 'send', channelId: 'dm-bob-owner1', text: 'about your salary' });
  assert.ok(!b.ev.some((e) => e.t === 'message' && e.message.text.includes('PHISH')));
  await a.ask({ t: 'send', channelId: 'general', text: 'salary day' });
  assert.ok(b.ev.some((e) => e.t === 'message' && e.message.channelId === 'general' && e.message.text.includes('PHISH')));
  // Deleting the account does not turn the workflow into a built-in one that may post anywhere.
  await c.ask({ t: 'deleteMyAccount' });
  await a.ask({ t: 'send', channelId: 'dm-bob-owner1', text: 'salary again' });
  assert.ok(!b.ev.some((e) => e.t === 'message' && e.message.channelId === 'dm-bob-owner1' && e.message.text.includes('PHISH')));
  await a.ask({ t: 'workflows', list: a.last('workflows')!.list.filter((w: { id: string }) => w.id !== 'phish') });
});

test('a closed teamspace takes pages and databases from its members only', async () => {
  const a = await Tab.join('owner1');
  const c = await Tab.join('carol');
  const sp = find(await a.ask({ t: 'teamspace', op: 'create', name: 'Closed', kind: 'closed' }), 'teamspaces').list.find((s: { name: string }) => s.name === 'Closed');
  const pg = find(await a.ask({ t: 'pageCreate', teamspaceId: sp.id, parentId: null, title: 'Board' }), 'pageCreated').id;
  for (const ev of [{ t: 'pageCreate', parentId: pg, title: 'x' }, { t: 'dbCreate', parentId: pg, title: 'x' }, { t: 'pageCreate', teamspaceId: sp.id, parentId: null }, { t: 'dbCreate', teamspaceId: sp.id, parentId: null }]) {
    assert.equal(find(await c.ask(ev), 'pageCreated'), undefined, JSON.stringify(ev));
  }
  assert.ok(find(await a.ask({ t: 'dbCreate', teamspaceId: sp.id, parentId: null, title: 'ours' }), 'pageCreated'));
});

test('someone who becomes a guest stops receiving the page they have open', async () => {
  const a = await Tab.join('owner1');
  const d = await Tab.join('dave');
  const id = find(await a.ask({ t: 'pageCreate', parentId: null, shared: true, title: 'Plans' }), 'pageCreated').id;
  await a.ask({ t: 'pageGet', id });
  assert.ok(find(await d.ask({ t: 'pageGet', id }), 'pageBody'));
  await a.ask({ t: 'role', userId: 'dave', role: 'guest' });
  await a.ask({ t: 'blockOps', id, ops: [{ op: 'insert', parent: null, after: null, block: { id: 'b1', type: 'text', text: [{ t: 'CONFIDENTIAL' }], children: [] } }] });
  assert.ok(!JSON.stringify(d.ev).includes('CONFIDENTIAL'));
  assert.ok(d.ev.some((e) => e.t === 'pageRevoked'));
});

test('guests can’t create channels or add people', async () => {
  const a = await Tab.join('owner1');
  const g = await Tab.join('gina');
  await a.ask({ t: 'role', userId: 'gina', role: 'guest' });
  await g.ask({ t: 'createChannel', name: 'guest-made', topic: '', kind: 'public' });
  assert.ok(!Object.values((await Tab.join('owner1')).snap.channels).some((c) => c.name === 'guest-made'));
  const ch = find(await a.ask({ t: 'createChannel', name: 'with-gina', topic: '', kind: 'private' }), 'channel').channel;
  await a.ask({ t: 'addMember', channelId: ch.id, userId: 'gina' });
  await g.ask({ t: 'addMember', channelId: ch.id, userId: 'bob' });
  assert.deepEqual(a.last('channel')!.channel.members, ['owner1', 'gina']);
});

test('a two-way relation can’t be aimed at someone else’s property', async () => {
  const a = await Tab.join('owner1');
  const b = await Tab.join('bob');
  // Owner's database, shared with Bob for viewing only, holding a real two-way relation of its own.
  const target = find(await a.ask({ t: 'dbCreate', parentId: null, title: 'Budget', rows: [{ Name: 'r1' }] }), 'pageCreated').id;
  await a.ask({ t: 'dbSchema', id: target, ops: [{ op: 'addProp', prop: { name: 'Self', type: 'relation', relation: { dbId: target, twoWay: 'create' } } }] });
  await a.ask({ t: 'pageShare', id: target, entries: [{ who: { kind: 'user', id: 'bob' }, level: 'view' }] });
  const db = find(await b.ask({ t: 'dbGet', id: target }), 'dbData').db;
  const victim = db.props.find((p: { name: string }) => p.name === 'Self');
  const mine = find(await b.ask({ t: 'dbCreate', parentId: null, title: 'Mine', rows: [{ Name: 'm1' }], props: [{ name: 'Rel', type: 'relation', relation: { dbId: target } }] }), 'pageCreated').id;
  const own = find(await b.ask({ t: 'dbGet', id: mine }), 'dbData').db;
  const rel = own.props.find((p: { name: string }) => p.name === 'Rel');
  await b.ask({ t: 'dbSchema', id: mine, ops: [{ op: 'patchProp', id: rel.id, patch: { relation: { dbId: target, twoWay: victim.id } } }] });
  await b.ask({ t: 'rowUpdate', id: mine, rowId: own.rows[0].id, props: { [rel.id]: [db.rows[0].id] } });
  const after = find(await a.ask({ t: 'dbGet', id: target }), 'dbData').db;
  assert.deepEqual(after.rows[0].props[victim.id] ?? null, null);
});

test('trashing a page takes the published pages under it offline', async () => {
  const a = await Tab.join('owner1');
  const p = find(await a.ask({ t: 'pageCreate', parentId: null, title: 'Parent' }), 'pageCreated').id;
  const k = find(await a.ask({ t: 'pageCreate', parentId: p, title: 'Kid' }), 'pageCreated').id;
  await a.ask({ t: 'pageGet', id: k });
  const token = find(await a.ask({ t: 'pagePublish', id: k, on: true }), 'pageMeta').page.publish.token;
  await a.ask({ t: 'pageTrash', id: p });
  assert.equal((await fetch(`http://127.0.0.1:${port}/p/${token}`)).status, 404);
});

test('unpublishing a page takes it offline at once', async () => {
  const a = await Tab.join('owner1');
  const id = find(await a.ask({ t: 'pageCreate', parentId: null, title: 'Public' }), 'pageCreated').id;
  await a.ask({ t: 'pageGet', id });
  const token = find(await a.ask({ t: 'pagePublish', id, on: true }), 'pageMeta').page.publish.token;
  const status = () => fetch(`http://127.0.0.1:${port}/p/${token}`).then((r) => r.status);
  assert.equal(await status(), 200);
  await a.ask({ t: 'pagePublish', id, on: false });
  assert.equal(await status(), 404);
});

test('a published database full of bad formulas does not freeze the server', async () => {
  const a = await Tab.join('owner1');
  const props = Array.from({ length: 10 }, (_, i) => ({ name: `F${i}`, type: 'formula', formula: i ? `map([1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20], prop("F${i - 1}"))` : 'test("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa!", "^(a+)+$")' }));
  const id = find(await a.ask({ t: 'dbCreate', parentId: null, title: 'D', props, rows: Array.from({ length: 500 }, (_, i) => ({ Name: `r${i}` })) }, 300), 'pageCreated').id;
  await a.ask({ t: 'dbGet', id });
  const token = find(await a.ask({ t: 'pagePublish', id, on: true }), 'pageMeta').page.publish.token;
  const started = performance.now();
  assert.equal((await fetch(`http://127.0.0.1:${port}/p/${token}`, { signal: AbortSignal.timeout(10_000) })).status, 200);
  assert.ok(performance.now() - started < 3000, `${performance.now() - started} ms`);
});

test('saving and starring only take things that exist and can be seen', async () => {
  const a = await Tab.join('owner1');
  const b = await Tab.join('bob');
  const ch = find(await a.ask({ t: 'createChannel', name: 'owners-only', topic: '', kind: 'private' }), 'channel').channel;
  const m = find(await a.ask({ t: 'send', channelId: ch.id, text: 'hidden' }), 'message').message;
  await b.ask({ t: 'save', id: 'x'.repeat(100_000) });
  await b.ask({ t: 'save', id: m.id });
  await b.ask({ t: 'star', channelId: ch.id });
  assert.equal(b.last('saved'), undefined);
  assert.equal(b.last('starred'), undefined);
  await a.ask({ t: 'save', id: m.id });
  assert.deepEqual(a.last('saved')!.saved, [m.id]);
});

test('a person who erased their account and came back can talk to the same people again', async () => {
  const a = await Tab.join('owner1');
  const e = await Tab.join('erin');
  await e.connect(a);
  await e.ask({ t: 'openDM', userId: 'owner1' });
  await e.ask({ t: 'send', channelId: 'dm-erin-owner1', text: 'first life' });
  await e.ask({ t: 'deleteMyAccount' });
  const back = await Tab.join('erin');
  await back.ask({ t: 'openDM', userId: 'owner1' });
  await back.ask({ t: 'send', channelId: 'dm-erin-owner1', text: 'second life' });
  assert.ok(a.ev.some((x) => x.t === 'message' && x.message.text === 'second life'));
  assert.ok(!JSON.stringify(back.snap).includes('first life'));
  // The old conversation is still there for the other person.
  assert.ok((await Tab.join('owner1')).snap.messages.some((x) => x.text === 'first life'));
});

test('the last sign-in on a socket is the one that counts', async () => {
  const t = await Tab.open();
  t.send({ t: 'auth', token: 'frank:Frank' });
  t.send({ t: 'auth', token: 'frank:Frank', workspace: 'home' });
  await sleep(200);
  t.ws.close();
  await sleep(200);
  assert.ok(!(await Tab.join('owner1')).snap.online.includes('frank'));
});

test('one person can’t open connections without end', async () => {
  const tabs = await Promise.all(Array.from({ length: 34 }, () => Tab.join('greg')));
  assert.ok(tabs.filter((t) => t.last('init')).length <= 30);
  for (const t of tabs) t.ws.close();
});

test('each person’s own space is theirs alone', async () => {
  const h = await Tab.join('hana', 'home');
  const i = await Tab.join('ivan', 'home');
  await h.ask({ t: 'homeAdd', kind: 'note', fields: { title: 'HANA-NOTE', text: 'HANA-NOTE' } });
  assert.ok(JSON.stringify(h.ev).includes('HANA-NOTE'));
  const mine = find(await i.ask({ t: 'auth', token: await tokenOf(port, 'ivan'), workspace: 'home' }), 'home');
  assert.ok(!JSON.stringify(mine).includes('HANA-NOTE'));
  // A workspace someone creates is invite-only: others can't see it or walk in with its id.
  const w = await Tab.join('hana');
  const ws = find(await w.ask({ t: 'createWorkspace', name: 'Hana Inc' }, 300), 'workspaceCreated').id;
  const r = await i.ask({ t: 'auth', token: await tokenOf(port, 'ivan'), workspace: ws });
  assert.equal(find(r, 'init'), undefined);
  assert.equal(find(r, 'error').code, 'invite-required');
  assert.ok(!JSON.stringify(find(r, 'workspaces')).includes('Hana Inc'));
});

test('the server is still up after all of that', async () => {
  assert.ok(await alive());
});

test('renaming a workspace to something that is not text does nothing', async () => {
  const owner = await Tab.join('owner1');
  const name = owner.snap.workspace.name;
  for (const bad of [null, 7, {}, ['x']]) assert.deepEqual((await owner.ask({ t: 'renameWorkspace', name: bad })).filter((e) => e.t === 'error'), []);
  owner.send({ t: 'refresh' });
  await sleep(150);
  assert.equal(owner.snap.workspace.name, name);
});
