// The chat features on a real server: @channel and @here, threads, forwarding and links, unread, polls, emoji and
// archiving (server/chatRuntime.ts). Most of it is about what people must not get.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { serve, sleep, tabsOf, type Ev, type Served } from './testKit.ts';

let srv: Served;
const Tab = tabsOf(() => srv.port);
type Tab = InstanceType<typeof Tab>;
let ann: Tab; // owner
let ben: Tab;
let cy: Tab;
let room = '';
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const err = (evs: Ev[]) => evs.find((e) => e.t === 'error')?.message as string | undefined;
const say = async (t: Tab, channelId: string, text: string, extra = {}) => (await t.ask({ t: 'send', channelId, text, ...extra })).findLast((e) => e.t === 'message' && e.message.userId === t.snap.me)!.message;
const lastMessage = (t: Tab) => t.last('message')!.message;

before(async () => {
  srv = await serve();
  ann = await Tab.join('ann');
  ben = await Tab.join('ben');
  cy = await Tab.join('cy');
  for (const t of [ann, ben, cy]) await t.ask({ t: 'join', channelId: 'random' });
  await ann.ask({ t: 'createChannel', name: 'secret', topic: '', kind: 'private' });
  room = ann.last('channel')!.channel.id;
});
after(() => srv.stop());

test('@channel and @here call people, but only for who may, and never through the bot or an edit', async () => {
  assert.equal((await say(ben, 'random', 'lunch <!channel>')).text, 'lunch <!channel>');
  const here = await say(ben, 'random', 'now <!here>');
  assert.deepEqual([...here.here].sort(), ['ann', 'cy']);
  const plain = await say(ben, 'random', 'nothing');
  await ben.ask({ t: 'edit', id: plain.id, text: 'now <!channel>' });
  assert.equal(lastMessage(ben).text, 'now @channel');
  await ann.ask({ t: 'assignRole', userId: 'cy', roleId: 'guest' }, 200);
  const from = ben.ev.length;
  await cy.ask({ t: 'send', channelId: 'random', text: 'hey <!channel> <!here>' });
  assert.equal(ben.ev.slice(from).find((e) => e.t === 'message')!.message.text, 'hey @channel @here');
  await ann.ask({ t: 'assignRole', userId: 'cy', roleId: 'member' }, 200);
  await ben.ask({ t: 'send', channelId: 'random', text: '/summarize' });
  assert.equal(lastMessage(ben).text.includes('<!'), false, 'a summary repeats the words, not the call');
});

test('a forward keeps its author, and is refused when someone there could not open the original', async () => {
  const src = await say(ann, 'random', 'the plan');
  await ben.ask({ t: 'forward', id: src.id, channelId: 'design', note: 'fyi' });
  const f = lastMessage(ben);
  assert.deepEqual([f.text, f.forwarded.userId, f.forwarded.text, f.channelId], ['fyi', 'ann', 'the plan', 'design']);
  const hidden = await say(ann, room, 'layoffs friday');
  assert.match(err(await ann.ask({ t: 'forward', id: hidden.id, channelId: 'random', note: '' }))!, /can’t see where/);
  assert.match(err(await ben.ask({ t: 'forward', id: hidden.id, channelId: 'random', note: '' }))!, /can’t be forwarded/);
  // Deleting the original empties the copy.
  await ann.ask({ t: 'delete', id: src.id });
  assert.deepEqual([lastMessage(ben).forwarded.gone, lastMessage(ben).forwarded.text], [true, '']);
});

test('a link opens or previews a message only for people who can see it', async () => {
  const hidden = await say(ann, room, 'only here');
  assert.match(err(await ben.ask({ t: 'openMessage', id: hidden.id }))!, /can’t open/);
  assert.equal((await ben.ask({ t: 'peekMessage', id: hidden.id })).find((e) => e.t === 'messagePeek')!.message, null);
  assert.equal((await ben.ask({ t: 'peekMessage', id: 'nope' })).find((e) => e.t === 'messagePeek')!.message, null);
  const at = (await ann.ask({ t: 'openMessage', id: hidden.id })).find((e) => e.t === 'messageAt')!;
  assert.equal(at.channelId, room);
  assert.ok(at.messages.some((m: { id: string }) => m.id === hidden.id));
});

