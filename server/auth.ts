// Verifies a Supabase access token and maps it to Relay identity fields.
// `AuthClient` is the slice of SupabaseClient we use, so tests can inject a fake.
export interface SupabaseUser {
  id: string;
  email: string | null;
  email_confirmed_at?: string | null;
  is_anonymous?: boolean;
  user_metadata: { full_name?: string; name?: string; user_name?: string; avatar_url?: string; picture?: string; email_verified?: boolean };
}

export interface AuthClient {
  auth: { getUser(token: string): Promise<{ data: { user: SupabaseUser | null }; error: { message: string } | null }> };
}

export interface Identity {
  userId: string;
  name: string;
  email: string | null;
  avatarUrl?: string;
  // Whether the provider vouches for the email address. Sign-up policy refuses unverified emails.
  emailVerified: boolean;
}

// People can set their own avatar address in Supabase, so it is only ever an https image link.
const safeAvatar = (url: string | undefined): string | undefined =>
  typeof url === 'string' && url.length <= 1000 && /^https:\/\/[^\s"'<>\\]+$/i.test(url) ? url : undefined;

export async function verifyToken(token: string, client: AuthClient): Promise<Identity | null> {
  if (!token) return null;
  const { data, error } = await client.auth.getUser(token);
  // An anonymous Supabase user has no email anyone vouched for, so it can't stand for a person here.
  if (error || !data.user || data.user.is_anonymous) return null;
  return identityFromUser(data.user);
}

// Maps a Supabase user record to Relay identity fields (display name, avatar, verification).
export function identityFromUser(u: SupabaseUser): Identity {
  const meta = u.user_metadata ?? {};
  const name =
    meta.full_name?.trim() ||
    meta.name?.trim() ||
    meta.user_name?.trim() ||
    (u.email ? u.email.split('@')[0] : '') ||
    'Member';
  return {
    userId: u.id,
    name: name.slice(0, 40),
    email: u.email,
    // GitHub sends avatar_url; Google sends picture (Supabase usually copies it to avatar_url too).
    avatarUrl: safeAvatar(meta.avatar_url ?? meta.picture),
    // Only email_confirmed_at counts: Supabase sets it server-side. user_metadata is writable by the
    // signed-in user (auth.updateUser), so an email_verified flag there could be spoofed.
    emailVerified: !!u.email_confirmed_at,
  };
}
