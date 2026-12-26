import assert from 'node:assert/strict';
import { test } from 'node:test';
import { agoLabel, dayName } from './when.ts';

const now = new Date(2026, 11, 26, 14, 0).getTime();
const back = (min: number) => agoLabel(now - min * 60_000, now);

test('times step from minutes to hours to days', () => {
  assert.equal(back(0), 'just now');
  assert.equal(back(1), '1 min ago');
  assert.equal(back(59), '59 min ago');
  assert.equal(back(60), '1 hr ago');
  assert.equal(back(13 * 60), '13 hr ago');
  assert.equal(back(20 * 60), 'Yesterday');
  assert.match(back(3 * 1440), /23/);
});

test('a clock that runs ahead still reads as now, and another year shows its year', () => {
  assert.equal(back(-5), 'just now');
  assert.match(agoLabel(new Date(2025, 5, 1).getTime(), now), /2025/);
});

test('days near today have names', () => {
  assert.equal(dayName('2026-12-26', '2026-12-26'), 'Today');
  assert.equal(dayName('2027-01-01', '2026-12-31'), 'Tomorrow');
  assert.equal(dayName('2026-12-25', '2026-12-26'), 'Yesterday');
  assert.match(dayName('2026-12-29', '2026-12-26'), /29/);
});