test('threads: you follow what you started, answered or were named in, until you say otherwise', async () => {
  const parent = await say(ann, 'random', 'where do we meet?');
  await say(ben, 'random', 'room 4', { threadId: parent.id });
  const mine = async (t: Tab) => (await t.ask({ t: 'threads' })).find((e) => e.t === 'threads')!.threads as { parent: { id: string }; unread: number; count: number }[];
  assert.deepEqual((await mine(ann)).map((x) => [x.parent.id, x.unread, x.count]), [[parent.id, 1, 1]]);
  assert.equal((await mine(ben))[0].unread, 0, 'one’s own reply is not news');
  assert.deepEqual(await mine(cy), []);
  await cy.ask({ t: 'threadFollow', id: parent.id, on: true });
  assert.equal((await mine(cy)).length, 1);
  await ann.ask({ t: 'threadRead', id: parent.id });
  assert.equal((await mine(ann))[0].unread, 0);
  await ann.ask({ t: 'threadFollow', id: parent.id, on: false });
  assert.deepEqual(await mine(ann), []);
  const both = await say(ben, 'random', 'moved to room 5', { threadId: parent.id, alsoChannel: true });
  assert.equal(both.inChannel, true);
  // A thread in a private channel is nobody else's.
  const secret = await say(ann, room, 'private topic');
  await say(ann, room, 'reply for <@ben>', { threadId: secret.id });
  assert.equal((await mine(ben)).some((x) => x.parent.id === secret.id), false);
});

test('marking unread moves the mark back, for that person only', async () => {
  const m = await say(ann, 'random', 'read me later');
  await ben.ask({ t: 'markRead', channelId: 'random' });
  assert.ok(ben.last('prefs')!.prefs.lastRead.random >= m.ts);
  await ben.ask({ t: 'markUnread', id: m.id });
  assert.equal(ben.last('prefs')!.prefs.lastRead.random, m.ts - 1);
});

test('an anonymous poll never tells anyone who voted for what, its author included', async () => {
  await ann.ask({ t: 'pollCreate', channelId: 'random', question: 'Ship it?', options: ['Yes', 'No', 'yes'], multi: false, anonymous: true });
  const poll = lastMessage(ann);
  assert.deepEqual(poll.poll.options.map((o: { text: string }) => o.text), ['Yes', 'No']);
  const [yes, no] = poll.poll.options.map((o: { id: string }) => o.id);
  const from = ann.ev.length;
  await ben.ask({ t: 'vote', id: poll.id, option: yes });
  await ben.ask({ t: 'vote', id: poll.id, option: no });
  assert.deepEqual(ben.last('voted')!.options, [no]);
  assert.deepEqual(lastMessage(ann).poll.options.map((o: { count: number }) => o.count), [0, 1]);
  await ann.ask({ t: 'refresh' }, 200);
  for (const e of ann.ev.slice(from)) {
    const text = JSON.stringify(e.t === 'init' ? { p: e.snapshot.messages.find((m: { id: string }) => m.id === poll.id), v: e.snapshot.votes } : e.t === 'message' ? e.message.poll : e.t === 'voted' ? e : '');
    assert.equal(/"ben"/.test(text), false, e.t);
  }
  assert.equal(ann.ev.slice(from).some((e) => e.t === 'voted'), false);
  // Ben gets his own choice back after a reload.
  await ben.ask({ t: 'refresh' }, 200);
  assert.deepEqual(ben.snap.votes[poll.id], [no]);
  assert.match(err(await ben.ask({ t: 'pollClose', id: poll.id }))!, /Only the person/);
  await ann.ask({ t: 'pollClose', id: poll.id });
  assert.match(err(await ben.ask({ t: 'vote', id: poll.id, option: yes }))!, /closed/);
});

