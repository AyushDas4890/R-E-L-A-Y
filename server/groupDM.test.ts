// Group DMs on a real server: who may start one, who may post, and that strangers stay out.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { serve, tabsOf, tokenOf, type Ev, type Served } from './testKit.ts';

let srv: Served;
const Tab = tabsOf(() => srv.port);
type Tab = InstanceType<typeof Tab>;

before(async () => { srv = await serve({ RELAY_OPEN_HQ: '' }); });
after(() => srv.stop());

const errorIn = (evs: Ev[]) => evs.find((e) => e.t === 'error');

async function join(name: string, code: string): Promise<Tab> {
  const t = await Tab.open();
  await t.ask({ t: 'auth', token: await tokenOf(srv.port, name), invite: code }, 250);
  return t;
}

test('a group starts with people the starter may message, and everyone in it can post', async () => {
  const t = await Tab.open();
  await t.ask({ t: 'auth', token: await tokenOf(srv.port, 'gina') }, 200);
  const ws = (await t.ask({ t: 'createWorkspace', name: 'Groups' }, 300)).find((e) => e.t === 'workspaceCreated')!.id;
  t.ws.close();
  const gina = await Tab.join('gina', ws);
  await gina.ask({ t: 'inviteCreate' });
  const code = gina.last('admin')!.admin.invites[0].code;
  const hal = await join('hal', code);
  const ivy = await join('ivy', code);
  const jon = await join('jon', code);
  // A guest who shares no channel with hal can't start a group with him; colleagues can.
  await gina.ask({ t: 'assignRole', userId: 'jon', roleId: 'guest' }, 200);
  for (const channelId of ['general', 'random']) await jon.ask({ t: 'leave', channelId });
  assert.match(errorIn(await jon.ask({ t: 'openGroupDM', userIds: ['hal', 'ivy'] }))!.message, /Connect with everyone first/);
  // two people is a plain DM
  assert.ok(errorIn(await gina.ask({ t: 'openGroupDM', userIds: ['hal'] })));

  const opened = await gina.ask({ t: 'openGroupDM', userIds: ['hal', 'ivy'] });
  const id = opened.find((e) => e.t === 'groupDMOpened')!.channelId;
  const ch = opened.find((e) => e.t === 'channel' && e.channel.id === id) as Extract<Ev, { t: 'channel' }>;
  assert.deepEqual([...ch.channel.members].sort(), ['gina', 'hal', 'ivy']);
  assert.ok((await hal.ask({ t: 'send', channelId: id, text: 'hi all' })).some((e) => e.t === 'message'));
  assert.ok((await ivy.ask({ t: 'send', channelId: id, text: 'hello' })).some((e) => e.t === 'message'));
  // jon is not in it: he can't post, and never got it
  assert.equal(jon.ev.some((e) => e.t === 'channel' && e.channel.id === id), false);
  assert.equal((await jon.ask({ t: 'send', channelId: id, text: 'let me in' })).some((e) => e.t === 'message'), false);

  // the same people again open the same group
  const again = await gina.ask({ t: 'openGroupDM', userIds: ['ivy', 'hal'] });
  assert.equal(again.find((e) => e.t === 'groupDMOpened')!.channelId, id);
  // a block inside the group stops posting
  await ivy.ask({ t: 'block', userId: 'hal', on: true });
  assert.match(errorIn(await hal.ask({ t: 'send', channelId: id, text: 'still here?' }))!.message, /blocked/);
});
