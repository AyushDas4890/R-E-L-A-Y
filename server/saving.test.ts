// What people wrote is on disk soon and whole, however busy the server is and whenever it is told to stop.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createFileStore, createSupabaseStore, savesDone } from './store.ts';
import { fakeSupabase, serve, sleep, tabsOf } from './testKit.ts';

type Shape = { n: number; items: string[] };
const seed = (): Shape => ({ n: 0, items: [] });
const big = (n: number): Shape => ({ n, items: Array.from({ length: 200_000 }, (_, i) => `item ${i} of save ${n}`) });

test('saves of one file go one at a time, and the last one counts', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'relay-'));
  try {
    const path = join(dir, 'db.json');
    // Two stores for the same file, as every page body makes a new one.
    const saves = [createFileStore<Shape>(path, seed).save(big(1)), createFileStore<Shape>(path, seed).save(big(2)), createFileStore<Shape>(path, seed).save({ n: 3, items: ['last'] })];
    await Promise.all(saves);
    assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), { n: 3, items: ['last'] });
    assert.deepEqual(readdirSync(dir), ['db.json']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a file is never seen half written, so a crash in the middle of a save loses only that save', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'relay-'));
  try {
    const path = join(dir, 'db.json');
    const store = createFileStore<Shape>(path, seed);
    await store.save(big(1));
    let saving = true;
    const saved = store.save(big(2)).finally(() => { saving = false; });
    while (saving) {
      assert.ok([1, 2].includes((JSON.parse(readFileSync(path, 'utf8')) as Shape).n));
      await new Promise((r) => setImmediate(r));
    }
    await saved;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a slow save to the database can not land on top of a newer one', async () => {
  const landed: number[] = [];
  let slow = 60;
  let failing = false;
  const client = { from: () => ({ upsert: async ({ data }: { data: Shape }) => {
    const n = data.n;
    await sleep(slow);
    if (failing) return { error: { message: 'down' } };
    landed.push(n);
    return { error: null };
  } }) } as unknown as SupabaseClient;
  const store = createSupabaseStore<Shape>(client, seed, 'saving-test');
  const first = store.save({ n: 1, items: [] });
  slow = 1;
  void store.save({ n: 2, items: [] });
  void store.save({ n: 3, items: [] });
  await savesDone();
  // The two that were waiting are one save, of the newest state.
  assert.deepEqual(landed, [1, 3]);
  await first;
  // One that fails tells its caller and holds nobody up.
  failing = true;
  const bad = store.save({ n: 4, items: [] });
  await assert.rejects(bad, /down/);
  failing = false;
  await store.save({ n: 5, items: [] });
  assert.deepEqual(landed, [1, 3, 5]);
});

test('a workspace that never goes quiet is still saved', async () => {
  const srv = await serve();
  const Tab = tabsOf(() => srv.port);
  try {
    const ann = await Tab.join('ann');
    const file = join(srv.data, 'db.json');
    const stored = () => existsSync(file) && readFileSync(file, 'utf8').includes('busy-1 ');
    let kept = false;
    for (let i = 1; i <= 40 && !kept; i++) {
      ann.send({ t: 'send', channelId: 'general', text: `busy-${i} ` });
      await sleep(100);
      kept = stored();
    }
    assert.ok(kept, 'four seconds of steady messages and nothing was written');
  } finally {
    await srv.stop();
  }
});

test('pages that somebody is always typing in are still saved', async () => {
  const srv = await serve();
  const Tab = tabsOf(() => srv.port);
  try {
    const ann = await Tab.join('ann');
    await ann.ask({ t: 'pageCreate', parentId: null, title: 'Plan' }, 1000);
    const id = ann.last('pageCreated')!.id as string;
    const file = join(srv.data, 'pages', 'hq', `${id}.json`);
    let kept = false;
    for (let i = 1; i <= 40 && !kept; i++) {
      ann.send({ t: 'blockOps', id, ops: [{ op: 'insert', parent: null, after: null, block: { id: `busy-${i}`, type: 'text', text: [{ t: 'word' }], children: [] } }] });
      await sleep(100);
      kept = existsSync(file) && readFileSync(file, 'utf8').includes('"busy-1"');
    }
    assert.ok(kept, 'four seconds of steady edits and nothing was written');
  } finally {
    await srv.stop();
  }
});

test('a save that fails is tried again without anybody doing something', async () => {
  const supa = await fakeSupabase();
  const srv = await serve({ ...supa.env, BETTER_AUTH_SECRET: 'x'.repeat(40) });
  const Tab = tabsOf(() => srv.port);
  try {
    const ann = await Tab.join('ann');
    await sleep(600);
    supa.down = true;
    ann.send({ t: 'send', channelId: 'general', text: 'written during the outage' });
    await sleep(700);
    const kept = () => JSON.stringify(supa.rows.get('singleton')).includes('written during the outage');
    assert.equal(kept(), false);
    supa.down = false;
    for (let i = 0; i < 80 && !kept(); i++) await sleep(100);
    assert.ok(kept());
  } finally {
    await srv.stop();
    await supa.stop();
  }
});
