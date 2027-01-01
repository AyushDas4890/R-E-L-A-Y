// Working on a whiteboard together, on a real server: who may comment, react and vote, following, versions, notes
// turned into tasks, and copies of boards with databases on them.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { serve, tabsOf, type Ev, type Served } from './testKit.ts';
import { defaults } from '../src/whiteboard.ts';
import type { DbData } from '../src/types.ts';

let srv: Served;
let model: http.Server;
let asked: { path: string; key: string; body: Record<string, any> }[] = [];
const Tab = tabsOf(() => srv.port);
type Tab = InstanceType<typeof Tab>;
let ann: Tab, dan: Tab, vic: Tab;
let id = '';
let p1 = '';
const note = (sid: string, text: string, x = 0) => ({ id: sid, y: 0, z: 1, ...defaults('sticky'), x, text });
const last = (t: Tab, type: string) => t.ev.filter((e) => e.t === type).at(-1) as Ev;
const errorIn = (evs: Ev[]) => evs.find((e) => e.t === 'error')?.message as string | undefined;
const act = (t: Tab, op: object) => t.ask({ t: 'boardSession', id, op }, 200);

before(async () => {
  // Stands in for the model, so that the way from the board to the API and back is the real one.
  model = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    asked.push({ path: req.url ?? '', key: String(req.headers.authorization), body: JSON.parse(Buffer.concat(chunks).toString()) });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ id: 'msg_1', type: 'message', role: 'assistant', model: 'm', stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: 'text', text: JSON.stringify({ summary: 'About the launch.', points: ['Emails'], questions: [] }) }] }));
  });
  await new Promise<void>((r) => model.listen(0, '127.0.0.1', r));
  srv = await serve({ ANTHROPIC_API_KEY: 'test-key', ANTHROPIC_BASE_URL: `http://127.0.0.1:${(model.address() as AddressInfo).port}` });
  ann = await Tab.join('ann');
  dan = await Tab.join('dan');
  vic = await Tab.join('vic');
  id = (await ann.ask({ t: 'boardCreate', parentId: null, shared: true, title: 'Launch' }, 250)).find((e) => e.t === 'pageCreated')!.id;
  // vic may comment, dan may edit.
  await ann.ask({ t: 'pageShare', id, restricted: true, entries: [{ who: { kind: 'user', id: 'ann' }, level: 'full' }, { who: { kind: 'user', id: 'dan' }, level: 'edit' }, { who: { kind: 'user', id: 'vic' }, level: 'comment' }] }, 250);
  for (const t of [ann, dan, vic]) await t.ask({ t: 'boardGet', id }, 200);
  p1 = last(ann, 'boardData').board.pages[0].id;
  await ann.ask({ t: 'boardOps', id, ops: [{ op: 'put', page: p1, shape: note('a', 'Fix the emails') }, { op: 'put', page: p1, shape: note('b', 'Write  the\npost', 300) }] }, 200);
});
after(async () => {
  await srv.stop();
  model.close();
});

test('everyone sees who is here, and sees them leave', async () => {
  assert.equal(last(vic, 'boardData').level, 'comment');
  assert.deepEqual(last(ann, 'boardHere').people.map((p: { id: string }) => p.id).sort(), ['ann', 'dan', 'vic']);
  const eve = await Tab.join('eve');
  assert.ok(errorIn(await eve.ask({ t: 'boardGet', id }, 200)), 'not shared with her');
  assert.ok(errorIn(await eve.ask({ t: 'boardSession', id, op: { op: 'react', shape: 'a', emoji: '👍' } }, 200)));
  eve.ws.close();
  await ann.ask({ t: 'pageShare', id, restricted: true, entries: [{ who: { kind: 'user', id: 'ann' }, level: 'full' }, { who: { kind: 'user', id: 'dan' }, level: 'edit' }, { who: { kind: 'user', id: 'vic' }, level: 'comment' }, { who: { kind: 'user', id: 'eve' }, level: 'view' }] }, 250);
  const again = await Tab.join('eve');
  await again.ask({ t: 'boardGet', id }, 200);
  assert.ok(last(ann, 'boardHere').people.some((p: { id: string }) => p.id === 'eve'));
  assert.ok(errorIn(await again.ask({ t: 'boardSession', id, op: { op: 'react', shape: 'a', emoji: '👍' } }, 200)), 'looking is not taking part');
  again.ws.close();
  await ann.ask({ t: 'boardCursor', id, page: p1, x: 0, y: 0 }, 250);
  assert.ok(!last(ann, 'boardHere').people.some((p: { id: string }) => p.id === 'eve'));
});

