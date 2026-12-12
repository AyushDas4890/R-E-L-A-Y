import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkSubItems, nestRows, progressOf, subItemsOf, wouldLoop } from './subItems.ts';
import type { DbData, Row } from './types.ts';

const S = { parent: 'par', children: 'kids' };
const row = (id: string, parent?: string, extra: Record<string, unknown> = {}): Row =>
  ({ id, props: { ...(parent ? { par: [parent] } : {}), ...extra }, createdBy: 'u', createdAt: 0, editedBy: 'u', editedAt: 0, order: 0 }) as Row;
const db = (rows: Row[], more: Partial<DbData> = {}): DbData => ({
  props: [{ id: 'title', name: 'Name', type: 'title' }, { id: 'par', name: 'Parent item', type: 'relation' }, { id: 'kids', name: 'Sub-items', type: 'relation' },
    { id: 'st', name: 'Status', type: 'status', options: [{ id: 'todo', name: 'To do', color: 'gray', group: 'todo' }, { id: 'done', name: 'Done', color: 'green', group: 'done' }] }],
  views: [], rows, templates: [], automations: [], form: { enabled: false, title: '', description: '', fields: [], required: [], submitLabel: '' }, locked: false, subItems: S, ...more,
});

test('sub-items are on only while both properties exist', () => {
  assert.deepEqual(subItemsOf(db([])), S);
  assert.equal(subItemsOf(db([], { subItems: undefined })), undefined);
  const d = db([]);
  d.props = d.props.filter((p) => p.id !== 'kids');
  assert.equal(subItemsOf(d), undefined);
});

test('a loop is spotted however deep it is', () => {
  const rows = [row('a'), row('b', 'a'), row('c', 'b')];
  assert.equal(wouldLoop(rows, S, 'a', 'c'), true);
  assert.equal(wouldLoop(rows, S, 'a', 'a'), true);
  assert.equal(wouldLoop(rows, S, 'c', 'a'), false);
});

test('a row keeps one parent, and links that would loop are dropped', () => {
  const d = db([row('a'), row('b', 'a'), row('c', 'b')]);
  assert.deepEqual(checkSubItems(d, 'c', { par: ['a', 'b'] }), { values: { par: ['a'] }, dropped: 1 });
  assert.deepEqual(checkSubItems(d, 'a', { par: ['c'] }), { values: { par: [] }, dropped: 1 });
  assert.deepEqual(checkSubItems(d, 'c', { kids: ['a', 'c'] }), { values: { kids: [] }, dropped: 2 });
  assert.deepEqual(checkSubItems(d, 'a', { title: 'x' }), { values: { title: 'x' }, dropped: 0 });
  assert.deepEqual(checkSubItems(db([], { subItems: undefined }), 'a', { par: ['b', 'c'] }).values, { par: ['b', 'c'] });
});

test('nesting keeps the order and puts sub-items under their parent', () => {
  const rows = [row('c', 'a'), row('a'), row('d'), row('b', 'a'), row('e', 'b')];
  assert.deepEqual(nestRows(rows, S).map((n) => `${n.row.id}${n.depth}:${n.kids}`), ['a0:2', 'c1:0', 'b1:1', 'e2:0', 'd0:0']);
  assert.deepEqual(nestRows(rows, S, new Set(['b'])).map((n) => n.row.id), ['a', 'c', 'b', 'd']);
  assert.deepEqual(nestRows(rows, S, new Set(['a'])).map((n) => n.row.id), ['a', 'd']);
});

test('a row whose parent is filtered out shows at the top, and an old loop still shows', () => {
  assert.deepEqual(nestRows([row('b', 'a')], S).map((n) => [n.row.id, n.depth]), [['b', 0]]);
  assert.deepEqual(nestRows([row('x', 'y'), row('y', 'x')], S).map((n) => n.row.id).sort(), ['x', 'y']);
});

test('progress counts done sub-items by status', () => {
  const parent = row('a', undefined, { kids: ['b', 'c', 'gone'] });
  const d = db([parent, row('b', 'a', { st: 'done' }), row('c', 'a', { st: 'todo' })]);
  assert.deepEqual(progressOf(d, parent), { done: 1, total: 2 });
  assert.equal(progressOf(d, d.rows[1]), null);
});
