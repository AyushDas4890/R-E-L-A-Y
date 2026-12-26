import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSpan, endAt, lanes, localeFirstDay, moveToDay, moveToTime, nudge, sourceColor, sourceHues, spanOf, stepAnchor, stretch, viewDays } from './calendarMath.ts';

test('moveToDay keeps time of day and length, across month ends', () => {
  assert.deepEqual(moveToDay({ start: '2026-11-20' }, '2026-12-02'), { start: '2026-12-02' });
  assert.deepEqual(moveToDay({ start: '2026-11-28', end: '2026-12-01' }, '2026-12-05'), { start: '2026-12-05', end: '2026-12-08' });
  assert.deepEqual(moveToDay({ start: '2026-11-20T09:30', end: '2026-11-20T10:30' }, '2026-11-18'), { start: '2026-11-18T09:30', end: '2026-11-18T10:30' });
});

test('moveToTime keeps the length, one hour by default, and rolls past midnight', () => {
  assert.deepEqual(moveToTime({ start: '2026-11-20' }, '2026-11-21', 540), { start: '2026-11-21T09:00', end: '2026-11-21T10:00' });
  assert.deepEqual(moveToTime({ start: '2026-11-20T09:00', end: '2026-11-20T09:45' }, '2026-11-20', 600), { start: '2026-11-20T10:00', end: '2026-11-20T10:45' });
  assert.deepEqual(moveToTime({ start: '2026-11-20T09:00', end: '2026-11-20T10:00' }, '2026-11-20', 23 * 60 + 30), { start: '2026-11-20T23:30', end: '2026-11-21T00:30' });
});

test('buildSpan: all-day, timed, ranges, and bad input', () => {
  const f = { date: '2026-11-20', time: '', endDate: '', endTime: '' };
  assert.deepEqual(buildSpan(f), { start: '2026-11-20' });
  assert.deepEqual(buildSpan({ ...f, endDate: '2026-11-22' }), { start: '2026-11-20', end: '2026-11-22' });
  assert.deepEqual(buildSpan({ ...f, endDate: '2026-11-19' }), { start: '2026-11-20' });
  assert.deepEqual(buildSpan({ ...f, time: '09:00', endTime: '10:30' }), { start: '2026-11-20T09:00', end: '2026-11-20T10:30' });
  assert.equal(buildSpan({ ...f, time: '09:00', endTime: '08:00' }), 'The end is before the start.');
  assert.equal(buildSpan({ ...f, date: '' }), 'Pick a date.');
});

test('spanOf is the inverse of buildSpan', () => {
  for (const v of [{ start: '2026-11-20' }, { start: '2026-11-20', end: '2026-11-22' }, { start: '2026-11-20T09:00', end: '2026-11-21T10:30' }]) assert.deepEqual(buildSpan(spanOf(v)), v);
});

test('lanes put overlapping events side by side and reuse columns once free', () => {
  assert.deepEqual(lanes([{ start: 60, end: 120 }, { start: 90, end: 150 }, { start: 200, end: 260 }]), [{ lane: 0, of: 2 }, { lane: 1, of: 2 }, { lane: 0, of: 1 }]);
  assert.deepEqual(lanes([{ start: 0, end: 100 }, { start: 10, end: 20 }, { start: 30, end: 40 }]), [{ lane: 0, of: 2 }, { lane: 1, of: 2 }, { lane: 1, of: 2 }]);
  assert.deepEqual(lanes([]), []);
});

test('viewDays and stepAnchor', () => {
  assert.equal(viewDays('day', '2026-11-04').length, 1);
  assert.deepEqual(viewDays('week', '2026-11-04').slice(0, 2), ['2026-11-01', '2026-11-02']);
  assert.equal(viewDays('month', '2026-11-04').length, 35);
  assert.equal(viewDays('month', '2026-08-04').length, 42);
  assert.equal(stepAnchor('month', '2026-01-31', 1), '2026-02-01');
  assert.equal(stepAnchor('month', '2026-01-15', -1), '2025-12-01');
  assert.equal(stepAnchor('week', '2026-11-04', 1), '2026-11-11');
  assert.equal(stepAnchor('day', '2026-12-31', 1), '2027-01-01');
});

