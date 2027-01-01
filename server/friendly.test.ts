// What makes Relay easier to live with, on a real server: undo, search filters, statuses that end, quiet hours, push
// keys of its own, and bringing a Slack workspace along.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { serve, sleep, tabsOf, type Ev, type Served } from './testKit.ts';

let srv: Served;
const Tab = tabsOf(() => srv.port);
type Tab = InstanceType<typeof Tab>;
let ann: Tab; // owner
let ben: Tab;
const err = (evs: Ev[]) => evs.find((e) => e.t === 'error')?.message as string | undefined;
const say = async (t: Tab, channelId: string, text: string, extra = {}) => (await t.ask({ t: 'send', channelId, text, ...extra })).findLast((e) => e.t === 'message' && e.message.userId === t.snap.me)!.message;
const fresh = async (who: string) => { const t = await Tab.join(who); t.ws.close(); return t.snap; };

before(async () => {
  srv = await serve();
  ann = await Tab.join('ann');
  ben = await Tab.join('ben');
  for (const t of [ann, ben]) await t.ask({ t: 'join', channelId: 'random' });
});
after(() => srv.stop());

test('a deleted message comes back whole, with its thread, votes and forwards, for whoever deleted it', async () => {
  const before = await say(ben, 'random', 'older');
  const m = await say(ben, 'random', 'keep me');
  await say(ann, 'random', 'a reply', { threadId: m.id });
  await ann.ask({ t: 'forward', id: m.id, channelId: 'design', note: '' });
  const copy = ann.last('message')!.message.id;
  await say(ben, 'random', 'newer');
  await ben.ask({ t: 'delete', id: m.id });
  assert.equal(ann.ev.findLast((e) => e.t === 'message' && e.message.id === copy)!.message.forwarded.gone, true);
  assert.match(err(await ann.ask({ t: 'undelete', id: m.id }))!, /too late/, 'not for someone else');
  await ben.ask({ t: 'undelete', id: m.id });
  const snap = await fresh('ann');
  const room = snap.messages.filter((x) => x.channelId === 'random' && !x.system).map((x) => x.text);
  assert.deepEqual(room.slice(-4), ['older', 'keep me', 'a reply', 'newer'], 'back in its place');
  assert.equal(snap.messages.find((x) => x.id === copy)!.forwarded!.text, 'keep me');
  assert.ok(before.id);
  assert.match(err(await ben.ask({ t: 'undelete', id: m.id }))!, /too late/, 'once');
});

test('message search takes filters, and they never reach further than the asker may', async () => {
  await say(ann, 'random', 'budget for spring');
  await say(ben, 'random', 'budget https://x.test/plan');
  await ann.ask({ t: 'createChannel', name: 'board', topic: '', kind: 'private' });
  await say(ann, ann.last('channel')!.channel.id, 'budget cuts');
  const found = async (t: Tab, q: string) => (await t.ask({ t: 'messageSearch', q, tz: 0 }, 200)).find((e) => e.t === 'messageResults')!.hits.map((m: { text: string }) => m.text);
  assert.deepEqual(await found(ben, 'budget from:ann'), ['budget for spring']);
  assert.deepEqual(await found(ben, 'budget has:link'), ['budget https://x.test/plan']);
  assert.deepEqual(await found(ben, 'in:board'), []);
  assert.deepEqual(await found(ann, 'in:board'), ['budget cuts']);
  assert.deepEqual(await found(ben, 'budget before:2020-01-01'), []);
});

test('quiet hours are kept with the person’s settings, and junk is refused', async () => {
  const quiet = { from: '22:00', to: '08:00', weekends: true, tz: 'Asia/Kolkata' };
  await ben.ask({ t: 'setQuiet', quiet });
  assert.deepEqual(ben.last('prefs')!.prefs.quiet, quiet);
  await ben.ask({ t: 'setQuiet', quiet: { ...quiet, from: 'late' } });
  assert.deepEqual((await fresh('ben')).prefs.quiet, quiet);
  await ben.ask({ t: 'setQuiet', quiet: null });
  assert.equal(ben.last('prefs')!.prefs.quiet, undefined);
});

test('a status keeps its end; one without words or already over has none', async () => {
  const until = Date.now() + 3_600_000;
  await ben.ask({ t: 'profile', status: { emoji: '📅', text: 'In a meeting', until } });
  assert.deepEqual(ann.last('user')!.user.status, { emoji: '📅', text: 'In a meeting', until });
  await ben.ask({ t: 'profile', status: { emoji: '', text: '', until } });
  assert.deepEqual(ann.last('user')!.user.status, { emoji: '', text: '' });
  await ben.ask({ t: 'profile', status: { emoji: '☕', text: 'Coffee', until: Date.now() - 5 } });
  assert.deepEqual(ann.last('user')!.user.status, { emoji: '☕', text: 'Coffee' });
});

test('a status clears itself when its time is up', async () => {
  await ben.ask({ t: 'profile', status: { emoji: '☕', text: 'Coffee', until: Date.now() + 300 } });
  for (let i = 0; i < 80 && ann.last('user')!.user.status.text; i++) await sleep(250);
  assert.deepEqual(ann.last('user')!.user.status, { emoji: '', text: '' });
});

