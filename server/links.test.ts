import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLinks } from './links.ts';

const HOUR = 3_600_000;
const PUBLIC = 'https://x.supabase.co/storage/v1/object/public/relay-files/';
const PATH = '0b6f6a1e-6b1c-4f0a-9c53-0d7a1f2c3d4e/plan.png';
const stored = PUBLIC + PATH;
let now = 1_000 * 6 * HOUR;
const links = createLinks({ secret: 's', supabaseUrl: 'https://x.supabase.co/', address: 'https://relay.example', now: () => now });
const ask = (link: string) => {
  const u = new URL(link);
  return links.fileAt(u.pathname, u.searchParams);
};

test('a stored file leaves the server as a link that ends', () => {
  const sent = JSON.parse(links.out(JSON.stringify({ files: [{ name: 'a', url: stored }], cover: stored, rows: [{ p: [stored, stored] }], text: [{ t: 'x', link: stored }] })));
  const link: string = sent.files[0].url;
  assert.ok(link.startsWith(`https://relay.example/f/${PATH}?`));
  assert.deepEqual([sent.cover, sent.rows[0].p[1], sent.text[0].link], [link, link, link]);
  assert.equal(ask(link), PATH);
  // The same for hours, so the browser can keep the picture; then it changes and the old one ends.
  now += 5 * HOUR;
  assert.equal(links.file(stored), link);
  now += 2 * HOUR;
  assert.notEqual(links.file(stored), link);
  assert.equal(ask(link), PATH);
  now += 6 * HOUR;
  assert.equal(ask(link), null);
  now -= 13 * HOUR;
});

test('a link with anything changed opens nothing', () => {
  const link = links.file(stored);
  assert.equal(ask(link), PATH);
  assert.equal(ask(link.replace('plan', 'plam')), null);
  assert.equal(ask(link.replace(/e=(\d+)/, (_, e) => `e=${Number(e) + 6 * HOUR}`)), null);
  assert.equal(ask(link.replace(/s=.*/, 's=')), null);
  assert.equal(ask(link.replace(/s=.*/, '')), null);
  assert.equal(links.fileAt('/f/../../x', new URLSearchParams()), null);
  const other = createLinks({ secret: 't', supabaseUrl: 'https://x.supabase.co', address: 'https://relay.example', now: () => now });
  assert.equal(ask(other.file(stored)), null);
});

test('a link that comes back is stored in the form that lasts', () => {
  const link = links.file(stored);
  assert.deepEqual(links.in(JSON.stringify({ t: 'blockOps', ops: [{ url: link }] })), { t: 'blockOps', ops: [{ url: stored }] });
  // An edit made on a laptop that slept over the weekend still counts; much later the text stays as it is.
  now += 3 * 24 * HOUR;
  assert.deepEqual(links.in(JSON.stringify({ url: link })), { url: stored });
  now += 10 * 24 * HOUR;
  assert.deepEqual(links.in(JSON.stringify({ url: link })), { url: link });
  now -= 13 * 24 * HOUR;
  const made = link.replace(/s=.*/, 's=AAAAAAAAAAAAAAAAAAAAAA');
  assert.deepEqual(links.in(JSON.stringify({ url: made })), { url: made });
});

test('nobody can have a file signed by naming it', () => {
  const tries = [
    JSON.stringify({ url: stored }),
    JSON.stringify({ url: ` ${stored} ` }),
    JSON.stringify({ url: stored.replace('https://x', 'HTTPS://X') }),
    JSON.stringify({ url: `${stored}#` }),
    JSON.stringify({ rows: [stored] }),
    `{"url":"${stored.replace(/\//g, '\\/')}"}`,
    `{"url":"${stored.replace('relay', '\\u0072elay')}"}`,
  ];
  for (const raw of tries) {
    const back = links.out(JSON.stringify(links.in(raw)));
    assert.ok(!back.includes('/f/'), back);
  }
  // The same for names, pictures and page previews that come from elsewhere.
  const seen = links.foreign({ name: stored, image: stored });
  assert.ok(!links.out(JSON.stringify({ url: seen.name, cover: seen.image })).includes('/f/'));
  // What a person writes in a message is never turned into a link to a file.
  const said = JSON.stringify({ text: stored, title: stored, note: `"url":"${stored}"` });
  assert.equal(links.out(said), said);
});

test('ordinary events come through unchanged', () => {
  for (const ev of [{ t: 'send', text: 'a / b \\ "c" /f/  ' }, { t: 'x', url: 'https://relay.example/about', n: 1.5, z: null }]) {
    assert.deepEqual(links.in(JSON.stringify(ev)), ev);
    assert.equal(links.out(JSON.stringify(ev)), JSON.stringify(ev));
  }
  assert.throws(() => links.in('{'));
});

test('without Supabase, or without an address of its own, the server leaves stored files alone', () => {
  for (const l of [createLinks({ secret: 's', address: 'https://relay.example' }), createLinks({ secret: 's', supabaseUrl: 'https://x.supabase.co' })]) {
    const json = JSON.stringify({ url: stored });
    assert.equal(l.out(json), json);
    assert.deepEqual(l.in(json), { url: stored });
    assert.equal(l.file(stored), stored);
  }
});

test('a picture from elsewhere needs a key that belongs to a person and ends, or a signature of its own', () => {
  const at = (q: Record<string, string>) => links.imageAt(new URLSearchParams(q));
  const u = 'https://pics.example/a.png?b=1&c=2';
  const k = links.imageKey('ann');
  assert.ok(!k.includes('ann'));
  assert.equal(at({ u, k })?.url, u);
  assert.notEqual(at({ u, k })?.who, at({ u, k: links.imageKey('bea') })?.who);
  assert.equal(at({ u, k: `${k}x` }), null);
  assert.equal(at({ u }), null);
  assert.equal(at({ u: 'file:///etc/passwd', k }), null);
  const signed = new URL(links.image(u));
  assert.equal(signed.origin + signed.pathname, 'https://relay.example/img');
  assert.equal(links.imageAt(signed.searchParams)?.url, u);
  signed.searchParams.set('u', 'https://pics.example/b.png');
  assert.equal(links.imageAt(signed.searchParams), null);
  now += 13 * HOUR;
  assert.equal(at({ u, k }), null);
  now -= 13 * HOUR;
  // A signature made for one thing is worth nothing for another.
  const f = new URL(links.file(stored)).searchParams;
  assert.equal(at({ u: PATH, e: f.get('e')!, s: f.get('s')! }), null);
});
