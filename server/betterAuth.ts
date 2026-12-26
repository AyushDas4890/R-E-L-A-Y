// The one way in: Better Auth with email and password (verified, with reset) and Google, GitHub and Microsoft.
// It is mounted at /api/auth/* on the existing HTTP server; the WebSocket proves who someone is with the session
// token (bearer plugin). See docs/specs/2026-12-better-auth.md.
import { betterAuth } from 'better-auth';
import { bearer } from 'better-auth/plugins';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { toNodeHandler } from 'better-auth/node';
import { emailKey, identityFromUser, type AuthUser, type Identity } from './auth.ts';
import type { AuthStore } from './authStore.ts';
import type { EmailProvider } from './mailer.ts';
import { createLimiter } from './guards.ts';

// Better Auth trusts a forwarded IP only when the header holds one address, and behind Vercel and Render it holds
// several, so every caller fell into one shared rate-limit bucket: a few wrong passwords from anyone locked
// everyone out. The HTTP server puts the caller it works out (guards.ts callerOf) in this header instead.
export const CLIENT_IP_HEADER = 'x-relay-client-ip';

// Whether email is going out. Better Auth sends confirmation and reset emails after it has answered, so a
// refused send (an unverified domain, a bad key) never reaches the page; the page asks this instead. A failure
// counts for a while, then sending is assumed to work again until the next one.
export function createMailHealth(forMs = 15 * 60_000, now: () => number = Date.now) {
  let failedAt: number | null = null;
  return {
    sent: () => void (failedAt = null),
    failed: () => void (failedAt = now()),
    working: () => failedAt === null || now() - failedAt > forMs,
  };
}

export interface RelayAuthOptions {
  env: NodeJS.ProcessEnv;
  store: AuthStore;
  mail: EmailProvider | null;
  // Old id per lowercased email, from the workspace documents (legacyIds in server/auth.ts).
  legacy: () => Map<string, string>;
  // Ids people may never have, like the bot's.
  reserved: Set<string>;
}

export interface Verified { identity: Identity; until: number }

// Which providers are on: each one only when both of its env names are set.
export function socialProviders(env: NodeJS.ProcessEnv) {
  const pair = (id?: string, secret?: string) => (id?.trim() && secret?.trim() ? { clientId: id.trim(), clientSecret: secret.trim() } : null);
  const google = pair(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET);
  const github = pair(env.GITHUB_CLIENT_ID, env.GITHUB_CLIENT_SECRET);
  const microsoft = pair(env.MICROSOFT_CLIENT_ID, env.MICROSOFT_CLIENT_SECRET);
  return {
    // Always show the account chooser instead of silently reusing the browser's provider session.
    ...(google ? { google: { ...google, prompt: 'select_account' as const } } : {}),
    ...(github ? { github } : {}),
    ...(microsoft ? { microsoft: { ...microsoft, tenantId: env.MICROSOFT_TENANT_ID?.trim() || 'common', prompt: 'select_account' as const } } : {}),
  };
}

interface AccountRows {
  findUserById(id: string): Promise<{ emailVerified: boolean } | null>;
  findAccounts(userId: string): Promise<{ id: string; providerId: string }[]>;
  deleteAccount(id: string): Promise<void>;
  deleteUserSessions(userId: string): Promise<void>;
}

// A provider account is about to join a user whose email was never confirmed. Whoever set that password never
// proved they own the email, so the password goes (with any sessions) and only the provider sign-in remains.
// Without this, someone could sign up first with another person's email and keep a way in after they link GitHub.
export async function forgetUnprovenPassword(rows: AccountRows, account: { userId?: unknown; providerId?: unknown }): Promise<void> {
  if (account.providerId === 'credential' || typeof account.userId !== 'string') return;
  const user = await rows.findUserById(account.userId);
  if (!user || user.emailVerified) return;
  for (const a of await rows.findAccounts(account.userId)) if (a.providerId === 'credential') await rows.deleteAccount(a.id);
  await rows.deleteUserSessions(account.userId);
}

// Test accounts at the reserved .test domain may keep readable ids (bob@relay.test is "bob"), so the hundreds of
// test assertions that name people keep working. Only with RELAY_TEST_USER_IDS=1 and never in production.
export function testUserId(env: NodeJS.ProcessEnv, email: string): string | null {
  if (env.RELAY_TEST_USER_IDS !== '1' || env.NODE_ENV === 'production') return null;
  const m = /^([a-z0-9][a-z0-9_-]{0,39})@relay\.test$/.exec(emailKey(email));
  return m ? m[1] : null;
}

// Signing in with an email and password: off in production unless RELAY_EMAIL_SIGN_IN=1, on elsewhere unless it is 0.
export const emailSignInOn = (env: NodeJS.ProcessEnv): boolean => (env.NODE_ENV === 'production' ? env.RELAY_EMAIL_SIGN_IN === '1' : env.RELAY_EMAIL_SIGN_IN !== '0');

