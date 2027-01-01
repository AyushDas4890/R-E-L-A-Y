// Quiet hours: a daily stretch (and, if wanted, whole weekends) in which Relay doesn't interrupt. The server uses
// it for push and email, the browser for its own alerts, so both agree. Times are on the person's own clock.
export interface QuietHours { from: string; to: string; weekends: boolean; tz: string }

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));

/** What a browser sent, checked, or null when it isn't usable. */
export function cleanQuiet(raw: unknown): QuietHours | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Partial<QuietHours>;
  if (typeof r.from !== 'string' || typeof r.to !== 'string' || typeof r.tz !== 'string' || !TIME.test(r.from) || !TIME.test(r.to) || r.from === r.to) return null;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: r.tz });
  } catch {
    return null;
  }
  return { from: r.from, to: r.to, weekends: r.weekends === true, tz: r.tz };
}

// Making a formatter is slow, and every message asks.
const clocks = new Map<string, Intl.DateTimeFormat>();
function clockIn(tz: string, now: number): { day: string; at: number } {
  let f = clocks.get(tz);
  if (!f) clocks.set(tz, (f = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })));
  const part = Object.fromEntries(f.formatToParts(now).map((p) => [p.type, p.value]));
  return { day: part.weekday, at: Number(part.hour) * 60 + Number(part.minute) };
}

export function isQuiet(q: QuietHours | undefined, now: number): boolean {
  if (!q) return false;
  const { day, at } = clockIn(q.tz, now);
  if (q.weekends && (day === 'Sat' || day === 'Sun')) return true;
  const from = minutes(q.from), to = minutes(q.to);
  // 22:00 to 08:00 runs over midnight.
  return from < to ? at >= from && at < to : at >= from || at < to;
}
