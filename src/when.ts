// How long ago something happened, short enough for a column of times: "just now", "5 min ago", "3 hr ago",
// "Yesterday", then the date (with the year once it isn't this one). Pure; tests in src/when.test.ts.
export function agoLabel(ts: number, now = Date.now()): string {
  const min = Math.floor((now - ts) / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const then = new Date(ts), today = new Date(now);
  if (then.toDateString() === today.toDateString() || min < 12 * 60) return `${Math.floor(min / 60)} hr ago`;
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  if (then.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return then.toLocaleDateString([], { month: 'short', day: 'numeric', ...(then.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }) });
}

// A calendar day (yyyy-mm-dd) next to today: "Today", "Tomorrow", "Yesterday", otherwise "Sun, Dec 27".
export function dayName(day: string, today: string): string {
  const diff = Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  if (diff === -1) return 'Yesterday';
  return new Date(`${day}T00:00:00Z`).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
}
