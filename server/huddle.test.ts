// Huddle moderation: only people who may moderate huddles can mute someone for everyone or disconnect them.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { serve, tabsOf, type Served } from './testKit.ts';

let srv: Served;
let port = 0;
const Tab = tabsOf(() => port);

before(async () => {
  srv = await serve();
  port = srv.port;
});
after(() => srv.stop());

test('an admin can mute a participant for everyone and disconnect them; a member cannot', async () => {
  const boss = await Tab.join('boss'); // first in, so the owner
  const worker = await Tab.join('worker');
  const workerId = worker.snap.me;
  const bossId = boss.snap.me;
  await boss.ask({ t: 'huddle', channelId: 'general', action: 'join' });
  await worker.ask({ t: 'huddle', channelId: 'general', action: 'join' }, 200);

  const refused = await worker.ask({ t: 'huddleModerate', channelId: 'general', userId: bossId, action: 'mute' });
  assert.match(refused.find((e) => e.t === 'error')?.message ?? '', /moderate huddles/);
  assert.equal(boss.ev.some((e) => e.t === 'huddleModerated'), false);

  const muted = await boss.ask({ t: 'huddleModerate', channelId: 'general', userId: workerId, action: 'mute' }, 200);
  assert.equal(muted.some((e) => e.t === 'error'), false);
  const told = worker.last('huddleModerated');
  assert.equal(told?.action, 'mute');
  assert.equal(told?.byName, 'boss');

  await boss.ask({ t: 'huddleModerate', channelId: 'general', userId: workerId, action: 'disconnect' }, 250);
  assert.equal(worker.last('huddleModerated')?.action, 'disconnect');
  assert.equal(worker.last('huddleCall')?.channelId, null);
  const huddle = boss.last('huddles')?.huddles.find((h: { channelId: string }) => h.channelId === 'general');
  assert.deepEqual(huddle?.participants, [bossId]);
  boss.ws.close();
  worker.ws.close();
});
