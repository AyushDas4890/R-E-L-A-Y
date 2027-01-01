import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clearAt } from './clearAfter.ts';

test('a status ends after a while, at midnight, or when Sunday does', () => {
  const wed = new Date(2027, 0, 6, 15, 0);
  assert.equal(clearAt('30m', wed) - wed.getTime(), 30 * 60_000);
  assert.equal(clearAt('4h', wed) - wed.getTime(), 4 * 3_600_000);
  assert.equal(clearAt('today', wed), new Date(2027, 0, 7).getTime());
  assert.equal(clearAt('week', wed), new Date(2027, 0, 11).getTime(), 'Monday, 00:00');
  const sun = new Date(2027, 0, 10, 15, 0);
  assert.equal(clearAt('week', sun), new Date(2027, 0, 11).getTime());
});