test('someone who may comment comments, reacts and votes, but doesn’t draw or run the session', async () => {
  await vic.ask({ t: 'comment', id, text: 'Which emails?', blockId: 'a' }, 250);
  assert.deepEqual([last(ann, 'comments').comments[0].blockId, last(ann, 'comments').comments[0].by], ['a', 'vic']);
  await act(vic, { op: 'react', shape: 'a', emoji: '🎉', userId: 'ann' });
  assert.deepEqual(last(dan, 'boardSession').session.reactions, { a: { '🎉': ['vic'] } });
  assert.ok(errorIn(await vic.ask({ t: 'boardOps', id, ops: [{ op: 'remove', page: p1, ids: ['a'] }] }, 200)));
  assert.match(errorIn(await act(vic, { op: 'timer', do: 'start', seconds: 60 }))!, /can edit/);

  await act(ann, { op: 'vote', do: 'start', question: 'First?', each: 1, page: p1 });
  await act(vic, { op: 'vote', do: 'cast', shape: 'b' });
  const open = last(ann, 'boardSession').session.vote;
  assert.deepEqual([open.voters, open.mine, open.counts], [1, [], undefined], 'others’ dots stay hidden');
  assert.deepEqual(last(vic, 'boardSession').session.vote.mine, ['b']);
  await act(dan, { op: 'vote', do: 'end' });
  assert.deepEqual(last(vic, 'boardSession').session.vote.counts, { b: 1 });
  await act(dan, { op: 'timer', do: 'start', seconds: 60 });
  const t = last(vic, 'boardSession');
  assert.ok(Math.abs(t.session.timer.endsAt - t.now - 60_000) < 50);
});

test('views go only from someone who is followed, and only to who follows', async () => {
  const view = { t: 'boardView', id, page: p1, x: 0, y: 0, w: 800, h: 600 };
  await ann.ask(view, 150);
  assert.equal(last(dan, 'boardView'), undefined);
  await dan.ask({ t: 'boardFollow', id, userId: 'ann' }, 150);
  assert.deepEqual(last(ann, 'boardFollowers').people, ['dan']);
  await ann.ask(view, 150);
  assert.deepEqual([last(dan, 'boardView').userId, last(dan, 'boardView').w], ['ann', 800]);
  assert.equal(last(vic, 'boardView'), undefined);
  await dan.ask({ t: 'boardFollow', id, userId: null }, 150);
  assert.deepEqual(last(ann, 'boardFollowers').people, []);
  await dan.ask({ t: 'boardSummon', id }, 150);
  assert.equal(last(vic, 'boardSummon').userId, 'dan');
  assert.equal(last(dan, 'boardSummon'), undefined);
  assert.ok(errorIn(await vic.ask({ t: 'boardSummon', id }, 150)), 'bringing everyone along takes the right to edit');
});

