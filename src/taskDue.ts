// How a channel list shows a due date (yyyy-mm-dd, no time zone): the day by name when it is close.
const DAY = 86_400_000;

// Built from the parts, so a date never shifts to the day before in another time zone.
export const dayOf = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function dueLabel(due: string, today: string, locale?: string): { text: string; late: boolean } {
  const days = Math.round((Date.parse(due) - Date.parse(today)) / DAY);
  if (Number.isNaN(days)) return { text: '', late: false };
  const near = days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : days === -1 ? 'Yesterday' : '';
  const far = () => new Date(due).toLocaleDateString(locale, { timeZone: 'UTC', month: 'short', day: 'numeric', ...(due.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' }) });
  return { text: near || far(), late: days < 0 };
}
