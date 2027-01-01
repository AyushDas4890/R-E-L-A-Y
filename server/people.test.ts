// Closed workspaces, connections and company roles on a real server (docs/specs/2026-12-teams-connections-roles.md).
// This server runs as production does: Relay HQ is closed and nobody is sent into it.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { authCall, emailsTo, serve, sleep, tabsOf, tokenOf, type Ev, type Served } from './testKit.ts';

let srv: Served;
const Tab = tabsOf(() => srv.port);
type Tab = InstanceType<typeof Tab>;

before(async () => {
  srv = await serve({ RELAY_OPEN_HQ: '' });
});
after(() => srv.stop());

const errorIn = (evs: Ev[]) => evs.find((e) => e.t === 'error');
const file = { name: 'notes.txt', type: 'text/plain', size: 3, dataUrl: 'data:text/plain;base64,YWJj' };
let ws = '';
let founder: Tab;
let bea: Tab;

test('nobody is sent into Relay HQ: a newcomer starts a company workspace and owns it', async () => {
  const t = await Tab.open();
  const r = await t.ask({ t: 'auth', token: await tokenOf(srv.port, 'founder') }, 200);
  assert.equal(errorIn(r)?.code, 'no-workspace');
  assert.deepEqual(r.find((e) => e.t === 'workspaces')!.mine, []);
  // Asking for HQ by name doesn't help either: it is invite-only now.
  assert.equal(errorIn(await t.ask({ t: 'auth', token: await tokenOf(srv.port, 'founder'), workspace: 'hq' }, 200))?.code, 'invite-required');
  const made = await t.ask({ t: 'createWorkspace', name: 'Acme' }, 300);
  ws = made.find((e) => e.t === 'workspaceCreated')!.id;
  founder = await Tab.join('founder', ws);
  assert.equal(founder.snap.users.founder.role, 'owner');
  assert.ok(founder.snap.myPermissions.includes('manageRoles'));
  // Everyone gets a handle on their first sign-in.
  assert.equal(founder.last('connections')!.state.me.handle, 'founder');
  t.ws.close();
});

test('someone invited joins and can DM a colleague at once; a guest only after connecting or sharing a channel', async () => {
  await founder.ask({ t: 'inviteCreate' });
  const code = founder.last('admin')!.admin.invites[0].code;
  bea = await Tab.open();
  await bea.ask({ t: 'auth', token: await tokenOf(srv.port, 'bea'), invite: code }, 250);
  assert.equal(bea.snap.workspace.id, ws);
  assert.equal(bea.snap.users.bea.role, 'member');

  const opened = await bea.ask({ t: 'openDM', userId: 'founder' });
  assert.ok(opened.some((e) => e.t === 'channel' && e.channel.id === 'dm-bea-founder'));
  assert.ok((await bea.ask({ t: 'send', channelId: 'dm-bea-founder', text: 'hello' })).some((e) => e.t === 'message'));

  // Blocking still closes it, both ways.
  await founder.ask({ t: 'block', userId: 'bea', on: true });
  assert.match(errorIn(await bea.ask({ t: 'send', channelId: 'dm-bea-founder', text: 'still there?' }))!.message, /can’t message this person/);
  await founder.ask({ t: 'block', userId: 'bea', on: false });

  // A guest sees only the channels they were added to, so they write only to people in those.
  await founder.ask({ t: 'assignRole', userId: 'bea', roleId: 'guest' }, 200);
  for (const channelId of ['general', 'random']) await bea.ask({ t: 'leave', channelId });
  assert.match(errorIn(await bea.ask({ t: 'openDM', userId: 'founder' }))!.message, /Connect with this person first/);
  await bea.ask({ t: 'connect', userId: 'founder' });
  const news = founder.last('connectionNews')!;
  assert.equal(news.kind, 'request');
  assert.equal(news.person.id, 'bea');
  assert.equal(JSON.stringify(founder.last('connections')).includes('@relay.test'), false, 'no emails');
  assert.match(errorIn(await bea.ask({ t: 'openDM', userId: 'founder' }))!.message, /Connect/, 'a pending request is not enough');
  const req = founder.last('connections')!.state.incoming[0];
  await founder.ask({ t: 'connectAnswer', id: req.id, accept: true });
  assert.equal(bea.last('connectionNews')!.kind, 'accepted');
  assert.equal(errorIn(await bea.ask({ t: 'openDM', userId: 'founder' })), undefined);
  // Without the connection, one shared channel is enough.
  await founder.ask({ t: 'disconnect', userId: 'bea' });
  assert.match(errorIn(await bea.ask({ t: 'openDM', userId: 'founder' }))!.message, /Connect/);
  await founder.ask({ t: 'addMember', channelId: 'general', userId: 'bea' }, 200);
  assert.equal(errorIn(await bea.ask({ t: 'openDM', userId: 'founder' })), undefined);
  await founder.ask({ t: 'assignRole', userId: 'bea', roleId: 'member' }, 200);
});

