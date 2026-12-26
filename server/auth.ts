// Who a signed-in person is, as the rest of the server sees them, and the pure helpers that turn a Better Auth
// session into that. Better Auth itself is set up in server/betterAuth.ts.
export interface Identity {
  userId: string;
  name: string;
  email: string | null;
  avatarUrl?: string;
  // Whether someone proved they own the email. The WebSocket refuses identities without it (server/betterAuth.ts).
  emailVerified: boolean;
  // What the account was called at the last sign-in, so a workspace name that was never changed can follow it.
  formerName?: string;
}

// The slice of a Better Auth user record this file reads.
export interface AuthUser {
  id: string;
  name?: string | null;
  email?: string | null;
  emailVerified?: boolean | null;
  image?: string | null;
}

// People can set their own picture through a provider, so it is only ever an https image link.
export const safeAvatar = (url: string | null | undefined): string | undefined =>
  typeof url === 'string' && url.length <= 1000 && /^https:\/\/[^\s"'<>\\]+$/i.test(url) ? url : undefined;

export function identityFromUser(u: AuthUser): Identity {
  const email = typeof u.email === 'string' && u.email ? u.email : null;
  const name = (typeof u.name === 'string' ? u.name.trim() : '') || (email ? email.split('@')[0] : '') || 'Member';
  return { userId: u.id, name: name.slice(0, 40), email, avatarUrl: safeAvatar(u.image), emailVerified: u.emailVerified === true };
}

// ---- Moving people over from the old sign-in (Supabase Auth and the dev accounts).
// Workspace documents keep each member's email, copied from a verified sign-in when they joined. A new Better Auth
// account with that email is given the member's old id, so every message, role and membership stays theirs and no
// document has to be rewritten (docs/specs/2026-12-better-auth.md, section 5).

export interface LegacyMember { id: string; email?: string; inactive?: boolean }
export interface LegacyWorkspace { users: Record<string, LegacyMember>; messages: { userId: string }[] }
export interface LegacyMap { byEmail: Map<string, string>; conflicts: number; withoutEmail: number }

export const emailKey = (email: string): string => email.trim().toLowerCase();

export function legacyIds(workspaces: LegacyWorkspace[], reserved: Set<string> = new Set()): LegacyMap {
  // Per email, every old id that used it, with how many workspaces and messages each one has.
  const seen = new Map<string, Map<string, { spaces: number; messages: number }>>();
  const noEmail = new Set<string>();
  const withEmail = new Set<string>();
  for (const ws of workspaces) {
    const posts = new Map<string, number>();
    for (const m of ws.messages) posts.set(m.userId, (posts.get(m.userId) ?? 0) + 1);
    for (const [id, u] of Object.entries(ws.users)) {
      if (reserved.has(id)) continue;
      if (typeof u.email !== 'string' || !u.email.includes('@')) {
        noEmail.add(id);
        continue;
      }
      withEmail.add(id);
      const ids = seen.get(emailKey(u.email)) ?? new Map<string, { spaces: number; messages: number }>();
      seen.set(emailKey(u.email), ids);
      const t = ids.get(id) ?? { spaces: 0, messages: 0 };
      t.spaces += 1;
      t.messages += posts.get(id) ?? 0;
      ids.set(id, t);
    }
  }
  const byEmail = new Map<string, string>();
  let conflicts = 0;
  for (const [email, ids] of seen) {
    // One address used by two old accounts: the one in more workspaces wins, then the one with more messages.
    const best = [...ids].sort(([a, x], [b, y]) => y.spaces - x.spaces || y.messages - x.messages || a.localeCompare(b))[0][0];
    if (ids.size > 1) conflicts += 1;
    byEmail.set(email, best);
  }
  for (const id of withEmail) noEmail.delete(id);
  return { byEmail, conflicts, withoutEmail: noEmail.size };
}
