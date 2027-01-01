import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openFilter, parseSearch, searchFilter } from './searchQuery.ts';
import type { Channel, Message, User } from './types.ts';

const now = Date.parse('2027-01-10T12:00:00Z');
const user = (id: string, name: string, handle = id) => ({ id, name, handle }) as User;
const users = { ann: user('ann', 'Ann Lee'), ben: user('ben', 'Ben Annis'), cy: user('cy', 'Cy') };
const channels = {
  launch: { id: 'launch', name: 'launch', kind: 'public', members: [] }, later: { id: 'later', name: 'launch-later', kind: 'public', members: [] },
  dm: { id: 'dm', name: 'dm', kind: 'dm', members: ['ann', 'cy'] },
} as unknown as Record<string, Channel>;
const msg = (over: Partial<Message>) => ({ id: 'm', channelId: 'launch', userId: 'ann', text: 'the plan', ts: now, reactions: {}, ...over }) as Message;
const finds = (q: string, m: Partial<Message> = {}, me = 'cy') => searchFilter(parseSearch(q, now, 0), users, channels, me)(msg(m));

test('filters come out of the words, quoted names whole', () => {
  const q = parseSearch('budget from:@ann in:#launch has:files "exact"', now, 0);
  assert.deepEqual([q.text, q.from, q.in, q.has, q.filtered], ['budget "exact"', ['ann'], ['launch'], ['file'], true]);
  assert.deepEqual(parseSearch('from:"Ann Lee" plan', now, 0).from, ['ann lee']);
  const plain = parseSearch('has:been from: https://x.y/in:z', now, 0);
  assert.deepEqual([plain.filtered, plain.text], [false, 'has:been from: https://x.y/in:z'], 'what is no filter stays a word');
});

test('from: takes a handle or any part of a name, and me', () => {
  assert.equal(finds('from:ann'), true);
  assert.equal(finds('from:lee'), true);
  assert.equal(finds('from:cy'), false);
  assert.equal(finds('from:me', { userId: 'cy' }), true);
  assert.equal(finds('from:nobody'), false, 'a name nobody has finds nothing, not everything');
});

test('in: takes a channel, the other person of a DM, or dm', () => {
  assert.equal(finds('in:launch'), true);
  assert.equal(finds('in:launch', { channelId: 'later' }), true, 'the start of a name is enough');
  assert.equal(finds('in:ann', { channelId: 'dm' }), true);
  assert.equal(finds('in:dm'), false);
});

test('has:, before: and after: narrow further, and all of them together', () => {
  assert.equal(finds('has:link', { text: 'see https://x.y' }), true);
  assert.equal(finds('has:image', { files: [{ name: 'a.pdf', type: 'application/pdf', size: 1 }] }), false);
  assert.equal(finds('before:2027-01-10', { ts: now - 86_400_000 }), true);
  assert.equal(finds('before:2027-01-10'), false);
  assert.equal(finds('after:today'), true);
  assert.equal(finds('after:yesterday before:today', { ts: now - 86_400_000 }), true);
  assert.equal(finds('plan from:ann in:launch'), true);
  assert.equal(finds('plans from:ann in:launch'), false);
});

test('a day starts where the asker is', () => {
  // 90 minutes into January 10 in India, still January 9 in UTC.
  const late = Date.parse('2027-01-09T20:00:00Z');
  assert.equal(parseSearch('after:today', late, -330).after, Date.parse('2027-01-09T18:30:00Z'));
  assert.equal(parseSearch('before:2027-02-31', now, 0).filtered, false, 'no such day');
});

test('the filter being typed is known, for suggestions', () => {
  assert.deepEqual(openFilter('plan from:@an'), { key: 'from', part: 'an', start: 5 });
  assert.deepEqual(openFilter('in:'), { key: 'in', part: '', start: 0 });
  assert.equal(openFilter('from:ann plan'), null);
});
