import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutDefaults } from './dbLayout.ts';
import { matchRule } from './dbquery.ts';
import type { Property, View } from './types.ts';

const props: Property[] = [
  { id: 't', name: 'Name', type: 'title' }, { id: 's', name: 'Status', type: 'status', options: [] },
  { id: 'd', name: 'Due', type: 'date' }, { id: 'n', name: 'Points', type: 'number' },
];
const view = (extra: Partial<View> = {}): View => ({ id: 'v', name: 'All', layout: 'table', visible: [], filter: { op: 'and', items: [] }, sorts: [], calc: {}, colors: [], ...extra });
const ctx = { now: 0, today: '2026-12-26', related: () => undefined, userName: (id: string) => id };

test('switching layout picks the property the layout needs', () => {
  assert.deepEqual(layoutDefaults('board', view(), props), { group: 's' });
  assert.deepEqual(layoutDefaults('timeline', view(), props), { dateProp: 'd' });
  assert.deepEqual(layoutDefaults('chart', view(), props), { chart: { kind: 'bar', fn: 'count', x: 's' } });
  assert.deepEqual(layoutDefaults('list', view(), props), {});
});

test('a choice that still works is kept, one that does not is replaced', () => {
  assert.deepEqual(layoutDefaults('board', view({ group: 's' }), props), {});
  assert.deepEqual(layoutDefaults('board', view({ group: 'n' }), props), { group: 's' });
  assert.deepEqual(layoutDefaults('chart', view({ chart: { kind: 'donut', fn: 'sum', y: 'n', x: 'gone' } }), props), { chart: { kind: 'donut', fn: 'sum', y: 'n', x: 's' } });
  assert.deepEqual(layoutDefaults('board', view(), props.slice(0, 1)), { group: undefined });
});

test('a filter that has no value yet leaves the rows alone', () => {
  assert.equal(matchRule({ prop: 's', op: 'is' }, props[1], 'x', ctx), true);
  assert.equal(matchRule({ prop: 'n', op: 'gt' }, props[3], 3, ctx), true);
  assert.equal(matchRule({ prop: 'd', op: 'before' }, props[2], { start: '2026-01-01' }, ctx), true);
  // "Is empty" and the like need no value, and "Is: Empty" is a value.
  assert.equal(matchRule({ prop: 's', op: 'empty' }, props[1], 'x', ctx), false);
  assert.equal(matchRule({ prop: 's', op: 'is', value: null }, props[1], 'x', ctx), false);
  assert.equal(matchRule({ prop: 'd', op: 'thisWeek' }, props[2], { start: '2020-01-01' }, ctx), false);
});

test('a multi-select filter saved as a list matches its option', () => {
  const tags: Property = { id: 'm', name: 'Tags', type: 'multi', options: [] };
  assert.equal(matchRule({ prop: 'm', op: 'contains', value: ['a'] }, tags, ['a', 'b'], ctx), true);
  assert.equal(matchRule({ prop: 'm', op: 'contains', value: ['c'] }, tags, ['a', 'b'], ctx), false);
  assert.equal(matchRule({ prop: 'm', op: 'notContains', value: 'a' }, tags, ['a'], ctx), false);
});
