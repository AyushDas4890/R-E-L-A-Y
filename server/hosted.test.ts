// The hosted setup: sign-ins that end, rows and files (and the sign-in document) in a stand-in for Supabase.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { authCall, fakeSupabase, emailOf, passwordSignIn, serve, sleep, tabsOf, tokenOf, type FakeSupabase, type Served } from './testKit.ts';

let base: FakeSupabase;
let srv: Served;
const Tab = tabsOf(() => srv.port);

before(async () => {
  base = await fakeSupabase();
  srv = await serve({ ...base.env, RELAY_RENEW_GRACE_MS: '300', RELAY_SESSION_RECHECK_MS: '300' });
});
after(async () => {
  await srv.stop();
  await base.stop();
});

test('a connection ends when its sign-in does, and only the same person can carry it on', async () => {
  const gone = await Tab.join('ann');
  const stays = await Tab.join('bea');
  const thief = await Tab.join('cat');
  assert.ok(gone.snap && stays.snap && thief.snap);
  const before = stays.ev.filter((e) => e.t === 'init').length;
  // A second sign-in of the same person carries the connection on.
  const fresh = await passwordSignIn(srv.port, emailOf('bea'));
  stays.send({ t: 'renew', token: fresh.token });
  // Another person's token does not, and a made-up one changes nothing.
  thief.send({ t: 'renew', token: await tokenOf(srv.port, 'bea') });
  assert.equal(await Promise.race([thief.closed, sleep(1000).then(() => 0)]), 4402);
  gone.send({ t: 'renew', token: `${(await tokenOf(srv.port, 'ann')).slice(0, -6)}AAAAAA` });
  // Signing out ends the session, and the socket that used it is told to sign in again.
  const out = await authCall(srv.port, '/sign-out', {}, { authorization: `Bearer ${await tokenOf(srv.port, 'ann')}` });
  assert.equal(out.status, 200);
  assert.equal(await Promise.race([gone.closed, sleep(4000).then(() => 0)]), 4402);
  // The renewed one kept its place: no second snapshot, and messages still go through.
  assert.equal(stays.ev.filter((e) => e.t === 'init').length, before);
  const r = await stays.ask({ t: 'send', channelId: 'general', text: 'still here' });
  assert.ok(r.some((e) => e.t === 'message' && e.message.text === 'still here'));
  assert.ok(!gone.ev.some((e) => e.t === 'message' && e.message.text === 'still here'));
  // The signed-out token opens nothing any more.
  const again = await Tab.join(await tokenOf(srv.port, 'ann'));
  assert.equal(again.last('error')?.code, 'auth-required');
  stays.ws.close();
});

test('a change sent again after a dropped connection counts once, and a lost one is not skipped', async () => {
  const token = await tokenOf(srv.port, 'dan');
  const auth = { t: 'auth', token, workspace: 'hq', tab: 'tab-of-dan-1' };
  const said = (t: InstanceType<typeof Tab>) => t.snap.messages.filter((m) => m.userId === 'dan').map((m) => m.text);
  const one = await Tab.open();
  // Before the sign-in nothing is counted.
  one.send({ t: 'send', channelId: 'general', text: 'early', n: 1 });
  await one.ask(auth);
  assert.equal(one.last('ack')!.n, 0);
  const r = await one.ask({ t: 'send', channelId: 'general', text: 'first', n: 2 });
  assert.equal(r.find((e) => e.t === 'ack')!.n, 2);
  one.send({ t: 'send', channelId: 'general', text: 'first', n: 2 });
  await sleep(100);
  // The connection goes away without the server noticing; the tab is back on a new one.
  const two = await Tab.open();
  await two.ask(auth);
  assert.equal(two.last('ack')!.n, 2);
  assert.deepEqual(said(two), ['first']);
  await Promise.race([one.closed, sleep(1000).then(() => assert.fail('the old connection stays'))]);
  assert.deepEqual(two.snap.online.filter((u) => u === 'dan'), ['dan']);
  // Another person with the same tab name has a count of their own.
  const eve = await Tab.open();
  await eve.ask({ ...auth, token: await tokenOf(srv.port, 'eve') });
  assert.equal(eve.last('ack')!.n, 0);
  assert.equal(two.ws.readyState, 1);
  // A tab that knows nothing about this works as before.
  const old = await Tab.join(token, 'hq');
  assert.equal(old.last('ack'), undefined);
  assert.ok((await old.ask({ t: 'send', channelId: 'general', text: 'plain' })).some((e) => e.t === 'message'));
  for (const t of [two, eve, old]) t.ws.close();
});

