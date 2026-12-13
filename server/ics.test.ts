import { test } from 'node:test';
import assert from 'node:assert/strict';
import { escText, fold, toICS } from './ics.ts';
import type { CalendarItem } from '../src/types.ts';

const item = (start: string, end?: string, title = 'Launch'): CalendarItem =>
  ({ rowId: 'r1', dbId: 'db1', dbTitle: 'Tasks', title, start, ...(end ? { end } : {}), prop: 'Due', propId: 'p1', canEdit: true });

test('text is escaped the iCalendar way', () => {
  assert.equal(escText('a,b;c\\d\nnext'), 'a\\,b\\;c\\\\d\\nnext');
});

test('long lines fold at 75 octets without splitting a character', () => {
  const long = `SUMMARY:${'é'.repeat(60)}`;
  const folded = fold(long);
  for (const part of folded.split('\r\n')) assert.ok(Buffer.byteLength(part) <= 75, part);
  assert.equal(folded.replace(/\r\n /g, ''), long);
});

test('all-day items end the next day; timed items keep their times; bad dates are skipped', () => {
  const ics = toICS([item('2026-12-14'), item('2026-12-14', '2026-12-16'), item('2026-12-14T09:30'), item('2026-12-14T09:30', '2026-12-14T11:00'), item('soon')], { name: 'Acme, Relay', now: Date.parse('2026-12-13T10:00:00Z') });
  assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\n') && ics.endsWith('END:VCALENDAR\r\n'));
  assert.equal(ics.match(/BEGIN:VEVENT/g)!.length, 4);
  assert.ok(ics.includes('DTSTART;VALUE=DATE:20261214\r\nDTEND;VALUE=DATE:20261215'));
  assert.ok(ics.includes('DTSTART;VALUE=DATE:20261214\r\nDTEND;VALUE=DATE:20261217'));
  assert.ok(ics.includes('DTSTART:20261214T093000\r\nDTEND:20261214T103000'), 'an hour when there is no end');
  assert.ok(ics.includes('DTSTART:20261214T093000\r\nDTEND:20261214T110000'));
  assert.ok(ics.includes('X-WR-CALNAME:Acme\\, Relay'));
  assert.ok(ics.includes('DTSTAMP:20261213T100000Z'));
  assert.ok(ics.includes('UID:db1.r1.p1@relay'));
});
