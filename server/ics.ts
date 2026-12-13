// The calendar subscription link: what someone's Relay calendar shows, as an iCalendar (.ics) file that Google
// Calendar, Outlook and Apple Calendar can subscribe to. Read-only. Pure; tests in server/ics.test.ts.
// Dates without a time are all-day events. Times are "floating" (no time zone), as Relay stores them: 09:00 is
// 09:00 wherever the calendar is.
import type { CalendarItem } from '../src/types.ts';

// RFC 5545 text: backslash, semicolon, comma and newlines are escaped.
export const escText = (s: string): string => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

// Lines longer than 75 octets are folded: a line break and a space, never inside a UTF-8 character.
export function fold(line: string): string {
  const out: string[] = [];
  let cur = '';
  let bytes = 0;
  for (const ch of line) {
    const n = Buffer.byteLength(ch);
    if (bytes + n > (out.length ? 74 : 75)) {
      out.push(cur);
      cur = '';
      bytes = 0;
    }
    cur += ch;
    bytes += n;
  }
  out.push(cur);
  return out.join('\r\n ');
}

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/;

const nextDay = (d: string): string => new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10).replace(/-/g, '');

// DTSTART/DTEND for one item, or null when its date can't be read.
function when(item: CalendarItem): string[] | null {
  const s = item.start;
  const d = DAY.exec(s);
  if (d) {
    const endDay = item.end && DAY.test(item.end) && item.end >= s ? item.end : s;
    return [`DTSTART;VALUE=DATE:${d[1]}${d[2]}${d[3]}`, `DTEND;VALUE=DATE:${nextDay(endDay)}`];
  }
  const t = TIME.exec(s);
  if (!t) return null;
  const start = `${t[1]}${t[2]}${t[3]}T${t[4]}${t[5]}00`;
  const e = item.end ? TIME.exec(item.end) : null;
  // A timed item with no end lasts an hour.
  const end = e ? `${e[1]}${e[2]}${e[3]}T${e[4]}${e[5]}00` : (() => {
    const ms = Date.parse(`${t[1]}-${t[2]}-${t[3]}T${t[4]}:${t[5]}:00Z`) + 3_600_000;
    return new Date(ms).toISOString().slice(0, 19).replace(/[-:]/g, '');
  })();
  return [`DTSTART:${start}`, `DTEND:${end}`];
}

const stamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

export function toICS(items: CalendarItem[], o: { name: string; now: number }): string {
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Relay//Calendar//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    `X-WR-CALNAME:${escText(o.name)}`, 'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H',
  ];
  for (const item of items) {
    const w = when(item);
    if (!w) continue;
    lines.push(
      'BEGIN:VEVENT',
      `UID:${escText(`${item.dbId}.${item.rowId}.${item.propId}`)}@relay`,
      `DTSTAMP:${stamp(o.now)}`,
      ...w,
      `SUMMARY:${escText(item.title || 'Untitled')}`,
      `DESCRIPTION:${escText(`${item.prop} · ${item.dbTitle}`)}`,
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}