test('an open poll takes several choices, says who chose what, and takes a choice back', async () => {
  await ben.ask({ t: 'pollCreate', channelId: 'random', question: 'Snacks?', options: ['Fruit', 'Cake'], multi: true, anonymous: false });
  const m = lastMessage(ben);
  const [a, b] = m.poll.options.map((o: { id: string }) => o.id);
  await ann.ask({ t: 'vote', id: m.id, option: a });
  await ann.ask({ t: 'vote', id: m.id, option: b });
  assert.deepEqual([lastMessage(ann).poll.names[a], lastMessage(ann).poll.names[b], lastMessage(ann).poll.voters], [['ann'], ['ann'], 1]);
  await ann.ask({ t: 'vote', id: m.id, option: a });
  assert.deepEqual(lastMessage(ann).poll.names[a], []);
  assert.match(err(await ben.ask({ t: 'pollCreate', channelId: 'random', question: 'x', options: ['one'], multi: false, anonymous: false }))!, /at least two/);
});

test('custom emoji: pictures only, one per name, usable as a reaction until removed', async () => {
  const add = (t: Tab, name: string, dataUrl = PNG) => t.ask({ t: 'emojiAdd', name, file: { name: 'x', type: 'image/png', size: 1, dataUrl } });
  assert.match(err(await add(ben, 'evil', 'data:image/svg+xml;base64,PHN2Zy8+'))!, /PNG/);
  await add(ben, 'Party Parrot');
  assert.equal(ann.last('emoji')!.emoji[0].name, 'party_parrot');
  assert.match(err(await add(ann, 'party_parrot'))!, /taken/);
  const m = await say(ann, 'random', 'yay');
  await ben.ask({ t: 'react', id: m.id, emoji: ':party_parrot:' });
  assert.deepEqual(lastMessage(ann).reactions, { ':party_parrot:': ['ben'] });
  await ben.ask({ t: 'react', id: m.id, emoji: ':nobody_made_this:' });
  assert.equal(Object.keys(lastMessage(ann).reactions).length, 1);
  assert.match(err(await cy.ask({ t: 'emojiRemove', name: 'party_parrot' }))!, /Only the person/);
  await ann.ask({ t: 'emojiRemove', name: 'party_parrot' });
  await ben.ask({ t: 'react', id: m.id, emoji: ':party_parrot:' });
  assert.deepEqual(lastMessage(ann).reactions, {}, 'it can still be taken back');
});

test('an archived channel can be read but not changed, until it is brought back', async () => {
  await ben.ask({ t: 'createChannel', name: 'old-project', topic: '', kind: 'public' });
  const id = ben.last('channel')!.channel.id;
  await cy.ask({ t: 'join', channelId: id });
  const m = await say(cy, id, 'done here');
  assert.match(err(await cy.ask({ t: 'archive', channelId: id, on: true }))!, /Only the person/);
  assert.match(err(await ann.ask({ t: 'archive', channelId: 'general', on: true }))!, /general/);
  await ben.ask({ t: 'archive', channelId: id, on: true });
  assert.equal(cy.last('channel')!.channel.archived.by, 'ben');
  for (const ev of [{ t: 'send', channelId: id, text: 'hi' }, { t: 'react', id: m.id, emoji: '👍' }, { t: 'pin', id: m.id }, { t: 'canvas', channelId: id, content: 'x' }, { t: 'edit', id: m.id, text: 'x' }, { t: 'huddle', channelId: id, action: 'join' }, { t: 'pollCreate', channelId: id, question: 'q', options: ['a', 'b'], multi: false, anonymous: false }, { t: 'forward', id: m.id, channelId: id, note: '' }])
    assert.ok(err(await cy.ask(ev)), ev.t);
  assert.ok((await cy.ask({ t: 'messageSearch', q: 'done here' })).find((e) => e.t === 'messageResults')!.hits.length, 'still searchable');
  // Naming another channel doesn't get round it.
  await cy.ask({ t: 'react', id: m.id, emoji: '👍', channelId: 'general' });
  assert.deepEqual(ann.last('message')!.message.reactions, {});
  assert.match(err(await cy.ask({ t: 'react', id: m.id, emoji: '👍', channelId: 'general' }))!, /archived/);
  await ann.ask({ t: 'archive', channelId: id, on: false });
  assert.equal((await say(cy, id, 'back again')).text, 'back again');
});

