// @handles: one per person, unique across the deployment. Pure, so it can be tested on its own.

export const RESERVED_HANDLES = new Set(['relaybot', 'deleted-user', 'admin', 'relay', 'support', 'here', 'channel', 'everyone', 'owner', 'system']);
const VALID = /^[a-z0-9][a-z0-9_.]{2,29}$/;

// What someone typed as a handle, ready to check: lowercase, without a leading @.
export const normalizeHandle = (raw: unknown): string => (typeof raw === 'string' ? raw.trim().replace(/^@/, '').toLowerCase() : '');

export function handleProblem(handle: string, taken: (h: string) => boolean): string | null {
  if (!VALID.test(handle) || handle.includes('..') || handle.endsWith('.')) return 'Use 3 to 30 letters, numbers, dots or underscores, starting with a letter or number.';
  if (RESERVED_HANDLES.has(handle)) return 'That handle is reserved.';
  if (taken(handle)) return 'That handle is taken.';
  return null;
}

// A free handle made from a name or an email's local part: "Ada Lovelace" becomes ada.lovelace, then
// ada.lovelace2 and so on when that is taken.
export function suggestHandle(name: string, email: string | null | undefined, taken: (h: string) => boolean): string {
  const fromName = name.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.+|\.+$/g, '');
  const fromEmail = (email ?? '').split('@')[0].toLowerCase().replace(/[^a-z0-9_.]+/g, '').replace(/\.{2,}/g, '.').replace(/^[._]+|\.+$/g, '');
  let base = (fromName.length >= 3 ? fromName : fromEmail.length >= 3 ? fromEmail : `${fromName || fromEmail || 'member'}.user`).slice(0, 26).replace(/\.+$/, '');
  if (!/^[a-z0-9]/.test(base)) base = `u${base}`;
  for (let n = 1; n < 10_000; n++) {
    const h = n === 1 ? base : `${base}${n}`;
    if (!handleProblem(h, taken)) return h;
  }
  return `${base.slice(0, 20)}${Math.random().toString(36).slice(2, 8)}`;
}
