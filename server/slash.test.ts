import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSlash } from './slash.ts';

test('non-slash text is ignored', () => {
  assert.equal(parseSlash('hello'), null);
});

test('remind parses duration', () => {
  assert.deepEqual(parseSlash('/remind me stretch in 10m'), { kind: 'remind', text: 'stretch', inMs: 600_000, label: '10m' });
});

test('remind without duration gives usage', () => {
  assert.equal(parseSlash('/remind me nothing')?.kind, 'usage');
});

test('shrug appends emoticon', () => {
  assert.deepEqual(parseSlash('/shrug meh'), { kind: 'say', text: 'meh ¯\\_(ツ)_/¯' });
});

test('recap and explain parse', () => {
  assert.deepEqual(parseSlash('/recap'), { kind: 'recap' });
  assert.deepEqual(parseSlash('/explain SLO'), { kind: 'explain', term: 'SLO' });
  assert.equal(parseSlash('/explain')?.kind, 'usage');
});

test('/remind #channel targets a channel', async () => {
  const { parseSlash } = await import('./slash.ts');
  const s = parseSlash('/remind #launch ship notes in 2h');
  assert.deepEqual(s && s.kind === 'remind' ? [s.channel, s.text, s.inMs] : null, ['launch', 'ship notes', 7_200_000]);
});

test('remind with zero or invalid number gives usage', () => {
  assert.equal(parseSlash('/remind me test in 0m')?.kind, 'usage');
});

test('commands work in any case, and remind takes units as people write them', () => {
  assert.deepEqual(parseSlash('/Remind me call Ann in 2 hours'), { kind: 'remind', text: 'call Ann', inMs: 7_200_000, label: '2h' });
  assert.equal((parseSlash('/remind me x in 10 min') as { inMs: number }).inMs, 600_000);
  assert.equal((parseSlash('/remind me x in 1 day') as { inMs: number }).inMs, 86_400_000);
  assert.equal(parseSlash('/me')?.kind, 'usage');
});
