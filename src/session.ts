// Who a sign-in token belongs to, and which workspace a link asked for. No React.

// Supabase renews the token about once an hour. The person stays the same, so the connection (and a huddle on
// it) can stay too. A token that can't be read counts as a person of its own.
export function subjectOf(token: string): string {
  const { sub } = claimsOf(token);
  return typeof sub === 'string' && sub ? sub : token;
}

// When a token stops counting, in milliseconds. Undefined when it never does (local dev sign-in). This reads
// the token without checking it, so the server only asks about tokens it has already checked.
export function endOf(token: string): number | undefined {
  const { exp } = claimsOf(token);
  return typeof exp === 'number' && Number.isFinite(exp) ? exp * 1000 : undefined;
}

function claimsOf(token: string): { sub?: unknown; exp?: unknown } {
  const parts = token.split('.');
  if (parts.length !== 3 || !parts[1]) return {};
  try {
    return (JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/'))) ?? {}) as { sub?: unknown; exp?: unknown };
  } catch {
    return {};
  }
}

const LINK_KEY = 'relay.openWorkspace';
const MESSAGE_KEY = 'relay.openMessage';

interface Place { href: string; storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>; replace: (url: string) => void }

// ?ws=<id> links open that workspace once. The id is kept for this tab so it survives the trip to a sign-in
// page, and leaves the address bar so a later reload goes to the usual place.
export function keepWorkspaceLink(at: Place): void {
  const url = new URL(at.href);
  const id = url.searchParams.get('ws');
  if (!id) return;
  const message = url.searchParams.get('m');
  url.searchParams.delete('ws');
  url.searchParams.delete('m');
  try {
    at.storage.setItem(LINK_KEY, id);
    // A link without a message must not open the one from an earlier link.
    if (message) at.storage.setItem(MESSAGE_KEY, message);
    else at.storage.removeItem(MESSAGE_KEY);
  } catch { return; }
  at.replace(url.pathname + url.search + url.hash);
}

export function readWorkspaceLink(storage: Place['storage']): string | undefined {
  try { return storage.getItem(LINK_KEY) || undefined; } catch { return undefined; }
}

/** The message a link asked for, once: it is forgotten as soon as it is read. */
export function takeMessageLink(storage: Place['storage']): string | null {
  try {
    const id = storage.getItem(MESSAGE_KEY);
    storage.removeItem(MESSAGE_KEY);
    return id;
  } catch { return null; }
}

export function dropWorkspaceLink(storage: Place['storage']): void {
  try { storage.removeItem(LINK_KEY); } catch { /* storage blocked: there was nothing to keep */ }
}
