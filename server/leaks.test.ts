// What people must not learn, or do, in a workspace they do belong to: private channels through Relay Bot, admin
// data through a small role, other people's conversations through a permission, and email sign-in while it is off.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { authCall, emailOf, lastEmail, PASSWORD, serve, sleep, tabsOf, tokenOf, type Ev, type Served } from './testKit.ts';

let srv: Served;
const Tab = tabsOf(() => srv.port);
type Tab = InstanceType<typeof Tab>;
let boss: Tab;
let mia: Tab;
let secretRoom = '';

const texts = (evs: Ev[]) => evs.filter((e) => e.t === 'message').map((e) => e.message.text as string);

before(async () => {
  srv = await serve();
  boss = await Tab.join('boss');
  mia = await Tab.join('mia');
  await boss.ask({ t: 'createChannel', name: 'board', topic: '', kind: 'private' });
  secretRoom = Object.values(boss.last('channel')!.channel ? { c: boss.last('channel')!.channel } : {}).find((c) => c.name === 'board')!.id;
  await boss.ask({ t: 'send', channelId: secretRoom, text: 'zanzibar means the merger closes friday' });
});
after(() => srv.stop());

test('Relay Bot never repeats a private channel where people outside it can read the answer', async () => {
  for (const text of ['<@relaybot> what does zanzibar mean?', '/explain zanzibar']) {
    const from = mia.ev.length;
    await boss.ask({ t: 'send', channelId: 'general', text }, 200);
    const seen = texts(mia.ev.slice(from));
    assert.ok(seen.length, 'the bot answered');
    assert.equal(seen.some((t) => t.includes('merger')), false, text);
  }
  // Asked inside that channel, or privately, it still answers.
  assert.ok(texts(await boss.ask({ t: 'send', channelId: secretRoom, text: '/explain zanzibar' }, 200)).some((t) => t.includes('merger')));
  await boss.ask({ t: 'openDM', userId: 'relaybot' });
  assert.ok(texts(await boss.ask({ t: 'send', channelId: 'dm-boss-relaybot', text: 'when does the zanzibar merger happen?' }, 200)).some((t) => t.includes('merger')));
});

test('a role gets only the admin data its permissions are for', async () => {
  const msg = (await mia.ask({ t: 'send', channelId: 'general', text: 'please review' })).find((e) => e.t === 'message')!.message;
  await mia.ask({ t: 'flag', id: msg.id, reason: 'private reason' });
  await boss.ask({ t: 'inviteCreate' });
  const code = boss.last('admin')!.admin.invites[0].code as string;
  const give = async (name: string, permissions: string[]) => {
    await boss.ask({ t: 'roleSave', role: { id: 'new', name, color: '#336699', permissions } });
    const role = boss.snap.roles.find((r) => r.name === name)!;
    await boss.ask({ t: 'assignRole', userId: 'mia', roleId: role.id }, 200);
    await boss.ask({ t: 'legalHold', userId: 'mia', on: true });
  };
  await give('Greeter', ['inviteMembers']);
  for (const admin of [mia.snap.admin!, mia.last('admin')!.admin]) {
    assert.equal(admin.invites.length, 1, 'invites are what this role is for');
    assert.deepEqual([admin.flags, admin.audit, admin.legalHolds], [[], [], []]);
  }
  await give('Role keeper', ['manageRoles']);
  for (const admin of [mia.snap.admin!, mia.last('admin')!.admin]) {
    assert.ok(admin.audit.length, 'the audit log is for people who manage roles');
    assert.deepEqual([admin.flags, admin.invites, admin.legalHolds], [[], [], []]);
    assert.equal(JSON.stringify(admin).includes(code), false, 'an invite code in the log would be a way in');
  }
  assert.ok(boss.last('admin')!.admin.flags.length, 'the owner still has everything');
});

test('“Delete others’ messages” doesn’t reach into conversations the person can’t open', async () => {
  const hidden = boss.ev.findLast((e) => e.t === 'message' && e.message.channelId === secretRoom && e.message.userId === 'boss')!.message;
  await boss.ask({ t: 'roleSave', role: { id: 'new', name: 'Moderator', color: '#336699', permissions: ['deleteMessages'] } });
  await boss.ask({ t: 'assignRole', userId: 'mia', roleId: boss.snap.roles.find((r) => r.name === 'Moderator')!.id }, 200);
  const open = (await boss.ask({ t: 'send', channelId: 'general', text: 'delete me' })).find((e) => e.t === 'message')!.message;
  const from = boss.ev.length;
  await mia.ask({ t: 'delete', id: hidden.id });
  await mia.ask({ t: 'delete', id: open.id });
  assert.deepEqual(boss.ev.slice(from).filter((e) => e.t === 'messageDeleted').map((e) => e.id), [open.id]);
});

test('while email sign-in is off the server refuses it, whatever the page shows, and sends nothing', async () => {
  const off = await serve({ RELAY_EMAIL_SIGN_IN: '0' });
  try {
    const email = 'victim@example.com';
    for (const [route, body] of [
      ['/sign-up/email', { email, password: PASSWORD, name: 'V' }],
      ['/sign-in/email', { email, password: PASSWORD }],
      ['/request-password-reset', { email, redirectTo: '/reset' }],
      ['/reset-password', { token: 'x', newPassword: PASSWORD }],
      ['/send-verification-email', { email }],
    ] as const) {
      const r = await authCall(off.port, route, body);
      assert.equal(r.status, 403, route);
      assert.equal(((await r.json()) as { code?: string }).code, 'EMAIL_SIGN_IN_OFF', route);
    }
    assert.equal(lastEmail(off.port, email), undefined);
    assert.equal(((await (await fetch(`http://127.0.0.1:${off.port}/api/sign-in-options`)).json()) as { email: boolean }).email, false);
  } finally {
    await off.stop();
  }
});

test('nobody’s inbox can be flooded with confirmation emails, even from many addresses', async () => {
  const email = emailOf('flooded');
  await authCall(srv.port, '/sign-up/email', { email, password: PASSWORD, name: 'F' });
  let refused = 0;
  for (let i = 0; i < 30; i++) {
    const r = await authCall(srv.port, '/send-verification-email', { email }, { 'x-forwarded-for': `203.0.113.${i}` });
    if (r.status === 429) refused += 1;
  }
  await sleep(200);
  assert.ok(refused >= 20, `${refused} of 30 refused`);
});

test('what providers give the server is not kept readable in the database', async () => {
  const { createAuthStore, emptyAuthDoc } = await import('./authStore.ts');
  const { createRelayAuth } = await import('./betterAuth.ts');
  const store = await createAuthStore({ load: async () => emptyAuthDoc(), save: async () => undefined });
  const relay = createRelayAuth({ env: {}, store, mail: null, legacy: () => new Map(), reserved: new Set() });
  assert.equal(relay.auth.options.account?.encryptOAuthTokens, true);
  assert.ok(fs.existsSync(path.join(srv.data, 'auth.json')) && (await tokenOf(srv.port, 'boss')));
});
