import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alsoKnow, BANNERS, cleanLink, cleanProfile, cleanSkills, cleanStints, linkName, localTime, PROFILE_LIMITS, profileSteps, skillIdeas, yearsOf } from './profile.ts';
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
  assert.equal(profileSteps({ ...u, title: 'Eng', avatarUrl: 'https://x/y.png', cover: 'preset:day', bio: 'hi', place: 'Pune', links: [{ href: 'https://a.com/' }], work: [{ what: 'Eng', where: 'A', from: 2020, to: null }], skills: ['Go'] }).every((s) => s.done), true);
});

test('experience: empty rows go, years are kept in order, what is running comes first', () => {
  const list = cleanStints([
    { what: 'Intern', where: 'Acme', from: 2019, to: 2019 },
    { what: ' ML  Engineer ', where: 'Northwind', from: 2023, to: null },
    { what: 'Analyst', where: 'Acme', from: 2020, to: 2018 },
    { what: '', where: '', from: 2020, to: null }, { what: 'No year', where: 'x' }, { what: 'Old', where: 'x', from: 1200, to: null }, null, 'x',
  ], 4);
  assert.deepEqual(list.map((s) => [s.what, yearsOf(s)]), [['ML Engineer', '2023 to now'], ['Analyst', '2020'], ['Intern', '2019']]);
  assert.equal(cleanStints(Array.from({ length: 9 }, (_, i) => ({ what: `${i}`, where: '', from: 2000 + i, to: null })), 4).length, 4);
  assert.deepEqual(cleanStints('nope', 4), []);
});

test('skills: each once, and a team is steered to the same words', () => {
  assert.deepEqual(cleanSkills(['PyTorch', ' pytorch ', '', 5, 'SQL']), ['PyTorch', 'SQL']);
  assert.equal(cleanSkills(Array.from({ length: 40 }, (_, i) => `s${i}`)).length, PROFILE_LIMITS.skills);
  const u = (id: string, skills: string[], over: Partial<User> = {}): User => ({ id, name: id, color: '#fff', title: '', status: { emoji: '', text: '' }, skills, ...over });
  const users = { a: u('a', ['PyTorch', 'SQL']), b: u('b', ['pytorch']), c: u('c', ['Figma'], { inactive: true }), d: u('d', []) };
  assert.deepEqual(alsoKnow('PYTORCH', users, 'a').map((x) => x.id), ['b']);
  assert.deepEqual(alsoKnow('Figma', users, 'a'), [], 'not someone who left');
  assert.deepEqual(skillIdeas(users, ['sql'], 'to'), ['PyTorch']);
});