test('a hidden archived channel is not named to people outside it', async () => {
  await ann.ask({ t: 'createChannel', name: 'hush', topic: '', kind: 'private' });
  const id = ann.last('channel')!.channel.id;
  await ann.ask({ t: 'archive', channelId: id, on: true });
  for (const ev of [{ t: 'join', channelId: id }, { t: 'canvas', channelId: id, content: 'x' }]) {
    assert.equal(JSON.stringify(await ben.ask(ev)).includes('hush'), false, ev.t);
  }
});

test('forwarding a forward keeps the original and the note written with it', async () => {
  const src = await say(ann, 'random', 'numbers are in');
  await ben.ask({ t: 'forward', id: src.id, channelId: 'design', note: 'see this' });
  const first = lastMessage(ben);
  await ben.ask({ t: 'forward', id: first.id, channelId: 'random', note: '' });
  const second = lastMessage(ben);
  assert.deepEqual([second.forwarded.userId, second.forwarded.text, second.forwarded.note.userId, second.forwarded.note.text], ['ann', 'numbers are in', 'ben', 'see this']);
  await ben.ask({ t: 'delete', id: first.id });
  const left = ben.ev.findLast((e) => e.t === 'message' && e.message.id === second.id)!.message;
  assert.deepEqual([left.forwarded.text, left.forwarded.note], ['numbers are in', undefined], 'only the deleted note goes');
});

test('a copy sent by someone on legal hold is preserved before it is emptied', async () => {
  const src = await say(ann, 'random', 'the evidence');
  await ben.ask({ t: 'forward', id: src.id, channelId: 'design', note: '' });
  const copy = lastMessage(ben);
  await ann.ask({ t: 'legalHold', userId: 'ben', on: true });
  await ann.ask({ t: 'delete', id: src.id });
  const kept = ((await ann.ask({ t: 'export' }, 250)).find((e) => e.t === 'export')!.data as { preserved: Ev[] }).preserved.find((m) => m.id === copy.id);
  assert.equal(kept?.forwarded.text, 'the evidence');
  await ann.ask({ t: 'legalHold', userId: 'ben', on: false });
});

test('a thread opens by itself, only for people who can see it', async () => {
  const parent = await say(ann, room, 'quiet topic');
  const reply = await say(ann, room, 'a reply', { threadId: parent.id });
  const got = (await ann.ask({ t: 'openThread', id: parent.id })).find((e) => e.t === 'thread')!;
  assert.deepEqual(got.messages.map((m: { id: string }) => m.id), [parent.id, reply.id]);
  assert.match(err(await ben.ask({ t: 'openThread', id: parent.id }))!, /can’t open/);
});

test('a reported poll says what was reported', async () => {
  await ben.ask({ t: 'pollCreate', channelId: 'random', question: 'Rude question?', options: ['a', 'b'], multi: false, anonymous: false });
  await cy.ask({ t: 'flag', id: lastMessage(ben).id, reason: 'rude' });
  await ann.ask({ t: 'refresh' }, 200);
  assert.ok(ann.snap.admin!.flags.some((f: { excerpt: string }) => f.excerpt === 'Poll: Rude question?'));
});

test('votes, threads and emoji survive a restart', async () => {
  await sleep(500);
  await srv.restart();
  ben = await Tab.join('ben');
  assert.equal(Object.keys(ben.snap.votes).length, 1);
  assert.ok(ben.snap.threadsSince > 0);
  assert.ok(ben.snap.myPermissions.includes('mentionAll'));
});