test('search finds handles and whole emails, never part of one, and never someone who blocked you', async () => {
  const ask = async (q: string) => (await bea.ask({ t: 'peopleSearch', q })).find((e) => e.t === 'peopleResults')!.people.map((p: { id: string }) => p.id);
  assert.deepEqual(await ask('@found'), ['founder']);
  assert.deepEqual(await ask('founder@relay.test'), ['founder']);
  assert.deepEqual(await ask('founder@relay'), []);
  assert.equal(JSON.stringify(await bea.ask({ t: 'peopleSearch', q: 'founder' })).includes('@relay.test'), false);
  await founder.ask({ t: 'block', userId: 'bea', on: true });
  assert.deepEqual(await ask('@found'), []);
  assert.match(errorIn(await bea.ask({ t: 'connect', userId: 'founder' }))!.message, /can’t connect/);
  await founder.ask({ t: 'block', userId: 'bea', on: false });
  // A handle can be changed, and the new one shows in the workspace.
  await bea.ask({ t: 'setHandle', handle: '@Bea.Builds' });
  assert.equal(bea.last('connections')!.state.me.handle, 'bea.builds');
  assert.equal(founder.last('user')!.user.handle, 'bea.builds');
  assert.match(errorIn(await bea.ask({ t: 'setHandle', handle: 'founder' }))!.message, /taken/);
});

test('a custom role without "Upload files" can’t attach a file, and every role change is audited', async () => {
  assert.ok((await bea.ask({ t: 'send', channelId: 'general', text: 'with a file', files: [file] }, 300)).some((e) => e.t === 'message'));
  await founder.ask({ t: 'roleSave', role: { id: 'new', name: 'Viewer', color: '#336699', permissions: ['dmMembers'] } });
  const viewer = founder.snap.roles.find((r) => r.name === 'Viewer')!;
  assert.deepEqual(viewer.permissions, ['dmMembers']);
  await founder.ask({ t: 'assignRole', userId: 'bea', roleId: viewer.id });
  assert.equal(bea.snap.users.bea.customRole, viewer.id);
  assert.deepEqual(bea.snap.myPermissions, ['dmMembers']);
  const r = await bea.ask({ t: 'send', channelId: 'general', text: 'another file', files: [file] }, 300);
  assert.match(errorIn(r)!.message, /can’t upload files/);
  assert.equal(r.some((e) => e.t === 'message'), false);
  // Nor create channels, nor change roles.
  assert.match(errorIn(await bea.ask({ t: 'createChannel', name: 'mine', topic: '', kind: 'public' }))!.message, /can’t create channels/);
  assert.match(errorIn(await bea.ask({ t: 'roleSave', role: { id: viewer.id, name: 'Viewer', color: '#336699', permissions: ['dmMembers', 'uploadFiles'] } }))!.message, /Manage roles/);
  const actions = founder.last('admin')!.admin.audit.map((a: { action: string }) => a.action);
  for (const a of ['role.create', 'role.assign']) assert.ok(actions.includes(a), a);
});

