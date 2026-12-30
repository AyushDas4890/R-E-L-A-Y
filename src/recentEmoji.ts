// The emoji someone picked lately, newest first, in this browser.
const KEY = 'relay.recentEmoji';
const MAX = 16;
export function recentEmoji(): string[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string' && x.length <= 40).slice(0, MAX) : [];
  } catch {
    return [];
  }
}
export function usedEmoji(value: string): void {
  try { localStorage.setItem(KEY, JSON.stringify([value, ...recentEmoji().filter((x) => x !== value)].slice(0, MAX))); } catch { /* storage blocked: nothing is remembered */ }
}
