// The keys Relay answers to, for the Shortcuts page: each shortcut is a list of keys, and a key may have alternatives.
export interface Shortcut { what: string; keys: string[][] }
export const SHORTCUTS: { group: string; list: Shortcut[] }[] = [
  { group: 'Get around', list: [
    { what: 'Search or run a command', keys: [['mod'], ['k']] },
    { what: 'Previous or next channel', keys: [['alt'], ['arrowup', 'arrowdown']] },
    { what: 'Previous or next unread channel', keys: [['alt'], ['shift'], ['arrowup', 'arrowdown']] },
    { what: 'Go to Messages', keys: [['mod'], ['shift'], ['k']] },
    { what: 'Go to Inbox', keys: [['mod'], ['shift'], ['a']] },
    { what: 'Show or hide the sidebar', keys: [['mod'], ['\\']] },
  ] },
  { group: 'Write', list: [
    { what: 'Send a message', keys: [['enter']] },
    { what: 'New line', keys: [['shift'], ['enter']] },
    { what: 'Edit your last message, from an empty box', keys: [['arrowup']] },
  ] },
  { group: 'On a whiteboard', list: [
    { what: 'Find on the board', keys: [['mod'], ['f']] },
    { what: 'Undo', keys: [['mod'], ['z']] },
    { what: 'Duplicate', keys: [['mod'], ['d']] },
    { what: 'Group', keys: [['mod'], ['g']] },
    { what: 'Zoom to fit', keys: [['shift'], ['1']] },
  ] },
  { group: 'Anywhere', list: [
    { what: 'Close settings, a dialog or the side panel', keys: [['escape']] },
    { what: 'Show the shortcuts for where you are', keys: [['?']] },
  ] },
];

// The name of a pressed key, the same whatever Shift does to it.
export function keyOf(e: { key: string; code: string }, mac: boolean): string {
  if (e.key === (mac ? 'Meta' : 'Control')) return 'mod';
  if (e.key === '?') return '?';
  if (/^Digit\d$/.test(e.code)) return e.code.slice(5);
  if (/^Key[A-Z]$/.test(e.code)) return e.code.slice(3).toLowerCase();
  return e.key.toLowerCase();
}

// Whether exactly these keys are down. "?" needs Shift on many keyboards, so that one may come along.
export function isPressed(s: Shortcut, down: ReadonlySet<string>): boolean {
  const spare = s.keys.some((k) => k[0] === '?') ? new Set(['shift', '/']) : new Set<string>();
  const used = s.keys.map((slot) => slot.find((k) => down.has(k)));
  return used.every(Boolean) && [...down].every((k) => used.includes(k) || spare.has(k));
}

export function keyLabel(key: string, mac: boolean): string {
  const names: Record<string, string> = { mod: mac ? '⌘' : 'Ctrl', alt: mac ? '⌥' : 'Alt', shift: mac ? '⇧' : 'Shift', enter: 'Enter', escape: 'Esc', arrowup: '↑', arrowdown: '↓' };
  return names[key] ?? key.toUpperCase();
}
