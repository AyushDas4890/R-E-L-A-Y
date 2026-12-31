// Banners, photos and the rest of a profile, over a real connection.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createLinks } from './links.ts';
import { serve, tabsOf, type Served } from './testKit.ts';

let srv: Served;
const Tab = tabsOf(() => srv.port);
type Tab = InstanceType<typeof Tab>;
let ann: Tab;
let bob: Tab;
before(async () => { srv = await serve(); ann = await Tab.join('ann'); bob = await Tab.join('bob'); });
after(() => srv.stop());

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const file = (dataUrl: string) => ({ name: 'me', type: 'image/png', size: 70, dataUrl });
const seen = () => bob.last('user')!.user;

test('what one person writes on their profile, the others see', async () => {
  await ann.ask({ t: 'profile', bio: 'I train models.', pronouns: 'she/her', place: 'Pune', tz: 'Asia/Kolkata', cover: 'preset:code', links: ['github.com/ann', 'javascript:alert(1)'] }, 200);
  const u = seen();
  assert.deepEqual([u.id, u.bio, u.pronouns, u.place, u.tz, u.cover, u.links], ['ann', 'I train models.', 'she/her', 'Pune', 'Asia/Kolkata', 'preset:code', [{ href: 'https://github.com/ann' }]]);
  await ann.ask({ t: 'profile', title: 'ML Engineer' }, 200);
  assert.deepEqual([seen().title, seen().bio, seen().cover], ['ML Engineer', 'I train models.', 'preset:code'], 'the rest stays');
});

test('experience, education and skills reach the others, cleaned', async () => {
  await ann.ask({ t: 'profile', work: [{ what: 'ML Engineer', where: 'Northwind', from: 2023, to: null }, { what: '', where: '', from: 2020, to: null }], study: [{ what: 'BSc', where: 'Chalmers', from: 2018, to: 2021 }], skills: ['PyTorch', 'pytorch', 'SQL'] }, 200);
  assert.deepEqual([seen().work.length, seen().study[0].where, seen().skills], [1, 'Chalmers', ['PyTorch', 'SQL']]);
  await ann.ask({ t: 'profile', work: [] }, 200);
  assert.deepEqual([seen().work, seen().skills.length], [[], 2]);
});

test('a banner and a photo can be uploaded and taken away', async () => {
  await ann.ask({ t: 'profilePicture', kind: 'cover', file: file(PNG) }, 200);
  await ann.ask({ t: 'profilePicture', kind: 'photo', file: file(PNG) }, 200);
  assert.deepEqual([seen().cover, seen().photo], [PNG, { url: PNG }]);
  await ann.ask({ t: 'profilePicture', kind: 'photo', file: null }, 200);
  await ann.ask({ t: 'profilePicture', kind: 'cover', file: null }, 200);
  assert.deepEqual([seen().cover, seen().photo], ['', undefined]);
});

test('only plain pictures are taken, and never an address', async () => {
  await ann.ask({ t: 'profile', cover: 'preset:day' }, 200);
  for (const bad of ['data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=', 'data:text/html;base64,PGI+', 'https://spy.example/x.png']) {
    const got = await ann.ask({ t: 'profilePicture', kind: 'cover', file: file(bad) }, 200);
    assert.ok(got.some((e) => e.t === 'error'), bad);
  }
  await ann.ask({ t: 'profile', cover: 'https://spy.example/x.png' }, 200);
  assert.equal(ann.last('user')!.user.cover, 'preset:day');
});

test('hosted: an uploaded banner and photo go out as links that end, never under their storage address', () => {
  const links = createLinks({ secret: 's', supabaseUrl: 'https://db.example', address: 'https://relay.example' });
  const at = (name: string) => `https://db.example/storage/v1/object/public/relay-files/0f8fad5b-d9cb-469f-a165-70867728950e/${name}`;
  const out = links.out(JSON.stringify({ t: 'user', user: { id: 'ann', photo: { url: at('photo.jpg') }, cover: at('cover.jpg'), links: [{ href: 'https://github.com/ann' }] } }));
  assert.equal(out.includes('db.example'), false);
  assert.equal(out.match(/https:\/\/relay\.example\/f\//g)?.length, 2);
});
