// Recurring rows: a row template that makes a new row by itself every day, week or month (RowTemplate.repeat).
// Times are the local time of the person who set it up: tzOffset is their Date.getTimezoneOffset() (minutes
// behind UTC), as for scheduled workflows, so "09:00" means their 9:00. Pure; tests in src/recurrence.test.ts.
import type { Repeat } from './types.ts';

const DAY = 86_400_000;
export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const parseTime = (t: string): [number, number] => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(t);
  const h = m ? Math.min(23, Number(m[1])) : 9;
  const min = m ? Math.min(59, Number(m[2])) : 0;
  return [h, min];
};

// The local calendar day (as a UTC-midnight timestamp) that an instant falls on, for that time zone.
const localDayOf = (at: number, tzOffset: number): number => {
  const local = at - tzOffset * 60_000;
  return local - (((local % DAY) + DAY) % DAY);
};

const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();

function matches(r: Repeat, day: Date): boolean {
  if (r.every === 'day') return true;
  if (r.every === 'week') return r.weekdays.includes(day.getUTCDay());
  const last = daysInMonth(day.getUTCFullYear(), day.getUTCMonth());
  return day.getUTCDate() === Math.min(Math.max(1, r.monthDay), last);
}

// The first run strictly after `after`, or 0 when the rule can never fire (a week with no days ticked).
export function nextRun(r: Pick<Repeat, 'every' | 'weekdays' | 'monthDay' | 'time' | 'tzOffset'>, after: number): number {
  if (r.every === 'week' && !r.weekdays.length) return 0;
  const [h, m] = parseTime(r.time);
  const start = localDayOf(after, r.tzOffset);
  for (let i = 0; i <= 62; i++) {
    const day = new Date(start + i * DAY);
    if (!matches(r as Repeat, day)) continue;
    const at = start + i * DAY + (h * 60 + m) * 60_000 + r.tzOffset * 60_000;
    if (at > after) return at;
  }
  return 0;
}

// `YYYY-MM-DD` of an instant in the repeat's time zone, plus some days: the due date a new row gets.
export function dueDay(r: Pick<Repeat, 'tzOffset'>, at: number, plusDays = 0): string {
  return new Date(localDayOf(at, r.tzOffset) + plusDays * DAY).toISOString().slice(0, 10);
}

const ordinal = (n: number) => (n === 31 ? 'last day' : `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`);

// "Every weekday at 09:00", "Every Mon, Thu at 14:30", "Monthly on the 1st at 09:00".
export function describeRepeat(r: Pick<Repeat, 'every' | 'weekdays' | 'monthDay' | 'time'>): string {
  const at = ` at ${r.time}`;
  if (r.every === 'day') return `Every day${at}`;
  if (r.every === 'month') return `Monthly on the ${ordinal(r.monthDay)}${at}`;
  const days = [...r.weekdays].sort((a, b) => a - b);
  if (days.join() === '1,2,3,4,5') return `Every weekday${at}`;
  if (days.length === 7) return `Every day${at}`;
  return `Every ${days.map((d) => WEEKDAYS[d]).join(', ')}${at}`;
}
