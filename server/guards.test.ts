import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTally } from './guards.ts';
import { costOf, createBucket, createLimiter, isDevUserId, pathOf, table } from './guards.ts';
import { mergeWorkflows } from './access.ts';
import { identityFromUser } from './auth.ts';
import { cleanUpload, storedType } from './files.ts';
import { summarizeText, searchAnswer } from '../src/premium.ts';
import type { Message, Workflow } from '../src/types.ts';

test('table holds only what was put in it', () => {
  const t = table<number>({ a: 1 });
  assert.equal(t.a, 1);
  assert.equal(t.__proto__, undefined);
  assert.equal(t.constructor, undefined);
  t['__proto__'] = 5;
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  assert.equal(JSON.stringify(table({ b: 2 })), '{"b":2}');
});

test('pathOf never throws', () => {
  assert.equal(pathOf('//'), null);
  assert.equal(pathOf('/a?b=1'), '/a');
  assert.equal(pathOf(undefined), '/');
});

test('the limiter allows so many per window and forgets afterwards', () => {
  let now = 0;
  const ok = createLimiter(2, 1000, () => now);
  assert.deepEqual([ok('a'), ok('a'), ok('a'), ok('b')], [true, true, false, true]);
  now = 1001;
  assert.equal(ok('a'), true);
});

test('expensive events drain the allowance faster', () => {
  let now = 0;
  const b = createBucket(100, 10, () => now);
  assert.equal(b.take(costOf('typing')), true);
  assert.equal(b.take(60) && b.take(60), false);
  now = 10_000;
  assert.equal(b.take(60), true);
  assert.equal(costOf('constructor'), 1);
});

test('dev ids are plain names', () => {
  for (const id of ['__proto__', 'constructor', 'a/b', '..', '', 'x'.repeat(65)]) assert.equal(isDevUserId(id), false, id);
  assert.equal(isDevUserId('3f2c-ab_9'), true);
});

test('avatars are https links or nothing', () => {
  const avatar = (avatar_url: string) => identityFromUser({ id: 'u', email: null, user_metadata: { avatar_url } }).avatarUrl;
  assert.equal(avatar('https://a.io/x.png'), 'https://a.io/x.png');
  for (const bad of ['http://a.io/x.png', 'javascript:alert(1)', 'data:image/png;base64,AA', `https://a.io/${'x'.repeat(2000)}`]) assert.equal(avatar(bad), undefined);
});

test('an uploaded page is stored as text, everything ordinary keeps its type', () => {
  for (const t of ['text/html', 'TEXT/HTML; charset=utf-8', 'application/xhtml+xml', 'text/xml', 'text/javascript']) assert.equal(storedType(t), 'text/plain', t);
  for (const t of ['image/png', 'image/svg+xml', 'application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document']) assert.equal(storedType(t), t);
  for (const t of ['', 'nonsense', 'a/b c']) assert.equal(storedType(t), 'application/octet-stream', t);
});

test('publishing a full list never pushes out other people’s workflows', () => {
  const wf = (id: string, createdBy?: string): Workflow => ({ id, name: id, enabled: true, trigger: { type: 'keyword', keyword: 'k', channelId: 'any' }, reply: 'r', createdBy });
  const { list, rejected } = mergeWorkflows([wf('theirs', 'ann')], [wf('b1'), wf('b2'), wf('b3')], { id: 'bob', admin: false }, 3);
  assert.deepEqual(list.map((w) => w.id), ['b1', 'b2', 'theirs']);
  assert.equal(rejected, 2);
});

test('the bot reads hostile text without stalling', () => {
  const started = performance.now();
  for (const unit of ['<@', '<!a', 'https://', '. ', '<@a ']) summarizeText(unit.repeat(1_000_000 / unit.length));
  searchAnswer('budget plan', Array.from({ length: 200 }, () => ({ text: '<@'.repeat(4000), ts: 1 }) as Message));
  assert.ok(performance.now() - started < 4000, `${performance.now() - started} ms`);
});

test('a numbered change counts once per tab, and the server knows how far each tab got', () => {
  let t = 0;
  const tally = createTally(() => t);
  assert.equal(tally.last('a'), 0);
  assert.deepEqual([1, 2, 2, 1, 5, 4].map((n) => tally.take('a', n)), [true, true, false, false, true, false]);
  assert.equal(tally.last('a'), 5);
  assert.equal(tally.take('b', 1), true);
  // Tabs that are long gone are forgotten.
  t = 2 * 60 * 60 * 1000;
  tally.take('c', 1);
  assert.deepEqual(['a', 'b', 'c'].map(tally.last), [0, 0, 1]);
});

test('an upload whose type lists codecs is accepted', () => {
  const dataUrl = 'data:video/webm;codecs=vp8,opus;base64,GkXfow==';
  assert.equal(cleanUpload({ name: 'screen-clip.webm', type: 'video/webm;codecs=vp8,opus', dataUrl })?.dataUrl, dataUrl);
  assert.equal(cleanUpload({ name: 'x', type: 'text/html', dataUrl: 'javascript:alert(1)' }), null);
  assert.equal(cleanUpload({ name: 'x', type: 'video/webm', dataUrl: 'data:video/webm;a=<b>;base64,AA==' }), null);
});