test('a channel limited to some roles is invisible to everyone else', async () => {
  const ch = (await founder.ask({ t: 'createChannel', name: 'leads', topic: '', kind: 'public' })).find((e) => e.t === 'channel')!.channel;
  assert.ok(bea.snap.channels[ch.id] || bea.ev.some((e) => e.t === 'channel' && e.channel.id === ch.id), 'public at first');
  await founder.ask({ t: 'channelRoles', channelId: ch.id, roles: ['admin'] }, 250);
  assert.equal(bea.snap.channels[ch.id], undefined);
  assert.equal((await bea.ask({ t: 'join', channelId: ch.id })).some((e) => e.t === 'channel'), false);
  assert.ok(founder.snap.channels[ch.id], 'the owner always sees it');
  assert.match(errorIn(await bea.ask({ t: 'channelRoles', channelId: ch.id, roles: [] }))!.message, /can’t limit/);
});

test('ownership moves only through Transfer ownership', async () => {
  assert.match(errorIn(await founder.ask({ t: 'assignRole', userId: 'bea', roleId: 'owner' }))!.message, /Transfer ownership/);
  assert.match(errorIn(await founder.ask({ t: 'role', userId: 'bea', role: 'owner' }))!.message, /Transfer ownership/);
  assert.match(errorIn(await bea.ask({ t: 'transferOwnership', userId: 'founder' }))!.message, /Only the owner/);
  await founder.ask({ t: 'transferOwnership', userId: 'bea' }, 250);
  assert.equal(bea.snap.users.bea.role, 'owner');
  assert.equal(bea.snap.users.bea.customRole, undefined);
  assert.equal(founder.snap.users.founder.role, 'admin');
  assert.ok(bea.last('admin')!.admin.audit.some((a: { action: string }) => a.action === 'owner.transfer'));
});

test('connections and handles survive a restart', async () => {
  await bea.ask({ t: 'connect', userId: 'founder' });
  const req = founder.last('connections')!.state.incoming[0];
  await founder.ask({ t: 'connectAnswer', id: req.id, accept: true }, 400);
  await srv.restart();
  const again = await Tab.join('bea', ws);
  const state = again.last('connections')!.state;
  assert.equal(state.me.handle, 'bea.builds');
  assert.deepEqual(state.connected.map((p: { id: string }) => p.id), ['founder']);
  assert.ok((await again.ask({ t: 'openDM', userId: 'founder' })).some((e) => e.t === 'channel'));
});

test('asking again and again doesn’t flood someone’s inbox: one request email a day per pair', async () => {
  await founder.ask({ t: 'inviteCreate' });
  const code = founder.last('admin')!.admin.invites.at(-1)!.code;
  const join = async (who: string) => {
    const t = await Tab.open();
    await t.ask({ t: 'auth', token: await tokenOf(srv.port, who), invite: code }, 250);
    return t;
  };
  const dora = await join('dora');
  dora.ws.close();
  const eve = await join('eve');
  await sleep(200);
  for (let i = 0; i < 4; i++) {
    await eve.ask({ t: 'connect', userId: 'dora' }, 150);
    const mine = eve.last('connections')!.state.outgoing.find((o: { person: { id: string } }) => o.person.id === 'dora');
    if (mine) await eve.ask({ t: 'connectWithdraw', id: mine.id }, 150);
  }
  await sleep(200);
  assert.equal(emailsTo(srv.port, 'dora@relay.test').filter((m) => /wants to connect/.test(m.subject)).length, 1);
  eve.ws.close();
});

