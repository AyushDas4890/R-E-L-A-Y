// Searching messages on the server: every message a person can see (older ones too), by text or file name, and
// nothing from a conversation they can't see.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { serve, tabsOf, type Served } from './testKit.ts';

let srv: Served;
const Tab = tabsOf(() => srv.port);
before(async () => { srv = await serve(); });
after(() => srv.stop());

test('message search finds what you can see, by text or file name, and nothing else', async () => {
  const ann = await Tab.join('ann');
  const dan = await Tab.join('dan');
  await ann.ask({ t: 'send', channelId: 'general', text: 'The zebra budget is approved' }, 200);
  await ann.ask({ t: 'send', channelId: 'general', text: 'Plan attached', files: [{ name: 'zebra-plan.txt', type: 'text/plain', size: 3, dataUrl: 'data:text/plain;base64,YWJj' }] }, 300);
  const secret = (await ann.ask({ t: 'createChannel', name: 'zebra-secret', topic: '', kind: 'private' }, 200)).find((e) => e.t === 'channel')!.channel;
  await ann.ask({ t: 'send', channelId: secret.id, text: 'zebra secret plans' }, 200);

  const results = async (tab: InstanceType<typeof Tab>, q: string) => (await tab.ask({ t: 'messageSearch', q }, 250)).find((e) => e.t === 'messageResults');
  const forDan = await results(dan, 'zebra');
  assert.deepEqual(forDan!.hits.map((m: { text: string }) => m.text), ['Plan attached', 'The zebra budget is approved'], 'newest first, by file name too, nothing from the private channel');
  const forAnn = await results(ann, 'ZEBRA');
  assert.equal(forAnn!.hits.length, 3);
  assert.equal(await results(dan, 'z'), undefined, 'too short a query gets no answer');
  ann.ws.close();
  dan.ws.close();
});