test('notes become tasks once, in a database under the board, and carry their mark', async () => {
  const sent = await ann.ask({ t: 'boardTasks', id, page: p1, dbId: null, items: [{ title: 'Fix the emails', shape: 'a', priority: 'high' }, { title: 'Write  the\npost', shape: 'b' }, { title: '  ' }] }, 400);
  const made = sent.find((e) => e.t === 'boardTasks')!;
  assert.equal(made.count, 2);
  const mark = last(vic, 'boardDelta').ops;
  assert.deepEqual(mark.map((o: { id: string }) => o.id), ['a', 'b']);
  const { db } = (await dan.ask({ t: 'dbGet', id: made.dbId }, 250)).find((e) => e.t === 'dbData') as Ev & { db: DbData };
  const prop = (name: string) => db.props.find((p) => p.name === name)!;
  assert.deepEqual(db.rows.map((r) => r.props[prop('Name').id]), ['Fix the emails', 'Write the post']);
  assert.equal(db.rows[0].props[prop('Priority').id], prop('Priority').options!.find((o) => o.name === 'High')!.id);
  assert.equal(db.rows[0].props[prop('Status').id], prop('Status').options![0].id);
  assert.equal(mark[0].patch.task.row, db.rows[0].id);
  assert.match(errorIn(await ann.ask({ t: 'boardTasks', id, page: p1, dbId: made.dbId, items: [{ title: 'Fix the emails', shape: 'a' }] }, 250))!, /nothing here/, 'it is a task already');
  // Nobody puts tasks where they may not write.
  const secret = (await ann.ask({ t: 'dbCreate', parentId: null, title: 'Mine', preset: 'tasks' }, 250)).find((e) => e.t === 'pageCreated')!.id;
  assert.match(errorIn(await dan.ask({ t: 'boardTasks', id, page: p1, dbId: secret, items: [{ title: 'Sneak in' }] }, 250))!, /can’t add/);

  // A copy of the board shows its own copy of the database.
  await ann.ask({ t: 'boardOps', id, ops: [{ op: 'put', page: p1, shape: { id: 'live', x: 0, y: 500, z: 2, ...defaults('data'), ref: made.dbId } }] }, 200);
  const copy = (await ann.ask({ t: 'pageDuplicate', id }, 500)).find((e) => e.t === 'pageCreated')!.id;
  const copied = (await ann.ask({ t: 'boardGet', id: copy }, 250)).find((e) => e.t === 'boardData')!;
  const ref = copied.board.pages[0].shapes.live.ref;
  assert.notEqual(ref, made.dbId);
  assert.equal((await ann.ask({ t: 'dbGet', id: ref }, 250)).find((e) => e.t === 'dbData')!.db.rows.length, 2);
  assert.deepEqual(copied.session.reactions, {}, 'who reacted stays with the original');
});

test('versions: kept by name, looked at, restored for everyone, and the restore can be undone', async () => {
  await ann.ask({ t: 'boardKeep', id, name: 'Before the cut' }, 250);
  await dan.ask({ t: 'boardOps', id, ops: [{ op: 'remove', page: p1, ids: ['a', 'b', 'live'] }] }, 200);
  const list = (await dan.ask({ t: 'boardHistory', id }, 200)).find((e) => e.t === 'boardHistory')!.versions;
  assert.deepEqual([list[0].name, list[0].by], ['Before the cut', 'ann']);
  const seen = (await dan.ask({ t: 'boardHistory', id, versionId: list[0].id }, 200)).find((e) => e.t === 'boardHistory')!;
  assert.equal(seen.preview!.board.pages[0].shapes.a.text, 'Fix the emails');
  assert.ok(errorIn(await vic.ask({ t: 'boardHistory', id }, 200)));
  assert.ok(errorIn(await vic.ask({ t: 'boardRestore', id, versionId: list[0].id }, 200)));
  await dan.ask({ t: 'boardRestore', id, versionId: list[0].id }, 300);
  const back = last(vic, 'boardData');
  assert.deepEqual([back.restored, back.level, Object.keys(back.board.pages[0].shapes).length], [true, 'comment', 3]);
  // Changing what came back must not change the version it came from.
  await dan.ask({ t: 'boardOps', id, ops: [{ op: 'patch', page: p1, id: 'a', patch: { text: 'Changed' } }] }, 200);
  const after = (await dan.ask({ t: 'boardHistory', id, versionId: list[0].id }, 200)).find((e) => e.t === 'boardHistory')!;
  assert.equal(after.preview!.board.pages[0].shapes.a.text, 'Fix the emails');
  assert.ok(after.versions.length > list.length, 'what was there before the restore is kept too');
});