test('creating workspaces from many tabs at once still stops at the cap', async () => {
  const token = await tokenOf(srv.port, 'fred');
  const tabs: Tab[] = [];
  for (let i = 0; i < 10; i++) {
    const t = await Tab.open();
    await t.ask({ t: 'auth', token }, 150);
    tabs.push(t);
  }
  for (const t of tabs) for (let i = 0; i < 3; i++) t.send({ t: 'createWorkspace', name: `Rush ${i}` });
  await sleep(1500);
  const made = tabs.flatMap((t) => t.ev.filter((e) => e.t === 'workspaceCreated')).length;
  assert.ok(made <= 20, `${made} workspaces made`);
  assert.ok(made >= 1);
  for (const t of tabs) t.ws.close();
});

test('people joining one after another share one welcome that names them; a message in between starts a new one', async () => {
  const owner = await Tab.open();
  const made = await owner.ask({ t: 'auth', token: await tokenOf(srv.port, 'gail') }, 200);
  assert.equal(made.find((e) => e.t === 'error')?.code, 'no-workspace');
  const id = (await owner.ask({ t: 'createWorkspace', name: 'Greeters' }, 300)).find((e) => e.t === 'workspaceCreated')!.id;
  owner.ws.close();
  const gail = await Tab.join('gail', id);
  await gail.ask({ t: 'inviteCreate' });
  const code = gail.last('admin')!.admin.invites[0].code;
  const join = async (who: string) => {
    const t = await Tab.open();
    await t.ask({ t: 'auth', token: await tokenOf(srv.port, who), invite: code }, 250);
    return t;
  };
  // A fresh tab's snapshot, since a joiner's own snapshot comes before the welcome that names them.
  const welcomes = async () => {
    const t = await Tab.join('gail', id);
    t.ws.close();
    return t.snap.messages.filter((m) => m.channelId === 'general' && m.userId === 'relaybot' && /^Welcome, /.test(m.text));
  };
  const hal = await join('hal');
  const ivy = await join('ivy');
  const jo = await join('jo');
  await sleep(150);
  const seen = await welcomes();
  assert.equal(seen.length, 1, seen.map((m) => m.text).join(' | '));
  assert.match(seen[0].text, /^Welcome, <@gail>, <@hal> and 2 others!/);
  // Someone talks; the next person gets a welcome of their own.
  await jo.ask({ t: 'send', channelId: 'general', text: 'hello all' });
  const kim = await join('kim');
  await sleep(150);
  const after = await welcomes();
  assert.equal(after.length, 2);
  assert.match(after[1].text, /^Welcome, <@kim>!/);
  for (const t of [gail, hal, ivy, jo, kim]) t.ws.close();
});

test('a name set in a workspace survives the next sign-in; one never changed follows the account', async () => {
  const token = await tokenOf(srv.port, 'lou');
  const first = await Tab.open();
  await first.ask({ t: 'auth', token }, 200);
  const make = async (name: string) => (await first.ask({ t: 'createWorkspace', name }, 300)).find((e) => e.t === 'workspaceCreated')!.id as string;
  const renamed = await make('Renamed');
  const plain = await make('Plain');
  first.ws.close();

  let t = await Tab.join('lou', renamed);
  assert.equal(t.snap.users.lou.name, 'lou');
  await t.ask({ t: 'profile', name: 'Lou Reyes' });
  t.ws.close();
  (await Tab.join('lou', plain)).ws.close();
  t = await Tab.join('lou', renamed);
  assert.equal(t.snap.users.lou.name, 'Lou Reyes');
  t.ws.close();

  // The account itself gets a new name (a provider sends one the same way).
  assert.ok((await authCall(srv.port, '/update-user', { name: 'Louise' }, { authorization: `Bearer ${token}` })).ok);
  t = await Tab.join('lou', plain);
  assert.equal(t.snap.users.lou.name, 'Louise');
  t.ws.close();
  t = await Tab.join('lou', renamed);
  assert.equal(t.snap.users.lou.name, 'Lou Reyes');
  t.ws.close();
});
