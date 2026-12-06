// Editing your own message is allowed for 15 minutes after it was sent, for everyone, admins included.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { serve, sleep, tabsOf, type Served } from './testKit.ts';

let srv: Served;
let port = 0;
const Tab = tabsOf(() => port);

before(async () => {
  srv = await serve();
  port = srv.port;
});
after(() => srv.stop());

test('a fresh message can be edited and records when', async () => {
  const t = await Tab.join('editor1');
  const sent = (await t.ask({ t: 'send', channelId: 'general', text: 'first draft' })).find((e) => e.t === 'message')!;
  const before = Date.now();
  const back = await t.ask({ t: 'edit', id: sent.message.id, text: 'second draft' });
  const edited = back.find((e) => e.t === 'message')!.message;
  assert.equal(edited.text, 'second draft');
  assert.equal(edited.edited, true);
  assert.ok(typeof edited.editedAt === 'number' && edited.editedAt >= before && edited.editedAt <= Date.now());
  t.ws.close();
});

test('an edit after 15 minutes is refused with an error, even for the workspace owner', async () => {
  // The first person to join is the owner, so this also proves there is no exemption for admins.
  const t = await Tab.join('editor1');
  const sent = (await t.ask({ t: 'send', channelId: 'general', text: 'old news' })).find((e) => e.t === 'message')!;
  const id = sent.message.id;
  await sleep(600); // let the debounced save reach disk
  t.ws.close();
  // Age the message by rewriting its time in the stored document, then start the server again.
  const file = path.join(srv.data, 'db.json');
  const db = JSON.parse(fs.readFileSync(file, 'utf8'));
  const stored = db.messages.find((m: { id: string }) => m.id === id);
  stored.ts = Date.now() - 16 * 60_000;
  fs.writeFileSync(file, JSON.stringify(db));
  await srv.restart();
  const again = await Tab.join('editor1');
  const back = await again.ask({ t: 'edit', id, text: 'too late' });
  assert.match(back.find((e) => e.t === 'error')?.message ?? '', /15-minute editing window/);
  assert.equal(back.some((e) => e.t === 'message'), false);
  const kept = again.snap.messages.find((m) => m.id === id);
  assert.equal(kept?.text, 'old news');
  again.ws.close();
});
