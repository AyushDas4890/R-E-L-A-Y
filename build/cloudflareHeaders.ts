// Cloudflare Pages reads response headers from a _headers file. This writes it from vercel.json, so the two hosts
// cannot drift apart while both are in use.
import { readFileSync } from 'node:fs';
import type { Plugin } from 'vite';

interface Rule { source: string; headers: { key: string; value: string }[] }

// Every pattern in vercel.json is a plain path or ends in a "rest of the path" group, which Cloudflare writes as *.
const pathOf = (source: string) => {
  const path = source.replace(/\/(\(\.\*\)|\(\(\?![^()]*\)\.\*\))$/, '/*');
  if (/[()?:]/.test(path)) throw new Error(`No Cloudflare form for the vercel.json header path ${source}`);
  return path;
};

export function cloudflareHeaders(rules: Rule[]): string {
  // Cloudflare joins a header set twice for one path into "a, b", so rules for the same path become one.
  const byPath = new Map<string, Map<string, string>>();
  for (const { source, headers } of rules) {
    const path = pathOf(source);
    const own = byPath.get(path) ?? new Map<string, string>();
    for (const { key, value } of headers) own.set(key, value);
    byPath.set(path, own);
  }
  return [...byPath].map(([path, own]) => `${path}\n${[...own].map(([k, v]) => `  ${k}: ${v}`).join('\n')}\n`).join('\n');
}

export const headersFile = (): Plugin => ({
  name: 'relay-cloudflare-headers',
  apply: 'build',
  generateBundle() {
    const { headers } = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8')) as { headers: Rule[] };
    this.emitFile({ type: 'asset', fileName: '_headers', source: cloudflareHeaders(headers) });
  },
});