export function createRelayAuth({ env, store, mail, legacy, reserved }: RelayAuthOptions) {
  const production = env.NODE_ENV === 'production';
  const secret = env.BETTER_AUTH_SECRET?.trim() || (production ? '' : store.secret);
  const baseURL = env.BETTER_AUTH_URL?.trim() || env.RELAY_APP_URL?.trim() || undefined;
  const appOrigin = (u?: string) => {
    try {
      return u ? new URL(u).origin : undefined;
    } catch {
      return undefined;
    }
  };
  const trustedOrigins = [appOrigin(env.BETTER_AUTH_URL), appOrigin(env.RELAY_APP_URL), ...(production ? [] : ['http://localhost:5173', 'http://127.0.0.1:5173'])].filter((o): o is string => !!o);
  const providers = socialProviders(env);

  const mailHealth = createMailHealth();
  const deliver = async (to: string, subject: string, text: string) => {
    if (!mail) throw new Error('Email is not set up on this server (RELAY_EMAIL_PROVIDER).');
    try {
      await mail.send({ to, subject, text });
      mailHealth.sent();
    } catch (err) {
      mailHealth.failed();
      throw err;
    }
  };

  // A caller who reaches the server directly can make up their address, so password guesses are also counted per
  // account: generous for a person, small for someone trying passwords.
  const perAccount = createLimiter(20, 15 * 60_000);
  // Every call to these sends an email, so without a small limit anyone could flood someone else's inbox.
  const perInbox = createLimiter(5, 60 * 60_000);
  const MAILS = new Set(['/sign-up/email', '/request-password-reset', '/send-verification-email']);
  // Hiding the forms (EMAIL_SIGN_IN in src/auth.ts) is not enough: these addresses can be called without the page.
  const EMAIL_ROUTES = new Set([...MAILS, '/sign-in/email', '/reset-password']);
  const emailOn = emailSignInOn(env);

  const auth = betterAuth({
    appName: 'Relay',
    secret: secret || 'sign-in-is-off-without-BETTER_AUTH_SECRET',
    baseURL,
    trustedOrigins,
    database: store.adapter,
    telemetry: { enabled: false },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      minPasswordLength: 8,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) => {
        await deliver(user.email, 'Reset your Relay password', `Someone asked to reset the password for this Relay account.\n\nChoose a new one here (the link works for an hour):\n${url}\n\nIf it wasn't you, ignore this email.`);
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      autoSignInAfterVerification: true,
      sendVerificationEmail: async ({ user, url }) => {
        await deliver(user.email, 'Confirm your email for Relay', `Open this link to confirm your email and sign in to Relay (it works for an hour):\n${url}`);
      },
    },
    socialProviders: providers,
    // A provider sign-in joins an existing account only when the provider says it verified the email; no provider
    // is trusted blindly (Microsoft can return unverified ones). It may join an account whose email was never
    // confirmed (otherwise a failed confirmation email locks that person out of GitHub too); the account.create
    // hook below first drops that account's unproven password.
    account: { accountLinking: { requireLocalEmailVerified: false }, encryptOAuthTokens: true },
    databaseHooks: {
      account: {
        create: {
          before: async (account, ctx) => {
            if (ctx) await forgetUnprovenPassword(ctx.context.internalAdapter, account);
            return undefined;
          },
        },
      },
      user: {
        create: {
          // Someone who used Relay before gets their old id back (docs/specs/2026-12-better-auth.md, section 5).
          before: async (user) => {
            const email = typeof user.email === 'string' ? user.email : '';
            const id = testUserId(env, email) ?? legacy().get(emailKey(email));
            return id && !reserved.has(id) ? { data: { ...user, id } } : undefined;
          },
        },
      },
    },
    advanced: { ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] } },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (!emailOn && EMAIL_ROUTES.has(ctx.path)) throw new APIError('FORBIDDEN', { code: 'EMAIL_SIGN_IN_OFF', message: 'Signing in with an email is off. Use one of the buttons on the sign-in page.' });
        if (!EMAIL_ROUTES.has(ctx.path)) return;
        const email = typeof ctx.body?.email === 'string' ? emailKey(ctx.body.email) : '';
        if (email && !(MAILS.has(ctx.path) ? perInbox(email) : perAccount(email))) throw new APIError('TOO_MANY_REQUESTS', { message: 'Too many tries for this account. Wait a few minutes and try again.' });
      }),
    },
    plugins: [bearer()],
  });

  const handler = toNodeHandler(auth);
  const on = !!secret;

  // Checks a session token from the WebSocket. The caller refuses identities whose email isn't verified: an old id
  // given to an address nobody has proven yet must not open anything.
  async function verify(token: unknown, opts: { refresh?: boolean } = {}): Promise<Verified | null> {
    if (!on || typeof token !== 'string' || !token || token.length > 512 || /\s/.test(token)) return null;
    const found = await auth.api.getSession({
      headers: new Headers({ authorization: `Bearer ${token}` }),
      query: opts.refresh === false ? { disableRefresh: true } : undefined,
    }).catch((err: Error) => {
      console.warn('session check failed:', err.message);
      return null;
    });
    if (!found?.user || !found.session) return null;
    const identity = identityFromUser(found.user as AuthUser);
    if (reserved.has(identity.userId)) return null;
    return { identity, until: new Date(found.session.expiresAt).getTime() };
  }

  return { auth, handler, verify, on, providers: Object.keys(providers), mailOn: !!mail, emailOn, emailWorking: () => !!mail && mailHealth.working() };
}

export type RelayAuth = ReturnType<typeof createRelayAuth>;
