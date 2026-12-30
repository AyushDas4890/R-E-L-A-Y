// Client sign-up, sign-in, password reset and provider sign-in, all through Better Auth on the Relay server at
// /api/auth (same origin: Vite's proxy in dev, a rewrite in production). The pure helpers at the top run under
// plain `node --test`; the client is made on first use.
import type { createAuthClient as CreateAuthClient } from 'better-auth/client';

export type AuthResult = { ok: true; needsVerification?: boolean } | { ok: false; message: string };
export type Provider = 'google' | 'github' | 'microsoft';

// Only under `npm run dev`, where the confirmation link is printed in the terminal. Off in every build while Relay has
// no verified sending domain: confirmation emails don't arrive, so email accounts can't be finished. Turning it back on
// there takes RELAY_EMAIL_SIGN_IN=1 on the server too, which refuses these in production.
export const EMAIL_SIGN_IN: boolean = import.meta.env?.DEV === true;

// Window event that tells useAuthToken the session changed (signed in or out), so it looks again.
export const SESSION_EVENT = 'relay:session';

const MESSAGES: Record<string, string> = {
  // People from before the sign-in change have no password here yet (docs/specs/2026-12-better-auth.md).
  INVALID_EMAIL_OR_PASSWORD: "Wrong email or password. Used Relay before December 2026? Create your account again with the same email: your workspaces come with it.",
  USER_ALREADY_EXISTS: 'An account with this email already exists. Sign in instead.',
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: 'An account with this email already exists. Sign in instead.',
  EMAIL_NOT_VERIFIED: 'Check your inbox and confirm your email first.',
  PASSWORD_TOO_SHORT: 'Use at least 8 characters.',
  PASSWORD_TOO_LONG: 'Use at most 128 characters.',
  INVALID_EMAIL: 'Enter a valid email address.',
  INVALID_TOKEN: 'This link has expired or was already used. Request a new one.',
  TOO_MANY_REQUESTS: 'Too many tries. Wait a minute, then try again.',
};

// Turns Better Auth's error code into something people can act on; unknown ones keep the server's words.
export function friendlyAuthError(err: { code?: string; message?: string; status?: number } | null | undefined): string {
  if (err?.code && MESSAGES[err.code]) return MESSAGES[err.code];
  if (err?.status === 429) return MESSAGES.TOO_MANY_REQUESTS;
  return err?.message || 'Sign-in failed. Try again.';
}

// Where Better Auth sends people back to, carrying the invite code across the round trip. Relative, so it stays
// on this site whatever the address.
export function callbackWithInvite(invite: string): string {
  return invite ? `/?invite=${encodeURIComponent(invite)}` : '/';
}

let client: ReturnType<typeof CreateAuthClient> | null = null;
async function authClient() {
  if (!client) {
    const { createAuthClient } = await import('better-auth/client');
    client = createAuthClient({ baseURL: `${window.location.origin}/api/auth` });
  }
  return client;
}

const changed = () => window.dispatchEvent(new CustomEvent(SESSION_EVENT));
const fail = (err: unknown): AuthResult => ({ ok: false, message: friendlyAuthError(err as { message?: string }) });

async function run(call: () => Promise<{ error: { code?: string; message?: string; status?: number } | null }>): Promise<AuthResult> {
  try {
    const { error } = await call();
    return error ? { ok: false, message: friendlyAuthError(error) } : { ok: true };
  } catch (err) {
    console.warn('sign-in request failed', err);
    return fail({ message: "Couldn't reach Relay. Check your connection and try again." });
  }
}

export async function signUpWithPassword(email: string, password: string, name: string, invite: string): Promise<AuthResult> {
  const c = await authClient();
  const r = await run(() => c.signUp.email({ email, password, name, callbackURL: callbackWithInvite(invite) }));
  // Signing up never opens a session: the link in the email does (requireEmailVerification on the server).
  return r.ok ? { ok: true, needsVerification: true } : r;
}

export async function signInWithPassword(email: string, password: string): Promise<AuthResult> {
  const c = await authClient();
  const r = await run(() => c.signIn.email({ email, password }));
  if (r.ok) changed();
  return r;
}

export async function requestPasswordReset(email: string): Promise<AuthResult> {
  const c = await authClient();
  return run(() => c.requestPasswordReset({ email, redirectTo: '/reset' }));
}

// The reset email's link comes back to /reset?token=…
export async function resetPassword(token: string, newPassword: string): Promise<AuthResult> {
  const c = await authClient();
  return run(() => c.resetPassword({ newPassword, token }));
}

// Sends the sign-up confirmation email again.
export async function resendConfirmation(email: string, invite = ''): Promise<AuthResult> {
  const c = await authClient();
  return run(() => c.sendVerificationEmail({ email, callbackURL: callbackWithInvite(invite) }));
}

// Leaves for the provider's page; on success the browser is already on its way.
export async function signInWithProvider(provider: Provider, invite: string): Promise<AuthResult> {
  const c = await authClient();
  return run(() => c.signIn.social({ provider, callbackURL: callbackWithInvite(invite), errorCallbackURL: '/' }));
}

// The session in this browser: its token (for the WebSocket) and email, or null when signed out.
export async function currentSession(): Promise<{ token: string; email: string } | null> {
  const c = await authClient();
  const { data, error } = await c.getSession();
  if (error) throw new Error(error.message || `session check failed (${error.status})`);
  return data ? { token: data.session.token, email: data.user.email } : null;
}

export async function signOutHere(): Promise<void> {
  const c = await authClient();
  const { error } = await c.signOut();
  if (error) console.warn('sign-out failed', error);
  changed();
}

// Which providers the server has keys for, and whether its confirmation and reset emails are going out.
export async function signInOptions(): Promise<{ providers: Provider[]; emailWorking: boolean }> {
  const r = await fetch('/api/sign-in-options');
  if (!r.ok) throw new Error(`sign-in options: ${r.status}`);
  const { providers, emailWorking } = (await r.json()) as { providers: Provider[]; emailWorking?: boolean };
  return { providers, emailWorking: emailWorking !== false };
}
