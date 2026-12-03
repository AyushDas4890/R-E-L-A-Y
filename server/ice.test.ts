import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { cleanIce, createIce } from './ice.ts';

test('without settings there are no relay servers and nothing is fetched', async () => {
  const ice = createIce({}, (() => assert.fail('no request expected')) as unknown as typeof fetch);
  assert.equal(ice.personal, false);
  assert.equal(await ice.issue(), null);
  assert.deepEqual(ice.fixed, []);
});

test('a relay of your own comes from the server settings', () => {
  const ice = createIce({ TURN_URLS: 'turn:turn.example.com:3478, turns:turn.example.com:5349, javascript:alert(1)', TURN_USERNAME: 'u', TURN_CREDENTIAL: 'p' });
  assert.deepEqual(ice.fixed, [{ urls: ['turn:turn.example.com:3478', 'turns:turn.example.com:5349'], username: 'u', credential: 'p' }]);
  assert.equal(ice.personal, false);
});

test('a relay of your own with a shared secret gives every tab a password that ends', async () => {
  const ice = createIce({ TURN_URLS: 'turn:turn.example.com:3478', TURN_SECRET: 's3cret', TURN_USERNAME: 'u', TURN_CREDENTIAL: 'p' }, undefined, () => 1_000_000_000_000);
  // The password that never ends is not handed out any more, and the secret never is.
  assert.deepEqual(ice.fixed, []);
  const [a, b] = [(await ice.issue())!.servers[0], (await ice.issue())!.servers[0]];
  assert.notEqual(a.username, b.username);
  assert.equal(Number(a.username!.split(':')[0]), 1_000_000_000 + 4 * 60 * 60);
  assert.equal(a.credential, createHmac('sha1', 's3cret').update(a.username!).digest('base64'));
  assert.ok(!JSON.stringify([a, b]).includes('s3cret'));
});

test('with Cloudflare every tab gets its own password, which is ended when the tab leaves', async () => {
  let made = 0;
  let ok = true;
  const ended: string[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    assert.equal((init.headers as Record<string, string>).authorization, 'Bearer tok');
    const gone = /\/keys\/key1\/credentials\/(.+)\/revoke$/.exec(url);
    if (gone) {
      ended.push(decodeURIComponent(gone[1]));
      return new Response(null, { status: 204 });
    }
    assert.match(url, /\/keys\/key1\/credentials\/generate-ice-servers$/);
    assert.ok(JSON.parse(String(init.body)).ttl <= 4 * 60 * 60);
    made += 1;
    const username = `u/${made}`;
    return ok ? new Response(JSON.stringify({ iceServers: [{ urls: ['stun:t.example:3478'] }, { urls: ['turn:t.example:3478?transport=udp', 'turn:t.example:53?transport=udp'], username, credential: 'c' }] }), { status: 201 }) : new Response('', { status: 500 });
  }) as unknown as typeof fetch;
  const ice = createIce({ CLOUDFLARE_TURN_KEY_ID: 'key1', CLOUDFLARE_TURN_API_TOKEN: 'tok' }, fetcher);
  assert.equal(ice.personal, true);
  const a = (await ice.issue())!;
  const b = (await ice.issue())!;
  assert.deepEqual(a.servers[1], { urls: ['turn:t.example:3478?transport=udp'], username: 'u/1', credential: 'c' });
  assert.equal(b.servers[1].username, 'u/2');
  a.end();
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(ended, ['u/1']);
  ok = false;
  assert.equal(await ice.issue(), null);
});

test('an unexpected answer gives no servers', () => {
  for (const raw of [null, {}, { iceServers: 'x' }, { iceServers: [null, { urls: 5 }, { urls: ['http://x'] }] }]) assert.deepEqual(cleanIce(raw), []);
});
