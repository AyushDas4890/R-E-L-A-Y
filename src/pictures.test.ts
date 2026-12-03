import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPictures } from './pictures.ts';

test('a picture from elsewhere is loaded through the server', () => {
  const p = createPictures('https://relay.example', ['https://x.supabase.co']);
  // Without a key nothing is asked of the other site, and nothing of the server either.
  assert.equal(p.src('https://pics.example/a.png'), undefined);
  assert.equal(p.setKey('1.who.sig'), false);
  assert.equal(p.setKey('1.who.sig'), false);
  const u = new URL(p.src('https://pics.example/a.png?b=1&c=é"')!);
  assert.equal(u.origin + u.pathname, 'https://relay.example/img');
  assert.equal(u.searchParams.get('u'), 'https://pics.example/a.png?b=1&c=é"');
  assert.equal(u.searchParams.get('k'), '1.who.sig');
  assert.ok(p.src('HTTP://pics.example/a.png')!.startsWith('https://relay.example/img?'));
  // The second key says that this tab has been open for long.
  assert.equal(p.setKey('2.who.sig'), true);
});

test('files of Relay’s own and inline pictures are loaded as they are', () => {
  const p = createPictures('https://relay.example', ['https://x.supabase.co']);
  for (const own of ['https://relay.example/f/a/b.png?e=1&s=2', 'https://x.supabase.co/storage/v1/object/public/relay-files/a/b.png', 'data:image/png;base64,AA==', 'blob:https://app.example/1']) assert.equal(p.src(own), own);
  for (const bad of [undefined, '', 'javascript:alert(1)', 'file:///c:/x.png', 'data:text/html,x']) assert.equal(p.src(bad), undefined);
  p.setKey('k');
  // Looks like ours, is not.
  for (const near of ['https://relay.example.evil.test/a.png', 'https://relay.example@evil.test/a.png']) assert.ok(p.src(near)!.startsWith('https://relay.example/img?'), near);
});
