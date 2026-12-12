import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describeRepeat, dueDay, nextRun } from './recurrence.ts';

const base = { weekdays: [] as number[], monthDay: 1, time: '09:00', tzOffset: 0 };
const at = (iso: string) => Date.parse(iso);
const iso = (ms: number) => new Date(ms).toISOString();

test('daily: later today if the time has not passed, else tomorrow', () => {
  const r = { ...base, every: 'day' as const };
  assert.equal(iso(nextRun(r, at('2026-12-14T08:00:00Z'))), '2026-12-14T09:00:00.000Z');
  assert.equal(iso(nextRun(r, at('2026-12-14T09:00:00Z'))), '2026-12-15T09:00:00.000Z');
});

test('weekly: the next ticked weekday, across the weekend', () => {
  const r = { ...base, every: 'week' as const, weekdays: [1, 3] }; // Mon, Wed
  // 2026-12-18 is a Friday
  assert.equal(iso(nextRun(r, at('2026-12-18T10:00:00Z'))), '2026-12-21T09:00:00.000Z');
  assert.equal(iso(nextRun(r, at('2026-12-21T09:30:00Z'))), '2026-12-23T09:00:00.000Z');
  assert.equal(nextRun({ ...r, weekdays: [] }, at('2026-12-18T10:00:00Z')), 0);
});

test('monthly: the day of the month, with 31 meaning the last day', () => {
  const r = { ...base, every: 'month' as const, monthDay: 31 };
  assert.equal(iso(nextRun(r, at('2027-02-02T00:00:00Z'))), '2027-02-28T09:00:00.000Z');
  assert.equal(iso(nextRun(r, at('2027-02-28T10:00:00Z'))), '2027-03-31T09:00:00.000Z');
  assert.equal(iso(nextRun({ ...r, monthDay: 15 }, at('2026-12-20T00:00:00Z'))), '2027-01-15T09:00:00.000Z');
});

test('times are local to whoever set it up', () => {
  // India is 5h30 ahead of UTC: getTimezoneOffset() is -330. 09:00 there is 03:30 UTC.
  const r = { ...base, every: 'day' as const, tzOffset: -330 };
  assert.equal(iso(nextRun(r, at('2026-12-14T00:00:00Z'))), '2026-12-14T03:30:00.000Z');
  // New York, 5h behind: 09:00 there is 14:00 UTC, and late evening UTC is still the same local day.
  const ny = { ...base, every: 'day' as const, tzOffset: 300 };
  assert.equal(iso(nextRun(ny, at('2026-12-14T15:00:00Z'))), '2026-12-15T14:00:00.000Z');
  assert.equal(dueDay(ny, at('2026-12-15T02:00:00Z')), '2026-12-14');
  assert.equal(dueDay(ny, at('2026-12-15T14:00:00Z'), 2), '2026-12-17');
});

test('a rule reads as a sentence', () => {
  assert.equal(describeRepeat({ ...base, every: 'week', weekdays: [5, 1, 2, 3, 4] }), 'Every weekday at 09:00');
  assert.equal(describeRepeat({ ...base, every: 'week', weekdays: [4, 1] }), 'Every Mon, Thu at 09:00');
  assert.equal(describeRepeat({ ...base, every: 'month', monthDay: 2 }), 'Monthly on the 2nd at 09:00');
  assert.equal(describeRepeat({ ...base, every: 'month', monthDay: 31 }), 'Monthly on the last day at 09:00');
  assert.equal(describeRepeat({ ...base, every: 'day' }), 'Every day at 09:00');
});
