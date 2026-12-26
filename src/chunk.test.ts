import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chunk } from './chunk.ts';

const now = async () => {};

test('a part is downloaded once, however often it is asked for', async () => {
  let calls = 0;
  const c = chunk(async () => { calls += 1; return { name: 'pages' }; }, now);
  assert.equal(c.state(), 'idle');
  assert.equal(c.get(), null);
  const [a, b] = [c.load(), c.load()];
  assert.equal(c.state(), 'loading');
  assert.equal(await a, await b);
  assert.equal(c.state(), 'ready');
  assert.deepEqual(c.get(), { name: 'pages' });
  await c.load();
  assert.equal(calls, 1);
  assert.equal(c.state(), 'ready');
});

test('a failed download is tried again, with a pause in between', async () => {
  const pauses: number[] = [];
  let calls = 0;
  const c = chunk(async () => { calls += 1; if (calls < 3) throw new Error('gone'); return 'code'; }, async (ms) => { pauses.push(ms); });
  assert.equal(await c.load(), 'code');
  assert.equal(calls, 3);
  assert.ok(pauses.length === 2 && pauses[1] > pauses[0]);
});

test('after the last try it says so, and asking again starts over', async (t) => {
  const told = t.mock.method(console, 'error', () => {});
  let up = false;
  let calls = 0;
  const c = chunk(async () => { calls += 1; if (!up) throw new Error('gone'); return 'code'; }, now);
  const seen: string[] = [];
  const off = c.subscribe(() => seen.push(c.state()));
  assert.equal(await c.load(), null);
  assert.equal(c.state(), 'failed');
  assert.equal(calls, 3);
  assert.equal(told.mock.callCount(), 1);
  up = true;
  assert.equal(await c.load(), 'code');
  assert.deepEqual(seen, ['loading', 'failed', 'loading', 'ready']);
  off();
});
