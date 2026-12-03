import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { MAX_PICTURE_BYTES, servePicture, type OpenOutside } from './pictures.ts';
import { openOutside } from './unfurl.ts';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
let asked: http.IncomingHttpHeaders[] = [];
// Somebody's web server.
const outside = http.createServer((req, res) => {
  asked.push(req.headers);
  const send = (type: string, body: Buffer | string, extra = {}) => { res.writeHead(200, { 'content-type': type, ...extra }); res.end(body); };
  if (req.url === '/a.png') return send('image/png', PNG, { 'set-cookie': 'track=1', 'x-own': '1' });
  if (req.url === '/a.svg') return send('image/svg+xml', '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  if (req.url === '/page') return send('text/html', '<script>alert(1)</script>');
  if (req.url === '/says-big') return send('image/png', Buffer.alloc(MAX_PICTURE_BYTES + 1), { 'content-length': MAX_PICTURE_BYTES + 1 });
  if (req.url === '/is-big') {
    res.writeHead(200, { 'content-type': 'image/png' });
    const more = () => { while (!res.destroyed && res.write(Buffer.alloc(256 * 1024))); };
    res.on('drain', more);
    return more();
  }
  if (req.url === '/hangs') return undefined;
  res.writeHead(404);
  res.end();
});
// The real check refuses this computer, so most tests go around it; one below does not.
const direct: OpenOutside = (url, accept) => new Promise((resolve, reject) => {
  http.get(url, { headers: { accept } }, (res) => resolve({ res, at: new URL(url) })).on('error', reject);
});
let open = direct;
const relay = http.createServer((req, res) => void servePicture(new URL(req.url!, 'http://x').searchParams.get('u')!, req, res, open));
const at = (s: http.Server) => `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
const get = (path: string) => fetch(`${at(relay)}/?u=${encodeURIComponent(at(outside) + path)}`, { headers: { cookie: 'secret=1', referer: 'https://relay.example/private' } });

before(async () => {
  for (const s of [outside, relay]) await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
});
after(() => {
  for (const s of [outside, relay]) { s.closeAllConnections(); s.close(); }
});

test('a picture comes through, and nothing about the reader goes out', async () => {
  asked = [];
  const r = await get('/a.png');
  assert.equal(r.status, 200);
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), PNG);
  assert.equal(r.headers.get('content-type'), 'image/png');
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.match(r.headers.get('cache-control')!, /private, max-age=\d+/);
  assert.equal(r.headers.get('set-cookie'), null);
  assert.equal(r.headers.get('x-own'), null);
  assert.ok(!/secret|private/.test(JSON.stringify(asked)));
});

test('a drawing with a script in it can not run on the server’s own address', async () => {
  const r = await get('/a.svg');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-security-policy')!, /default-src 'none'.*sandbox/);
  await r.arrayBuffer();
});

test('only pictures, and only up to a size', async () => {
  assert.equal((await get('/page')).status, 404);
  assert.equal((await get('/nothing')).status, 404);
  assert.equal((await get('/says-big')).status, 404);
  // One that does not say how big it is gets cut off.
  const r = await get('/is-big');
  let size = 0;
  const reader = r.body!.getReader();
  await assert.rejects(async () => { for (let c = await reader.read(); !c.done; c = await reader.read()) size += c.value.length; });
  assert.ok(size <= MAX_PICTURE_BYTES + 1024 * 1024, String(size));
});

test('the server’s own network is out of reach', async () => {
  open = openOutside;
  asked = [];
  assert.equal((await get('/a.png')).status, 404);
  for (const u of ['http://[::1]/a.png', 'http://169.254.169.254/latest/', 'https://user:pw@example.com/a.png', 'https://example.com:22/a.png', 'not a url']) {
    const r = await fetch(`${at(relay)}/?u=${encodeURIComponent(u)}`);
    assert.equal(r.status, 404, u);
  }
  assert.equal(asked.length, 0);
  open = direct;
});
