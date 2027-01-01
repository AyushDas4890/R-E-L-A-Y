// When a status clears itself: the choices offered, as moments from now on the person's own clock.
export const CLEAR_AFTER = [
  { id: '30m', label: '30 minutes' }, { id: '1h', label: '1 hour' }, { id: '4h', label: '4 hours' }, { id: 'today', label: 'Today' }, { id: 'week', label: 'This week' },
] as const;
export type ClearAfter = (typeof CLEAR_AFTER)[number]['id'];

export function clearAt(after: ClearAfter, now = new Date()): number {
  if (after === '30m') return now.getTime() + 30 * 60_000;
  if (after === '1h') return now.getTime() + 3_600_000;
  if (after === '4h') return now.getTime() + 4 * 3_600_000;
  const end = new Date(now);
  end.setHours(24, 0, 0, 0);
  // The week ends when Sunday does.
  if (after === 'week') end.setDate(end.getDate() + ((7 - now.getDay()) % 7));
  return end.getTime();
}
