import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { appPolicy, inlineScriptHashes, supabaseSources } from './headers.ts';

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