test('page edits that are sent again keep both versions of a line', async () => {
  const f = await Tab.join('fay', 'hq');
  const g = await Tab.join('gil', 'hq');
  const id = (await f.ask({ t: 'pageCreate', parentId: null, shared: true, title: 'Plan' })).find((e) => e.t === 'pageCreated')!.id;
  const line = (text: string) => ({ text: [{ t: text }] });
  await f.ask({ t: 'blockOps', id, ops: [{ op: 'insert', parent: null, after: null, block: { id: 'b1', type: 'text', ...line('start'), children: [], rev: 1 } }] });
  await g.ask({ t: 'blockOps', id, ops: [{ op: 'update', id: 'b1', patch: line('from Gil'), baseRev: 1 }] });
  const r = await f.ask({ t: 'blockOps', id, keep: true, ops: [{ op: 'update', id: 'b1', patch: line('from Fay'), baseRev: 1 }] });
  assert.ok(!r.some((e) => e.t === 'blockConflict'));
  const body = (await g.ask({ t: 'pageGet', id })).find((e) => e.t === 'pageBody')!;
  assert.deepEqual(body.blocks.map((b: { text: { t: string }[] }) => b.text[0].t), ['from Gil', 'from Fay']);
  // Once more, as when only the answer was lost: no third line.
  await f.ask({ t: 'blockOps', id, keep: true, ops: [{ op: 'update', id: 'b1', patch: line('from Gil'), baseRev: 1 }] });
  assert.equal((await g.ask({ t: 'pageGet', id })).find((e) => e.t === 'pageBody')!.blocks.length, 2);
  f.ws.close();
  g.ws.close();
});

const dataUrl = (text: string) => `data:text/plain;base64,${Buffer.from(text).toString('base64')}`;
const PUBLIC = () => `${base.url}/storage/v1/object/public/relay-files/`;
const follow = async (link: string) => {
  const first = await fetch(link, { redirect: 'manual' });
  if (first.status !== 302) return { status: first.status, text: '' };
  const r = await fetch(first.headers.get('location')!);
  return { status: r.status, text: await r.text() };
};

test('an uploaded file is private: people get a link that ends, the workspace keeps the lasting form', async () => {
  const h = await Tab.join('hal', 'hq');
  const i = await Tab.join('ida', 'hq');
  await h.ask({ t: 'send', channelId: 'general', text: 'see file', files: [{ name: 'plan.txt', type: 'text/plain', dataUrl: dataUrl('the plan') }] }, 400);
  const got = i.ev.find((e) => e.t === 'message' && e.message.text === 'see file')!.message;
  const link: string = got.files[0].url;
  assert.ok(link.startsWith(`http://localhost:${srv.port}/f/`), link);
  assert.deepEqual(await follow(link), { status: 200, text: 'the plan' });
  assert.equal((await follow(link.replace(/s=./, 's=_'))).status, 404);
  // The old kind of address, which never ended, opens nothing.
  const path = new URL(link).pathname.slice(3);
  assert.equal((await fetch(PUBLIC() + path)).status, 400);
  // The server itself can still read it.
  const sum = await h.ask({ t: 'fileSummary', id: got.id, index: 0 }, 300);
  assert.ok(sum.some((e) => e.t === 'message' && /Summary of plan.txt/.test(e.message.text)), JSON.stringify(sum));
  // A later snapshot and an export have working links too, and the data at rest has none.
  const j = await Tab.join('ida', 'hq');
  assert.deepEqual(await follow(j.snap.messages.find((m) => m.text === 'see file')!.files![0].url!), { status: 200, text: 'the plan' });
  await sleep(500);
  const kept = JSON.stringify([...base.rows.values()]);
  assert.ok(kept.includes(PUBLIC() + path) && !kept.includes('/f/'));

  // On a page: uploaded, put in a block, read by someone else. Naming a file does not open it.
  const id = (await h.ask({ t: 'pageCreate', parentId: null, shared: true, title: 'Files' })).find((e) => e.t === 'pageCreated')!.id;
  const up = (await h.ask({ t: 'pageUpload', id, blockId: 'b1', file: { name: 'pic.txt', type: 'text/plain', dataUrl: dataUrl('a picture') } }, 400)).find((e) => e.t === 'pageUploaded')!;
  const block = (bid: string, url: string) => ({ op: 'insert', parent: null, after: null, block: { id: bid, type: 'file', text: [], children: [], rev: 1, url } });
  await h.ask({ t: 'blockOps', id, ops: [block('b1', up.url), block('b2', PUBLIC() + path)] });
  const blocks = (await i.ask({ t: 'pageGet', id })).find((e) => e.t === 'pageBody')!.blocks as { id: string; url: string }[];
  const at = (bid: string) => blocks.find((b) => b.id === bid)!.url;
  assert.deepEqual(await follow(at('b1')), { status: 200, text: 'a picture' });
  assert.ok(!at('b2').includes('/f/'), at('b2'));
  for (const t of [h, i, j]) t.ws.close();
});