test('the server makes its own push keys once and keeps them', async () => {
  const key = async () => (await (await fetch(`http://127.0.0.1:${srv.port}/api/push-key`)).json() as { key: string }).key;
  const first = await key();
  assert.match(first, /^[\w-]{80,}$/);
  assert.ok(fs.existsSync(path.join(srv.data, 'push-keys.json')));
  await srv.restart();
  assert.equal(await key(), first);
  ann = await Tab.join('ann');
  ben = await Tab.join('ben');
});

const people = [{ id: 'U1', name: 'Ann Slack', email: 'ANN@relay.test' }, { id: 'U2', name: 'Zoe Slack', email: 'zoe@relay.test', title: 'Designer' }];
const channels = [{ id: 'C1', name: 'random', topic: '', private: false, members: ['U1', 'U2'] }, { id: 'C2', name: 'old-team', topic: 'Old', private: true, members: ['U2'] }];
const at = (daysAgo: number, n = 1) => `${Math.floor(Date.now() / 1000) - daysAgo * 86_400}.00000${n}`;
const step = async (t: Tab, ev: object) => (await t.ask({ t: 'slackImport', ...ev }, 200)).find((e) => e.t === 'slackImported')!;

test('a Slack export comes in: known people by email, old messages in order, nothing marked unread', async () => {
  assert.match((await step(ben, { op: 'start', people, channels })).error ?? '', /manage this workspace/);
  assert.equal((await step(ann, { op: 'start', people, channels })).added, 2);
  const parent = at(400);
  const messages = [
    { ts: parent, user: 'U2', text: 'hello <@U1> <!channel>', reactions: [{ emoji: '🎉', users: ['U1', 'U9'] }] },
    { ts: at(399), user: 'U1', text: 'an answer', thread: parent },
    { ts: at(1), user: 'U9', text: 'from nobody' },
    { ts: '99999999999.000001', user: 'U1', text: 'from the future' },
    { ts: 'soon', user: 'U1', text: 'no time' },
  ];
  assert.equal((await step(ann, { op: 'messages', channel: 'C1', messages })).added, 2);
  assert.equal((await step(ann, { op: 'messages', channel: 'C2', messages: [{ ts: at(300), user: 'U2', text: 'just us' }] })).added, 1);
  await step(ann, { op: 'finish' });
  const snap = ben.snap;
  const [first, second] = snap.messages.filter((m) => m.channelId === 'random' && m.id.startsWith('slack-'));
  assert.deepEqual([first.text, first.userId, first.reactions], ['hello <@ann> @channel', 'slack-U2', { '🎉': ['ann'] }]);
  assert.deepEqual([second.userId, second.threadId], ['ann', first.id], 'a known email is the person here');
  assert.ok(snap.prefs.lastRead.random >= first.ts);
  assert.equal(snap.users['slack-U2'].inactive, true);
  assert.equal(JSON.stringify(snap).includes('zoe@relay.test'), false, 'the address stays on the server');
  assert.equal(snap.messages.some((m) => m.text === 'just us'), false, 'a private channel stays private');
});

test('importing the same export again adds nothing twice', async () => {
  await step(ann, { op: 'start', people, channels });
  assert.equal(((await step(ann, { op: 'messages', channel: 'C2', messages: [{ ts: at(300), user: 'U2', text: 'just us' }, { ts: at(299), user: 'U2', text: 'new since' }] })).added ?? 0) >= 1, true);
  await step(ann, { op: 'finish' });
  const names = Object.values((await fresh('ann')).channels).map((c) => c.name).filter((n) => n.startsWith('old-team'));
  assert.deepEqual(names, ['old-team']);
});

test('whoever joins with that email gets what they wrote, and their private channels', async () => {
  const zoe = await Tab.join('zoe');
  const mine = zoe.snap.messages.filter((m) => m.userId === 'zoe').map((m) => m.text);
  assert.ok(mine.includes('just us'), mine.join());
  assert.equal(zoe.snap.users['slack-U2'], undefined);
  assert.ok(Object.values(zoe.snap.channels).some((c) => c.name === 'old-team'));
  await sleep(100);
  assert.equal(ben.snap.messages.find((m) => m.text.startsWith('hello'))!.userId, 'zoe');
});

test('an import never writes into a channel the importer can’t see, or opens a private one', async () => {
  await ben.ask({ t: 'createChannel', name: 'bens-own', topic: '', kind: 'private' });
  const own = ben.last('channel')!.channel.id;
  await step(ann, { op: 'start', people, channels: [{ id: 'C7', name: 'bens-own', topic: '', private: true, members: [] }, { id: 'C8', name: 'general', topic: '', private: true, members: [] }] });
  await step(ann, { op: 'messages', channel: 'C7', messages: [{ ts: at(5), user: 'U1', text: 'sneaky' }] });
  await step(ann, { op: 'messages', channel: 'C8', messages: [{ ts: at(5), user: 'U1', text: 'was private in Slack' }] });
  await step(ann, { op: 'finish' });
  const seen = await fresh('ben');
  assert.equal(seen.messages.some((m) => m.channelId === own && m.text === 'sneaky'), false);
  assert.equal(seen.messages.some((m) => m.text === 'was private in Slack'), false, 'a private channel doesn’t land in a public one of the same name');
});
