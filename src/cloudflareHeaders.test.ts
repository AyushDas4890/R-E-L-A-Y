import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cloudflareHeaders } from '../build/cloudflareHeaders.ts';

const vercel = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));

test('every header in vercel.json reaches Cloudflare, each once per path and within its limits', () => {
  const lines = cloudflareHeaders(vercel.headers).split('\n');
  for (const { headers } of vercel.headers) for (const { key, value } of headers) assert.ok(lines.includes(`  ${key}: ${value}`), key);
  // Cloudflare ignores lines over 2,000 characters, which would silently drop the content policy.
  for (const line of lines) assert.ok(line.length <= 2000, line.slice(0, 60));
  const paths = lines.filter((l) => l.startsWith('/'));
  assert.equal(new Set(paths).size, paths.length);
  assert.ok(paths.includes('/*') && paths.includes('/assets/*'));
});

test('a path Cloudflare cannot express stops the build', () => {
  assert.throws(() => cloudflareHeaders([{ source: '/:id(\\d+)/x', headers: [{ key: 'a', value: 'b' }] }]), /No Cloudflare form/);
});
