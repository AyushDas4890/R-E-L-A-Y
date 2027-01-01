import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanQuiet, isQuiet } from './quiet.ts';

const at = (iso: string) => Date.parse(iso);

test('quiet hours run over midnight, on the person’s own clock', () => {
  const q = { from: '22:00', to: '08:00', weekends: false, tz: 'Asia/Kolkata' };
  assert.equal(isQuiet(q, at('2027-01-04T17:00:00Z')), true, '22:30 there');
  assert.equal(isQuiet(q, at('2027-01-05T02:00:00Z')), true, '07:30 there');
  assert.equal(isQuiet(q, at('2027-01-05T02:30:00Z')), false, '08:00 there');
  assert.equal(isQuiet(q, at('2027-01-05T08:00:00Z')), false);
  assert.equal(isQuiet(undefined, at('2027-01-05T02:00:00Z')), false);
});

test('a stretch within one day, and whole weekends', () => {
  const q = { from: '12:00', to: '13:00', weekends: true, tz: 'UTC' };
  assert.equal(isQuiet(q, at('2027-01-04T12:30:00Z')), true);
  assert.equal(isQuiet(q, at('2027-01-04T13:00:00Z')), false);
  assert.equal(isQuiet(q, at('2027-01-02T18:00:00Z')), true, 'Saturday evening');
});

test('only usable quiet hours are kept', () => {
  const ok = { from: '22:00', to: '08:00', weekends: true, tz: 'Europe/Paris' };
  assert.deepEqual(cleanQuiet({ ...ok, extra: 1 }), ok);
  for (const bad of [null, 'x', { ...ok, from: '24:00' }, { ...ok, to: '22:00' }, { ...ok, tz: 'Mars/Base' }, { ...ok, tz: 3 }]) assert.equal(cleanQuiet(bad), null);
});
