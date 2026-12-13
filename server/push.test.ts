import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_SUBS, addSub, cleanSub, createPusher, mayPush, pushPayload } from './push.ts';
import type { Channel, Message, User, UserPrefs } from '../src/types.ts';

const keys = { p256dh: 'B'.repeat(87), auth: 'A'.repeat(22) };

test('a subscription needs an https endpoint and both keys; nothing else is kept', () => {
  const ok = cleanSub({ endpoint: 'https://push.example/abc', keys, extra: 'x' }, 5);
  assert.deepEqual(ok, { endpoint: 'https://push.example/abc', keys, at: 5 });
  assert.equal(cleanSub({ endpoint: 'http://push.example/abc', keys }, 5), null);
  assert.equal(cleanSub({ endpoint: 'https://push.example/abc', keys: { p256dh: 'short', auth: keys.auth } }, 5), null);
  assert.equal(cleanSub({ endpoint: 'https://push.example/abc', keys: { ...keys, auth: 'bad key!' } }, 5), null);
  assert.equal(cleanSub('nope', 5), null);
});

test('subscribing again replaces the old entry, and only the newest few are kept', () => {
  let list = [cleanSub({ endpoint: 'https://p/1', keys }, 1)!];
  list = addSub(list, cleanSub({ endpoint: 'https://p/1', keys }, 2)!);
  assert.equal(list.length, 1);
  assert.equal(list[0].at, 2);
  for (let i = 2; i < 10; i++) list = addSub(list, cleanSub({ endpoint: `https://p/${i}`, keys }, i)!);
  assert.equal(list.length, MAX_SUBS);
  assert.equal(list.at(-1)!.endpoint, 'https://p/9');
});

test('muted channels, Do Not Disturb and bots get no push', () => {
  const user = { id: 'u', name: 'Ann' } as User;
  const prefs = { levels: { quiet: 'mute' }, dndUntil: 0 } as unknown as UserPrefs;
  assert.equal(mayPush(user, prefs, 'general', 10), true);
  assert.equal(mayPush(user, prefs, 'quiet', 10), false);
  assert.equal(mayPush(user, { ...prefs, dndUntil: 20 }, 'general', 10), false);
  assert.equal(mayPush({ ...user, bot: true }, prefs, 'general', 10), false);
  assert.equal(mayPush({ ...user, inactive: true }, prefs, 'general', 10), false);
});

test('the notification names who and where, one tag per conversation', () => {
  const users = { ann: { id: 'ann', name: 'Ann' } } as unknown as Record<string, User>;
  const ch = { id: 'launch', name: 'launch', kind: 'public', members: [] } as unknown as Channel;
  const p = pushPayload({ id: 'm', userId: 'ann', channelId: 'launch', text: 'Ship it\nnow', ts: 1 } as Message, ch, users, 'ws1');
  assert.deepEqual(p, { title: 'Ann in #launch', body: 'Ship it now', tag: 'relay-launch', url: '/?ws=ws1&channel=launch' });
  const dm = { id: 'dm-a-b', name: 'dm-a-b', kind: 'dm', members: ['ann', 'bob'] } as unknown as Channel;
  assert.equal(pushPayload({ id: 'm', userId: 'ann', channelId: 'dm-a-b', text: 'hi', ts: 1 } as Message, dm, users, 'ws1').title, 'Ann');
});

test('push is off without keys', () => {
  assert.equal(createPusher({}).on, false);
  assert.equal(createPusher({ RELAY_VAPID_PUBLIC_KEY: 'x', RELAY_VAPID_PRIVATE_KEY: 'y' }).on, false, 'bad keys turn it off, not crash');
});