test('Relay AI: asked over the real client, answered to who asked, within their rights', async () => {
  assert.equal(last(vic, 'boardData').ai, true);
  const got = (await vic.ask({ t: 'boardAi', id, page: p1, req: 'r1', ask: { kind: 'summary' } }, 1500)).find((e) => e.t === 'boardAi')!;
  assert.deepEqual(got.answer, { kind: 'summary', text: 'About the launch.', points: ['Emails'], questions: [] });
  assert.equal(last(ann, 'boardAi'), undefined);
  assert.equal(asked[0].key, 'Bearer test-key');
  assert.match(asked[0].path, /^\/v1\/messages/);
  assert.match(asked[0].body.messages[0].content, /Changed/);
  assert.equal(asked[0].body.output_config.format.type, 'json_schema');
  asked = [];
  assert.ok(errorIn(await vic.ask({ t: 'boardAi', id, page: p1, req: 'r2', ask: { kind: 'plan', ids: [] } }, 300)), 'a plan is for people who can edit');
  assert.equal(asked.length, 0);
});

test('a locked board keeps its drawing; talking goes on; and it all survives a restart', async () => {
  await ann.ask({ t: 'pageUpdate', id, patch: { locked: true } }, 200);
  const v = last(dan, 'boardHistory').versions[0].id;
  assert.match(errorIn(await dan.ask({ t: 'boardRestore', id, versionId: v }, 200))!, /locked/);
  assert.match(errorIn(await dan.ask({ t: 'boardTasks', id, page: p1, dbId: null, items: [{ title: 'x' }] }, 200))!, /locked/);
  await act(dan, { op: 'react', shape: 'a', emoji: '👀' });
  assert.deepEqual(last(ann, 'boardSession').session.reactions.a, { '🎉': ['vic'], '👀': ['dan'] });
  await new Promise((r) => setTimeout(r, 1500));
  await srv.restart();
  const back = await Tab.join('dan');
  const data = (await back.ask({ t: 'boardGet', id }, 250)).find((e) => e.t === 'boardData')!;
  assert.deepEqual(data.session.reactions.a, { '🎉': ['vic'], '👀': ['dan'] });
  assert.equal(data.comments.length, 1);
  assert.ok((await back.ask({ t: 'boardHistory', id }, 200)).find((e) => e.t === 'boardHistory')!.versions.length > 1);
  back.ws.close();
});

test('versions are stored apart from the board, and go with it', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const t = await Tab.join('ann');
  const mine = (await t.ask({ t: 'boardCreate', parentId: null, title: 'Short-lived' }, 250)).find((e) => e.t === 'pageCreated')!.id;
  const page = (await t.ask({ t: 'boardGet', id: mine }, 200)).find((e) => e.t === 'boardData')!.board.pages[0].id;
  await t.ask({ t: 'boardOps', id: mine, ops: [{ op: 'put', page, shape: note('a', 'one') }] }, 150);
  // The first change to a board with something on it keeps what was there; the next ones, soon after, don't.
  await t.ask({ t: 'boardOps', id: mine, ops: [{ op: 'patch', page, id: 'a', patch: { text: 'two' } }] }, 150);
  await t.ask({ t: 'boardOps', id: mine, ops: [{ op: 'patch', page, id: 'a', patch: { text: 'three' } }] }, 1500);
  const files = () => fs.readdirSync(path.join(srv.data, 'pages', 'hq')).filter((f) => f.startsWith(mine));
  assert.deepEqual(files().sort(), [`${mine}.json`, `${mine}.versions.json`].sort());
  const kept = JSON.parse(fs.readFileSync(path.join(srv.data, 'pages', 'hq', `${mine}.versions.json`), 'utf8'));
  assert.deepEqual((kept.boards ?? kept.data?.boards).map((v: { board: { pages: { shapes: Record<string, { text: string }> }[] } }) => v.board.pages[0].shapes.a.text), ['one']);
  const refused = await t.ask({ t: 'pageGet', id: `${mine}.versions` }, 200);
  assert.ok(refused.some((e) => e.t === 'pageRevoked' && e.id === `${mine}.versions`) && !refused.some((e) => e.t === 'pageBody'), 'not a page anyone can open');
  await t.ask({ t: 'pageTrash', id: mine }, 200);
  await t.ask({ t: 'pageDelete', id: mine }, 400);
  assert.deepEqual(files(), []);
  t.ws.close();
});
