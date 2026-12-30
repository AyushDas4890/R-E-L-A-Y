// The pure parts of the chat features: threads, call-outs, links to messages, polls and the emoji list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isFor } from './callouts.ts';
import { customName, emojiName } from './customEmoji.ts';
import { emojiByName, EMOJI_GROUPS, fillEmoji, findEmoji } from './emojiData.ts';
import { decodeMentions, encodeMentions } from './mentions.ts';
import { linkedMessage, messageLink, messageLinkId } from './messageLink.ts';
import { menuQuery } from './composerMenu.ts';
import { cleanPoll, myVotes, tally, vote } from './polls.ts';
import { cleanRoles, withNewPermission } from './roles.ts';
import { threadsOf } from './threads.ts';
import { notePeeked, peekedMessage } from './peeked.ts';
import type { Channel, Message, Poll } from './types.ts';

const msg = (id: string, userId: string, ts: number, more: Partial<Message> = {}): Message => ({ id, channelId: 'c', userId, text: id, ts, reactions: {}, ...more });
const ch: Channel = { id: 'c', name: 'c', topic: '', kind: 'public', members: ['ann', 'ben'], createdAt: 0 };

test('followed threads come unread first, then by the latest reply', () => {
  const list = [
    msg('old', 'ann', 1), msg('r1', 'ben', 2, { threadId: 'old' }),
    msg('new', 'ann', 3), msg('r2', 'ben', 10, { threadId: 'new' }),
    msg('other', 'cy', 4), msg('r3', 'ben', 20, { threadId: 'other' }),
    msg('named', 'cy', 5, { text: 'ask <@ann>' }), msg('r4', 'ben', 30, { threadId: 'named' }),
  ];
  const ids = (since: number, prefs?: Parameters<typeof threadsOf>[2]) => threadsOf(list, 'ann', prefs, [], since).map((t) => [t.parent.id, t.unread]);
  assert.deepEqual(ids(5), [['named', 1], ['new', 1], ['old', 0]]);
  assert.deepEqual(ids(5, { follow: { named: false, other: true }, read: { new: 10 } }), [['other', 1], ['new', 0], ['old', 0]]);
});

test('@channel is for its members, @here only for who was online', () => {
  assert.equal(isFor({ text: '<!channel>' }, ch, 'ben', []), true);
  assert.equal(isFor({ text: '<!channel>' }, ch, 'outsider', []), false);
  assert.equal(isFor({ text: '<!here>', here: ['ann'] }, ch, 'ben', []), false);
  const field = decodeMentions('hi <!channel>', {}, []);
  assert.equal(field.text, 'hi @channel');
  assert.equal(encodeMentions(field.text, field.mentions), 'hi <!channel>');
});

test('only links to this Relay count as links to a message', () => {
  const id = '5e646e2e-316d-4465-ac89-4e5a46a5a6eb';
  const link = messageLink('https://relay.example', 'ws 1', id);
  assert.equal(messageLinkId(link, 'https://relay.example'), id);
  assert.equal(messageLinkId(link, 'https://evil.example'), null);
  assert.equal(messageLinkId(`https://relay.example/?m=<script>`, 'https://relay.example'), null);
  assert.equal(linkedMessage(`see ${link}.`, 'https://relay.example'), id);
});

test('votes: one choice moves, several add up, and names stay out of an anonymous poll', () => {
  let n = 0;
  const poll = cleanPoll({ question: 'q', options: ['a', 'b'], anonymous: true }, () => `o${n++}`) as Poll;
  let votes = vote(poll, {}, 'o0', 'ann')!;
  votes = vote(poll, votes, 'o1', 'ann')!;
  assert.deepEqual(myVotes(votes, 'ann'), ['o1']);
  const shown = tally(poll, votes);
  assert.deepEqual([shown.voters, shown.options.map((o) => o.count), shown.names], [1, [0, 1], undefined]);
  assert.equal(vote({ ...poll, closed: true }, votes, 'o0', 'ben'), null);
  assert.equal(vote(poll, votes, 'nope', 'ben'), null);
});

test('emoji: found by name or word, each name once, and typed after a colon', () => {
  assert.equal(emojiByName('tada'), '🎉');
  assert.equal(findEmoji('heart')[0].name, 'heart');
  assert.ok(findEmoji('launch').some((e) => e.char === '🚀'));
  const names = EMOJI_GROUPS.flatMap((g) => g.list.map((e) => e.name));
  assert.equal(new Set(names).size, names.length);
  assert.equal(emojiName(':Party Parrot!:'), 'party_parrot');
  assert.equal(customName(':ok:'), 'ok');
  assert.equal(customName('👍'), null);
  assert.deepEqual(menuQuery('go :ta', 6), { kind: 'emoji', query: 'ta', from: 3 });
  assert.equal(menuQuery('at 10:30', 8), null, 'a time is not an emoji');
});

test('a new permission reaches the roles it fits, once', () => {
  const roles = withNewPermission(cleanRoles([{ id: 'member', name: 'Member', permissions: ['uploadFiles'] }, { id: 'viewer', name: 'Viewer', permissions: ['dmMembers'] }, { id: 'lead', name: 'Lead', permissions: ['manageChannels'] }]), 'mentionAll');
  assert.deepEqual(roles.filter((r) => r.permissions.includes('mentionAll')).map((r) => r.id), ['owner', 'admin', 'member', 'lead']);
});

test('a finished :name: becomes its emoji, but not in code, links or times', () => {
  assert.equal(fillEmoji('Shipped :tada: :tada::fire:'), 'Shipped 🎉 🎉🔥');
  for (const same of ['`:tada:`', '```\n:tada:\n```', 'https://x.example/:tada:', 'at 10:100:20', ':no_such_emoji_here:']) assert.equal(fillEmoji(same), same);
  assert.equal(fillEmoji(':tada:', [{ name: 'tada' }]), ':tada:', 'the workspace’s own comes first');
});

test('a preview goes with its message, and with the session', () => {
  notePeeked({ t: 'messagePeek', id: 'm1', message: msg('m1', 'ann', 1) });
  notePeeked({ t: 'messagePeek', id: 'r1', message: msg('r1', 'ann', 2, { threadId: 'm1' }) });
  notePeeked({ t: 'message', message: msg('m1', 'ann', 1, { text: 'edited' }) });
  assert.equal(peekedMessage('m1')?.text, 'edited');
  notePeeked({ t: 'messageDeleted', id: 'm1' });
  assert.deepEqual([peekedMessage('m1'), peekedMessage('r1')], [null, null]);
  notePeeked({ t: 'init' } as Parameters<typeof notePeeked>[0]);
  assert.equal(peekedMessage('m1'), undefined);
});
