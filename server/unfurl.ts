// Link previews. The server fetches the first link in a message and reads its
// Open Graph / <title> tags. Private and loopback addresses are refused so a
// message can't make the server probe its own network.
import { lookup as dnsLookup, type LookupAddress, type LookupOptions } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import type { LinkPreview } from '../src/types.ts';

const MAX_BYTES = 512 * 1024;
const TIMEOUT_MS = 5000;
// The whole request, however slowly the other side drips its answer.
const DEADLINE_MS = 8000;
const MAX_URL = 2048;
const MAX_META = 200;
const MAX_TAG = 4096;

export function firstUrl(text: string): string | null {
  const m = text.match(/https?:\/\/[^\s<>()"']+/i);
  // The length check comes first: trimming a very long run of dots is slow.
  return m && m[0].length <= MAX_URL ? m[0].replace(/[.,;:!?]+$/, '') : null;
}

function privateV4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b, c] = parts;
  return (
    a === 0 || a === 10 || a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && c === 0) ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

// Expands any IPv6 spelling (::, embedded IPv4, zone ids) into its eight 16-bit groups.
function expandV6(ip: string): number[] | null {
  let v = ip.toLowerCase().split('%')[0];
  const tail4 = v.match(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (tail4) {
    const [a, b, c, d] = tail4.slice(1).map(Number);
    v = `${v.slice(0, -tail4[0].length)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const double = v.split('::');
  if (double.length > 2) return null;
  const head = double[0] ? double[0].split(':') : [];
  const rest = double.length === 2 && double[1] ? double[1].split(':') : [];
  const fill = double.length === 2 ? 8 - head.length - rest.length : 0;
  if (fill < 0) return null;
  const groups = [...head, ...Array<string>(fill).fill('0'), ...rest].map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : NaN));
  return groups.length === 8 && groups.every((g) => !Number.isNaN(g)) ? groups : null;
}

const v4From = (hi: number, lo: number) => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;

// Fails closed: anything that doesn't parse counts as private.
export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) !== 6) return privateV4(ip);
  const g = expandV6(ip);
  if (!g) return true;
  const zeroTo = (n: number) => g.slice(0, n).every((x) => x === 0);
  if (zeroTo(8) || (zeroTo(7) && g[7] === 1)) return true; // :: and ::1
  if (zeroTo(5) && g[5] === 0xffff) return privateV4(v4From(g[6], g[7])); // ::ffff:a.b.c.d
  if (zeroTo(6)) return privateV4(v4From(g[6], g[7])); // ::a.b.c.d (deprecated compatible form)
  if (g[0] === 0x64 && g[1] === 0xff9b) return privateV4(v4From(g[6], g[7])); // NAT64
  if (g[0] === 0x2002) return privateV4(v4From(g[1], g[2])); // 6to4
  return (g[0] & 0xfe00) === 0xfc00 || (g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xff00) === 0xff00;
}

const decode = (s: string) =>
  s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").trim();

// The page's meta tags by property or name, first one wins. The page is hostile until proven otherwise, so
// this reads it once from front to back: no pattern here looks at the same text twice.
function metaTags(html: string): Map<string, string> {
  const out = new Map<string, string>();
  const start = /<meta[\s/]/gi;
  for (let n = 0; n < MAX_META && start.exec(html); n++) {
    const attrs = new Map<string, string>();
    const tag = html.slice(start.lastIndex, start.lastIndex + MAX_TAG);
    const attr = /[\s/]*([^\s=>"'/]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\s>"']*)))?/y;
    let end = 0;
    for (let m = attr.exec(tag); m; m = attr.exec(tag)) {
      end = attr.lastIndex;
      const name = m[1].toLowerCase();
      if (!attrs.has(name)) attrs.set(name, m[2] ?? m[3] ?? m[4] ?? '');
    }
    start.lastIndex += end;
    const key = (attrs.get('property') ?? attrs.get('name'))?.toLowerCase();
    const content = attrs.get('content');
    if (key && content && !out.has(key)) out.set(key, decode(content));
  }
  return out;
}

function titleTag(html: string): string | undefined {
  const open = /<title(?:\s[^>]{0,500})?>/i.exec(html);
  if (!open) return undefined;
  const from = open.index + open[0].length;
  const text = html.slice(from, from + 1000);
  const end = text.indexOf('<');
  return end < 0 ? text : text.slice(0, end);
}

export function parsePreview(html: string, url: string): LinkPreview | null {
  const meta = metaTags(html);
  const title = meta.get('og:title') ?? meta.get('twitter:title') ?? titleTag(html);
  if (!title?.trim()) return null;
  const rawImage = meta.get('og:image') ?? meta.get('twitter:image');
  let image: string | undefined;
  try {
    image = rawImage ? new URL(rawImage, url).href : undefined;
  } catch {
    image = undefined;
  }
  if (image && (!/^https?:/i.test(image) || image.length > MAX_URL)) image = undefined;
  return {
    url,
    title: decode(title).slice(0, 200),
    description: (meta.get('og:description') ?? meta.get('description'))?.slice(0, 300),
    image,
    site: meta.get('og:site_name')?.slice(0, 100) ?? new URL(url).hostname.replace(/^www\./, ''),
  };
}

// Resolves a host and refuses it if any address is private. Used as the socket's own lookup, so
// the address checked is the address connected to (no DNS-rebinding gap between check and fetch).
function guardedLookup(hostname: string, options: LookupOptions, cb: (err: Error | null, address: string | LookupAddress[], family?: number) => void): void {
  dnsLookup(hostname, { all: true }, (err, addrs) => {
    if (err) return cb(err, '');
    if (!addrs.length || addrs.some((a) => isPrivateAddress(a.address))) return cb(new Error(`blocked address for ${hostname}`), '');
    if (options.all) cb(null, addrs);
    else cb(null, addrs[0].address, addrs[0].family);
  });
}

// One request. The deadline covers the whole answer, which is the caller's to read or to destroy.
function get(target: URL, accept: string, deadlineMs: number): Promise<http.IncomingMessage> {
  const client = target.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const req = client.get(target, { lookup: guardedLookup as never, timeout: TIMEOUT_MS, headers: { 'user-agent': 'RelayBot/1.0 (link preview)', accept } }, resolve);
    const deadline = setTimeout(() => req.destroy(new Error('timeout')), deadlineMs);
    req.on('close', () => clearTimeout(deadline));
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

function text(res: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    res.on('data', (c: Buffer) => {
      chunks.push(c);
      size += c.length;
      if (size >= MAX_BYTES) res.destroy();
    });
    res.on('close', () => resolve(Buffer.concat(chunks).toString('utf8')));
    res.on('error', reject);
  });
}

// Opens an address on the public web, for the server to read. Null when it isn't one, or leads somewhere else.
export async function openOutside(url: string, accept: string, deadlineMs: number): Promise<{ res: http.IncomingMessage; at: URL } | null> {
  let target = new URL(url);
  // Follow redirects by hand so every hop is checked against private ranges.
  for (let hop = 0; hop < 4; hop++) {
    if (!/^https?:$/.test(target.protocol) || target.href.length > MAX_URL) return null;
    // Only the web's own ports, and no passwords in the address: a preview is not a port scanner.
    if ((target.port && target.port !== '80' && target.port !== '443') || target.username || target.password) return null;
    // IP literals skip DNS, so the socket lookup never sees them; check them here.
    const host = target.hostname.replace(/^\[|\]$/g, '');
    if (isIP(host) && isPrivateAddress(host)) return null;

    const res = await get(target, accept, deadlineMs);
    const status = res.statusCode ?? 0;
    if (status >= 300 && status < 400 && res.headers.location) {
      res.destroy();
      target = new URL(res.headers.location, target);
      continue;
    }
    if (status >= 200 && status < 300) return { res, at: target };
    res.destroy();
    return null;
  }
  return null;
}

export async function unfurl(url: string): Promise<LinkPreview | null> {
  const got = await openOutside(url, 'text/html', DEADLINE_MS);
  if (!got) return null;
  if (/text\/html/i.test(String(got.res.headers['content-type'] ?? ''))) return parsePreview(await text(got.res), got.at.href);
  got.res.destroy();
  return null;
}
