// Whiteboards on a real server: a page kind whose shapes change by ops, live for everyone who has it open, with
// the page's own access rules (src/whiteboard.ts, server/boardRuntime.ts).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { serve, tabsOf, type Ev, type Served } from './testKit.ts';
import { defaults } from '../src/whiteboard.ts';

let srv: Served;
const Tab = tabsOf(() => srv.port);
type Tab = InstanceType<typeof Tab>;
before(async () => { srv = await serve(); });
after(() => srv.stop());

const errorIn = (evs: Ev[]) => evs.find((e) => e.t === 'error');
const box = (id: string, text: string, x = 0) => ({ id, x, y: 0, z: 1, ...defaults('rect'), text });
let ann: Tab, dan: Tab;
let boardId = '';
let pageId = '';

test('a whiteboard is a page: made, opened and changed live by everyone who may edit it', async () => {
  ann = await Tab.join('ann');
  dan = await Tab.join('dan');
  const made = (await ann.ask({ t: 'boardCreate', parentId: null, shared: true, title: 'Launch map' }, 250)).find((e) => e.t === 'pageCreated');
  boardId = made!.id;
  const node = ann.ev.filter((e) => e.t === 'pageNodes').flatMap((e) => e.nodes).find((n: { id: string }) => n.id === boardId);
  assert.equal(node?.kind, 'board');
  const data = (await ann.ask({ t: 'boardGet', id: boardId }, 200)).find((e) => e.t === 'boardData')!;
  pageId = data.board.pages[0].id;
  assert.equal(data.board.pages[0].name, 'Page 1');
  await dan.ask({ t: 'boardGet', id: boardId }, 200);

  const sent = await ann.ask({ t: 'boardOps', id: boardId, ops: [
    { op: 'put', page: pageId, shape: box('relay', 'RELAY') },
    { op: 'put', page: pageId, shape: box('deploy', 'DEPLOYMENT', 400) },
    { op: 'put', page: pageId, shape: { ...box('link', ''), kind: 'arrow', from: { shape: 'relay', x: 0, y: 0 }, to: { shape: 'deploy', x: 0, y: 0 } } },
    { op: 'put', page: 'nowhere', shape: box('lost', 'x') },
  ] }, 250);
  assert.equal(sent.some((e) => e.t === 'boardDelta'), false, 'the sender already has its change');
  const delta = dan.ev.filter((e) => e.t === 'boardDelta').at(-1)!;
  assert.deepEqual(delta.ops.map((o) => (o.op === 'put' ? o.shape.id : '')), ['relay', 'deploy', 'link'], 'only what applied goes out');
  assert.equal(delta.by, 'ann');

  await dan.ask({ t: 'boardOps', id: boardId, ops: [{ op: 'patch', page: pageId, id: 'relay', patch: { fill: 'blue', text: 'RELAY APP' } }] }, 250);
  const back = ann.ev.filter((e) => e.t === 'boardDelta').at(-1)!;
  assert.deepEqual(back.ops[0], { op: 'patch', page: pageId, id: 'relay', patch: { fill: 'blue', text: 'RELAY APP' } });

  // Cursors go to the others with the board open.
  await dan.ask({ t: 'boardCursor', id: boardId, page: pageId, x: 12.4, y: 40 }, 200);
  const cur = ann.ev.filter((e) => e.t === 'boardCursor').at(-1)!;
  assert.deepEqual({ userId: cur.userId, name: cur.name, x: cur.x, y: cur.y }, { userId: 'dan', name: 'dan', x: 12, y: 40 });
});

test('a private whiteboard can’t be opened or changed by others, and a locked one by nobody', async () => {
  const mine = (await ann.ask({ t: 'boardCreate', parentId: null, title: 'Private sketch' }, 250)).find((e) => e.t === 'pageCreated')!.id;
  assert.ok(errorIn(await dan.ask({ t: 'boardGet', id: mine }, 200)));
  assert.ok(errorIn(await dan.ask({ t: 'boardOps', id: mine, ops: [{ op: 'addPage', page: 'p9', name: 'Mine now' }] }, 200)));
  await ann.ask({ t: 'pageUpdate', id: boardId, patch: { locked: true } }, 200);
  assert.match(errorIn(await dan.ask({ t: 'boardOps', id: boardId, ops: [{ op: 'remove', page: pageId, ids: ['relay'] }] }, 200))!.message, /locked/);
  await ann.ask({ t: 'pageUpdate', id: boardId, patch: { locked: false } }, 200);
  // Opening a normal page as a board is refused.
  const plain = (await ann.ask({ t: 'pageCreate', parentId: null, shared: true, title: 'Notes' }, 250)).find((e) => e.t === 'pageCreated')!.id;
  assert.ok(errorIn(await ann.ask({ t: 'boardGet', id: plain }, 200)));
});

test('board text is searchable, a copy keeps the shapes, and it all survives a restart', async () => {
  const hits = (await dan.ask({ t: 'search', q: 'deployment' }, 300)).find((e) => e.t === 'searchResults')!.hits;
  assert.ok(hits.some((h: { id: string }) => h.id === boardId));
  const copy = (await ann.ask({ t: 'pageDuplicate', id: boardId }, 400)).find((e) => e.t === 'pageCreated')?.id
    ?? ann.ev.filter((e) => e.t === 'pageNodes').flatMap((e) => e.nodes).find((n: { title: string }) => n.title === 'Launch map (copy)')?.id;
  assert.ok(copy);
  const copied = (await ann.ask({ t: 'boardGet', id: copy }, 200)).find((e) => e.t === 'boardData')!;
  assert.equal(Object.keys(copied.board.pages[0].shapes).length, 3);
  await srv.restart();
  const again = await Tab.join('dan');
  const data = (await again.ask({ t: 'boardGet', id: boardId }, 250)).find((e) => e.t === 'boardData')!;
  assert.equal(data.board.pages[0].shapes.relay.text, 'RELAY APP');
  assert.equal(data.board.pages[0].shapes.link.to?.shape, 'deploy');
  again.ws.close();
});
