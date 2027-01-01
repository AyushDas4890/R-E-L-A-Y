import test from 'node:test';
import assert from 'node:assert/strict';
import { addMention, commentMentions, commentName, decodeMentions, encodeMentions, type Mention } from './mentions.ts';
import type { User, UserGroup } from './types.ts';

const user = (id: string, name: string, handle?: string) => ({ id, name, handle }) as User;
const users = { u1: user('u1', 'Ken Ito', 'ken'), u2: user('u2', 'Ken'), u3: user('u3', 'Ann (Ops)'), d1: user('d1', 'Sam', 'sam1'), d2: user('d2', 'Sam', 'sam2'), n1: user('n1', 'Lee'), n2: user('n2', 'Lee') };
const groups = [{ id: 'g1', handle: 'design' }] as UserGroup[];
const back = (text: string) => { const d = decodeMentions(text, users, groups); return encodeMentions(d.text, d.mentions); };

test('a message opens for editing with names and saves back exactly', () => {
  const d = decodeMentions('Thanks <@u1>, <!g:g1> and <@u3>!', users, groups);
  assert.equal(d.text, 'Thanks @Ken Ito, @design and @Ann (Ops)!');
  for (const t of ['Thanks <@u1>, <!g:g1> and <@u3>!', '<@u1><@u2>', '<@d1> not <@d2>', '<@n1> not <@n2>', '`<@u1>`', 'no mentions', '<@gone> hi', '- <@u1>\n```\n<@u2>\n```']) assert.equal(back(t), t, t);
});
test('a name typed as text is not turned into a mention by an edit', () => {
  const text = '@Ken Ito or <@u1>';
  assert.deepEqual(decodeMentions(text, users, groups), { text, mentions: [] });
});
test('the longest name wins and a name inside a longer word is left alone', () => {
  const list: Mention[] = [{ label: '@Ken', token: '<@u2>' }, { label: '@Ken Ito', token: '<@u1>' }];
  assert.equal(encodeMentions("@Ken Ito's and @Ken, not @Kenny or @Kené", list), "<@u1>'s and <@u2>, not @Kenny or @Kené");
});
test('text without a picked mention is sent as typed', () => {
  assert.equal(encodeMentions('mail me@Ken', []), 'mail me@Ken');
});
test('picking two people with one label falls back to the id', () => {
  const one = addMention([], { label: '@Lee', token: '<@n1>' });
  assert.equal(one.text, '@Lee');
  assert.equal(addMention(one.list, { label: '@Lee', token: '<@n1>' }).text, '@Lee');
  assert.equal(addMention(one.list, { label: '@Lee', token: '<@n2>' }).text, '<@n2>');
});
test('a person typed in a comment is mentioned by handle or full name, and nobody by accident', () => {
  assert.equal(commentMentions('Looks good @ken, thanks @Ann (Ops)!', users), 'Looks good @[u1], thanks @[u3]!');
  assert.equal(commentMentions('@KEN ITO and @sam2', users), '@[u1] and @[d2]');
  for (const t of ['mail bob@ken.test', '@kenneth', '@Sam or @Lee', '@[u1] already', 'no one']) assert.equal(commentMentions(t, users), t, t);
  assert.equal(commentMentions('@old', { o: { ...user('o', 'Old', 'old'), inactive: true } }), '@old');
  assert.deepEqual([users.u1, users.d1, users.n1].map((u) => commentName(u, users)), ['@Ken Ito', '@sam1', '@[n1]']);
});
