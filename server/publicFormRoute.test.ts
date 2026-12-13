// A public form on a real server: the link shows the form, an answer becomes a row, the trap saves nothing,
// and closing the link stops it at once.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { serve, tabsOf, tokenOf, type Ev, type Served } from './testKit.ts';

let srv: Served;
const Tab = tabsOf(() => srv.port);
before(async () => { srv = await serve({ RELAY_OPEN_HQ: '' }); });
after(() => srv.stop());

const post = (path: string, pairs: [string, string][]) => fetch(`http://127.0.0.1:${srv.port}${path}`, {
  method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(pairs).toString(),
});

test('a public form takes answers from anyone with the link, and closes at once', async () => {
  const t = await Tab.open();
  await t.ask({ t: 'auth', token: await tokenOf(srv.port, 'fay') }, 200);
  const ws = (await t.ask({ t: 'createWorkspace', name: 'Forms' }, 300)).find((e) => e.t === 'workspaceCreated')!.id;
  t.ws.close();
  const fay = await Tab.join('fay', ws);
  const made = await fay.ask({ t: 'dbCreate', parentId: null, shared: true, title: 'Requests', preset: 'tasks' }, 200);
  const id = (made.find((e) => e.t === 'pageCreated') as Extract<Ev, { t: 'pageCreated' }>).id;
  const data = (await fay.ask({ t: 'dbGet', id }, 200)).find((e) => e.t === 'dbData') as Extract<Ev, { t: 'dbData' }>;
  const title = data.db.props[0].id;
  await fay.ask({ t: 'dbForm', id, patch: { enabled: true, fields: [title], required: [title] } }, 150);
  const meta = (await fay.ask({ t: 'dbForm', id, patch: { public: true } }, 200)).find((e) => e.t === 'pageMeta') as Extract<Ev, { t: 'pageMeta' }>;
  const link = `/form/${meta.page.formLink!.token}`;

  const page = await fetch(`http://127.0.0.1:${srv.port}${link}`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy') ?? '', /form-action 'self'/);
  assert.match(await page.text(), new RegExp(`name="f-${title}"`));

  // a missing required answer shows the form again with the reason
  const empty = await post(link, [[`f-${title}`, '']]);
  assert.match(await empty.text(), /required/);
  // an answer becomes a row
  const ok = await post(link, [[`f-${title}`, 'New laptop please']]);
  assert.match(await ok.text(), /your answer is in/);
  // the trap: thanks, but nothing saved
  await post(link, [[`f-${title}`, 'spam'], ['website', 'http://spam.example']]);
  const rows = ((await fay.ask({ t: 'dbGet', id }, 200)).find((e) => e.t === 'dbData') as Extract<Ev, { t: 'dbData' }>).db.rows;
  assert.deepEqual(rows.map((r) => r.props[title]), ['New laptop please']);
  assert.equal(rows[0].createdBy, 'form');

  // closing the link stops it at once
  await fay.ask({ t: 'dbForm', id, patch: { public: false } }, 150);
  assert.equal((await fetch(`http://127.0.0.1:${srv.port}${link}`)).status, 404);
  assert.equal((await post(link, [[`f-${title}`, 'late']])).status, 404);
  // a made-up token is a 404, not an error
  assert.equal((await fetch(`http://127.0.0.1:${srv.port}/form/nope.nope`)).status, 404);
});
