// The calendar subscription link on a real server: it serves what the person's calendar shows, as .ics,
// and a reset stops the old link at once.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { serve, tabsOf, tokenOf, type Ev, type Served } from './testKit.ts';

let srv: Served;
const Tab = tabsOf(() => srv.port);
before(async () => { srv = await serve({ RELAY_OPEN_HQ: '' }); });
after(() => srv.stop());
const get = (path: string) => fetch(`http://127.0.0.1:${srv.port}${path}`);

test('a calendar link serves dated rows as .ics, and a new link ends the old one', async () => {
  const t = await Tab.open();
  await t.ask({ t: 'auth', token: await tokenOf(srv.port, 'cal') }, 200);
  const ws = (await t.ask({ t: 'createWorkspace', name: 'Cal, Inc' }, 300)).find((e) => e.t === 'workspaceCreated')!.id;
  t.ws.close();
  const me = await Tab.join('cal', ws);
  const id = (( await me.ask({ t: 'dbCreate', parentId: null, shared: true, title: 'Tasks', preset: 'tasks' }, 200)).find((e) => e.t === 'pageCreated') as Extract<Ev, { t: 'pageCreated' }>).id;
  const db = ((await me.ask({ t: 'dbGet', id }, 200)).find((e) => e.t === 'dbData') as Extract<Ev, { t: 'dbData' }>).db;
  const due = db.props.find((p) => p.type === 'date')!.id;
  await me.ask({ t: 'rowCreate', id, props: { [db.props[0].id]: 'Ship v2', [due]: { start: '2026-12-18' } } }, 150);

  const first = (await me.ask({ t: 'calendarLink' }, 150)).find((e) => e.t === 'calendarLink') as Extract<Ev, { t: 'calendarLink' }>;
  const again = (await me.ask({ t: 'calendarLink' }, 150)).find((e) => e.t === 'calendarLink') as Extract<Ev, { t: 'calendarLink' }>;
  assert.equal(again.token, first.token, 'asking again gives the same link');
  const res = await get(`/cal/${first.token}.ics`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') ?? '', /text\/calendar/);
  const ics = await res.text();
  assert.match(ics, /SUMMARY:Ship v2/);
  assert.match(ics, /DTSTART;VALUE=DATE:20261218/);
  assert.match(ics, /X-WR-CALNAME:Cal\\, Inc · Relay/);

  const fresh = (await me.ask({ t: 'calendarLink', reset: true }, 150)).find((e) => e.t === 'calendarLink') as Extract<Ev, { t: 'calendarLink' }>;
  assert.notEqual(fresh.token, first.token);
  assert.equal((await get(`/cal/${first.token}.ics`)).status, 404);
  assert.equal((await get(`/cal/${fresh.token}.ics`)).status, 200);
  assert.equal((await get('/cal/made.up.ics')).status, 404);
});
