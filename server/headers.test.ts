import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { appPolicy, builtFile, inlineScriptHashes, supabaseSources } from './headers.ts';

const read = (file: string) => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const html = read('index.html');
const env = Object.fromEntries([...read('.env.production').matchAll(/^(VITE_\w+)=(.*?)\r?$/gm)].map((m) => [m[1], m[2]]));

test('the hosted app sends the policy this code describes', () => {
  const rules = (JSON.parse(read('vercel.json')) as { headers: { source: string; headers: { key: string; value: string }[] }[] }).headers;
  const rule = rules.find((r) => r.headers.some((h) => h.key === 'Content-Security-Policy'));
  const sent = rule?.headers.find((h) => h.key === 'Content-Security-Policy')?.value;
  const server = new URL(env.VITE_WS_URL);
  assert.equal(sent, appPolicy(html, [...supabaseSources(env.VITE_SUPABASE_URL), server.origin], [`https://${server.host}`, supabaseSources(env.VITE_SUPABASE_URL)[0]]), 'copy the expected value into vercel.json');
  // Not from anywhere on the web: that would tell its owner who reads a page.
  assert.ok(!/(img|media)-src[^;]* https:( |;)/.test(sent!));
  // Published pages come from the server with a stricter policy of their own, which this must not replace.
  const source = new RegExp(`^${rule!.source}$`);
  assert.ok(source.test('/') && source.test('/reset') && source.test('/assets/x.js'));
  assert.ok(!source.test('/p/hq.abc'));
});

test('the inline script is named by its hash, whatever the line endings', () => {
  assert.equal(inlineScriptHashes(html).length, 1);
  assert.deepEqual(inlineScriptHashes(html.replace(/\r?\n/g, '\r\n')), inlineScriptHashes(html.replace(/\r\n/g, '\n')));
  assert.ok(!/script-src[^;]*unsafe/.test(appPolicy(html, [], [])));
});

test('a missing Supabase address adds nothing', () => {
  assert.deepEqual(supabaseSources(undefined), []);
  assert.deepEqual(supabaseSources('https://x.supabase.co'), ['https://x.supabase.co', 'wss://x.supabase.co']);
});

test('a script from an older build is missing, not the page under its name', () => {
  // The browser would keep the page as that script for a year.
  const rules = (JSON.parse(read('vercel.json')) as { rewrites: { source: string; destination: string }[] }).rewrites;
  const page = new RegExp(`^${rules.find((r) => r.destination === '/index.html')!.source}$`);
  assert.ok(page.test('/') && page.test('/reset') && page.test('/assetsish'));
  assert.ok(!page.test('/assets/index-old.js'));

  const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-dist-'));
  try {
    fs.mkdirSync(path.join(dist, 'assets'));
    for (const f of ['index.html', 'sw.js', 'assets/index-new.js']) fs.writeFileSync(path.join(dist, f), 'x');
    const at = (p: string) => { const f = builtFile(dist, p); return f && [path.relative(dist, f.file).replaceAll(path.sep, '/'), f.cache]; };
    assert.equal(at('/assets/index-old.js'), null);
    assert.deepEqual(at('/assets/index-new.js'), ['assets/index-new.js', 'public, max-age=31536000, immutable']);
    // Anything else that isn't a file is the app, which has to be the newest build.
    for (const p of ['/', '/reset', '/assets', '/../secret', '/..%2f']) assert.deepEqual(at(p), ['index.html', 'no-cache'], p);
    assert.deepEqual(at('/sw.js'), ['sw.js', 'no-cache']);
  } finally {
    fs.rmSync(dist, { recursive: true, force: true });
  }
});