test('every tab gets a key for pictures from elsewhere, and only with it does the server fetch one', async () => {
  const k = await Tab.join('kim', 'hq');
  const home = await Tab.join('kim', 'home');
  const key = k.last('imageKey')!.key;
  assert.equal(home.last('imageKey')!.key, key);
  const ask = (q: string) => fetch(`http://127.0.0.1:${srv.port}/img?u=${encodeURIComponent(`${base.url}/x.png`)}${q}`).then((r) => r.status);
  assert.equal(await ask(''), 403);
  assert.equal(await ask(`&k=${key}x`), 403);
  // The right key, but an address inside the server's own network.
  assert.equal(await ask(`&k=${key}`), 404);
  k.ws.close();
  home.ws.close();
});

test('a tab that stays open for longer than links last can get new ones without losing its place', async () => {
  const quick = await serve({ ...base.env, RELAY_LINK_WINDOW_MS: '1500' });
  const Quick = tabsOf(() => quick.port);
  const m = await Quick.join('mia', 'hq');
  const n = await Quick.join('ned', 'hq');
  await m.ask({ t: 'send', channelId: 'general', text: 'for later', files: [{ name: 'l.txt', type: 'text/plain', dataUrl: dataUrl('later') }] }, 400);
  const urlIn = (t: InstanceType<typeof Quick>) => t.snap.messages.find((x) => x.text === 'for later')!.files![0].url!;
  const old = n.ev.find((e) => e.t === 'message' && e.message.text === 'for later')!.message.files[0].url;
  const keys = () => new Set(n.ev.filter((e) => e.t === 'imageKey').map((e) => e.key)).size;
  const first = keys();
  await sleep(3500);
  assert.equal((await follow(old)).status, 404);
  // The new key is the sign that links are getting old.
  assert.ok(keys() > first);
  const went = m.ev.length;
  await n.ask({ t: 'refresh' }, 200);
  assert.deepEqual(await follow(urlIn(n)), { status: 200, text: 'later' });
  assert.ok(!m.ev.slice(went).some((e) => e.t === 'presence' || e.t === 'user'), 'nobody else notices');
  m.ws.close();
  n.ws.close();
  await quick.stop();
});

test('a published page shows its files and pictures through the server', async () => {
  const l = await Tab.join('lea', 'hq');
  const id = (await l.ask({ t: 'pageCreate', parentId: null, shared: true, title: 'Open' })).find((e) => e.t === 'pageCreated')!.id;
  const up = (await l.ask({ t: 'pageUpload', id, blockId: 'p1', file: { name: 'pic.png', type: 'image/png', dataUrl: 'data:image/png;base64,iVBORw0KGgo=' } }, 400)).find((e) => e.t === 'pageUploaded')!;
  const block = (bid: string, url: string) => ({ op: 'insert', parent: null, after: null, block: { id: bid, type: 'image', text: [], children: [], rev: 1, url } });
  await l.ask({ t: 'blockOps', id, ops: [block('p1', up.url), block('p2', 'https://pics.example/a.png?x=1&y=2')] });
  await l.ask({ t: 'pagePublish', id, on: true });
  const token = (await l.ask({ t: 'pageGet', id })).find((e) => e.t === 'pageBody')!.page!.publish!.token;
  const r = await fetch(`http://127.0.0.1:${srv.port}/p/${token}`);
  const html = await r.text();
  const sources = [...html.matchAll(/<img src="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, '&'));
  assert.equal(sources.length, 2);
  const own = sources.find((s) => s.includes('/f/'))!;
  const theirs = new URL(sources.find((s) => s !== own)!);
  assert.equal((await fetch(own, { redirect: 'manual' })).status, 302);
  assert.equal(theirs.origin + theirs.pathname, `http://localhost:${srv.port}/img`);
  assert.equal(theirs.searchParams.get('u'), 'https://pics.example/a.png?x=1&y=2');
  const policy = r.headers.get('content-security-policy')!;
  assert.match(policy, new RegExp(`img-src 'self' http://localhost:${srv.port} ${base.url} data:;`));
  l.ws.close();
});