test('weeks start on the locale’s first day', () => {
  // 2026-12-06 is a Sunday.
  assert.equal(viewDays('week', '2026-12-09')[0], '2026-12-06');
  assert.equal(viewDays('week', '2026-12-09', 1)[0], '2026-12-07');
  assert.equal(viewDays('week', '2026-12-06', 1)[0], '2026-11-30', 'a Sunday belongs to the week that began Monday');
  const month = viewDays('month', '2026-12-15', 1);
  assert.equal(month[0], '2026-11-30');
  assert.equal(new Date(`${month[0]}T00:00:00Z`).getUTCDay(), 1);
  assert.equal(localeFirstDay('not a locale!!'), 0);
  assert.ok([0, 1, 6].includes(localeFirstDay('en-GB')));
});

test('a source keeps its colour', () => {
  assert.equal(sourceColor('db-1'), sourceColor('db-1'));
  assert.ok(['blue', 'green', 'purple', 'pink', 'yellow', 'red'].includes(sourceColor('anything')));
});

test('sources on one calendar get different colours, and Relay’s own never clash with a database', () => {
  const dbs = ['a', 'g', 'm', 's', 'y', 'b'];
  assert.equal(sourceColor('a'), sourceColor('g'), 'these two want the same colour');
  const hues = sourceHues([...dbs, 'relay:reminders', 'relay:scheduled', 'relay:due']);
  assert.equal(new Set(hues.values()).size, 9);
  assert.equal(hues.get('a'), sourceColor('a'), 'the first keeps its usual one');
  assert.equal(hues.get('relay:due'), 'teal');
  assert.equal(sourceHues([...dbs, 'c']).get('c'), sourceColor('c'), 'a seventh database shares its usual one');
});

test('nudge moves by days and, when timed, by minutes, keeping length and shape', () => {
  assert.deepEqual(nudge({ start: '2026-12-31' }, 1), { start: '2027-01-01' });
  assert.deepEqual(nudge({ start: '2026-12-01', end: '2026-12-03' }, -7), { start: '2026-11-24', end: '2026-11-26' });
  assert.deepEqual(nudge({ start: '2026-12-06T23:50', end: '2026-12-07T00:20' }, 0, 15), { start: '2026-12-07T00:05', end: '2026-12-07T00:35' });
  assert.deepEqual(nudge({ start: '2026-12-06T00:10' }, 0, -15), { start: '2026-12-05T23:55' });
  assert.deepEqual(nudge({ start: '2026-12-06T09:00' }, 1), { start: '2026-12-07T09:00' });
  assert.deepEqual(nudge({ start: '2026-12-06' }, 0, 15), { start: '2026-12-06' }, 'all-day values move by whole days only');
});

test('a timed event’s end can be dragged or stretched, never to under 15 minutes', () => {
  const v = { start: '2026-12-08T09:00', end: '2026-12-08T10:00' };
  assert.deepEqual(endAt(v, '2026-12-08', 11 * 60 + 30), { start: '2026-12-08T09:00', end: '2026-12-08T11:30' });
  assert.deepEqual(endAt(v, '2026-12-08', 8 * 60), { start: '2026-12-08T09:00', end: '2026-12-08T09:15' }, 'not before it starts');
  assert.deepEqual(endAt(v, '2026-12-08', 1440), { start: '2026-12-08T09:00', end: '2026-12-09T00:00' }, 'up to midnight');
  assert.deepEqual(endAt({ start: '2026-12-07T22:00', end: '2026-12-08T01:00' }, '2026-12-08', 120), { start: '2026-12-07T22:00', end: '2026-12-08T02:00' }, 'on the day it ends');
  assert.deepEqual(endAt({ start: '2026-12-08' }, '2026-12-08', 600), { start: '2026-12-08' }, 'all-day values stay');
  assert.deepEqual(stretch(v, 15), { start: '2026-12-08T09:00', end: '2026-12-08T10:15' });
  assert.deepEqual(stretch({ start: '2026-12-08T09:00' }, -15), { start: '2026-12-08T09:00', end: '2026-12-08T09:45' }, 'no end counts as an hour');
  assert.deepEqual(stretch({ start: '2026-12-08T09:00', end: '2026-12-08T09:15' }, -15), { start: '2026-12-08T09:00', end: '2026-12-08T09:15' });
  assert.deepEqual(stretch({ start: '2026-12-08T23:30', end: '2026-12-08T23:45' }, 30), { start: '2026-12-08T23:30', end: '2026-12-09T00:15' });
});
