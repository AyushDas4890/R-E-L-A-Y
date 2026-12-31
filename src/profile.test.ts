import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BANNERS, cleanLink, cleanProfile, linkName, localTime, PROFILE_LIMITS, profileSteps } from './profile.ts';
import type { User } from './types.ts';

test('links: https is added, and anything that is not a web address is dropped', () => {
  assert.equal(cleanLink('github.com/ayush'), 'https://github.com/ayush');
  assert.equal(cleanLink(' http://example.com '), 'http://example.com/');
  for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'localhost', 'two words.com', 'https://user:pw@example.com', '', 5]) assert.equal(cleanLink(bad), '', String(bad));
  assert.equal(linkName('https://www.linkedin.com/in/x'), 'LinkedIn');
  assert.equal(linkName('https://in.linkedin.com/in/x'), 'LinkedIn');
  assert.equal(linkName('https://ayush.dev/'), 'ayush.dev');
});

test('a profile change keeps to its limits and leaves out what was not sent', () => {
  assert.deepEqual(cleanProfile({ name: 'x' }), {});
  const p = cleanProfile({ bio: `a\n\n\n\nb${'x'.repeat(500)}`, pronouns: ' they/\n them ', place: 'Pune', tz: 'Asia/Kolkata', links: ['a.com', 'a.com', 'javascript:1', 'b.com', 'c.com', 'd.com'] });
  assert.equal(p.bio!.length, PROFILE_LIMITS.bio);
  assert.ok(p.bio!.startsWith('a\n\nb'));
  assert.equal(p.pronouns, 'they/ them');
  assert.deepEqual(p.links!.map((l) => l.href), ['https://a.com/', 'https://b.com/', 'https://c.com/']);
  assert.equal(cleanProfile({ tz: 'Mars/Base' }).tz, undefined);
  assert.equal(cleanProfile({ tz: '' }).tz, '');
});

test('a banner is one of ours, never an address', () => {
  for (const b of BANNERS) assert.equal(cleanProfile({ cover: b.id ? `preset:${b.id}` : '' }).cover, b.id ? `preset:${b.id}` : '');
  for (const bad of ['preset:nope', 'preset:', 'https://spy.example/x.png', 'data:image/png;base64,AA']) assert.equal(cleanProfile({ cover: bad }).cover, undefined, bad);
});

test('local time says how far away someone is', () => {
  const now = new Date('2026-12-31T10:00:00Z');
  assert.deepEqual(localTime('Asia/Kolkata', now, 'UTC'), { time: '3:30 PM', gap: '5.5 h ahead of you' });
  assert.deepEqual(localTime('America/New_York', now, 'UTC'), { time: '5:00 AM', gap: '5 h behind you' });
  assert.equal(localTime('Asia/Kathmandu', now, 'UTC')!.gap, '5.75 h ahead of you');
  assert.equal(localTime('UTC', now, 'UTC')!.gap, 'same time as you');
  assert.equal(localTime('Nope', now), null);
});

test('the steps count what is there', () => {
  const u: User = { id: 'u', name: 'U', color: '#fff', title: '', status: { emoji: '', text: '' } };
  assert.equal(profileSteps(u).filter((s) => s.done).length, 0);
  assert.equal(profileSteps({ ...u, title: 'Eng', avatarUrl: 'https://x/y.png', cover: 'preset:day', bio: 'hi', place: 'Pune', links: [{ href: 'https://a.com/' }] }).every((s) => s.done), true);
});
