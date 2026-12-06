# Spec: Better Auth as the only authentication (Phase 3)

Status: written 2026-12-06 and built on `feat/teams-overhaul` without the owner's review. The owner's STOP gates are run as "decide, record, continue", and each decision is listed at the end. Version: `better-auth@1.7.29`, the only new package.

## Goals

- One way in: Better Auth handles email and password (with verification and reset) and Google, GitHub and Microsoft sign-in.
- Remove Supabase Auth on the client and server, `server/jwt.ts`, and the dev logins (name-only and dev email).
- Keep Supabase for data (`relay_state`, `relay_messages`) and files (`relay-files`).
- Every existing user keeps their messages, roles and workspaces.
- Tests stay offline.

## 1. Where users and sessions live

The owner's default was Supabase Postgres in production and a local file database in dev. Better Auth's Postgres paths need `pg` (or another Kysely dialect driver), which is an extra package, and four new tables (`user`, `session`, `account`, `verification`), which is a schema change. Both are hard limits.

**Built instead:** Better Auth's bundled memory adapter (`better-auth/adapters/memory`) over one JSON document, persisted by the `Store` the rest of the server already uses:

| Environment | Backend | Location |
|---|---|---|
| dev, `npm test` | `createFileStore` | `DATA_DIR/auth.json` (mode 0600) |
| production (Supabase env set) | `createSupabaseStore` | `relay_state` row `better-auth` (existing table, so no schema change) |

`server/authStore.ts` wraps the adapter:

- It loads the document once at boot and writes it back 200 ms after any create, update or delete.
- It flushes on shutdown.
- It assigns legacy ids on user creation (section 5).

This matches how workspaces are stored: one process, an in-memory document, debounced saves. It is fine for the current scale (one Render instance) and swaps for the Kysely Postgres adapter later without client changes.

**Owner question 1:** approve `pg` and the four Better Auth tables in Supabase when the user count or multi-instance hosting calls for it? Until then the document store stays.

### Environment variable names (names only)

The server reads these. Nothing is added to `render.yaml` or `vercel.json`; that's the owner's step.

| Name | Use |
|---|---|
| `BETTER_AUTH_SECRET` | Signs cookies and tokens. **Required in production**: without it, sign-in stays off and the server logs why. In dev and tests, a random secret is generated once and kept in the auth document. |
| `BETTER_AUTH_URL` | Public origin that serves `/api/auth/*` (the Vercel app origin once the rewrite below exists). In dev it defaults to the request origin. |
| `RELAY_APP_URL` (existing) | Added to `trustedOrigins`. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google sign-in. Off when missing. |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | GitHub sign-in. Off when missing. |
| `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET`, `MICROSOFT_TENANT_ID` (default `common`) | Microsoft sign-in. Off when missing. |

No longer read: `SUPABASE_JWT_SECRET`, `SUPABASE_JWKS_URL`, `RELAY_ALLOW_DEV_AUTH`, `VITE_SUPABASE_ANON_KEY`, and `VITE_SUPABASE_URL` on the client. The server still uses `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` for data and files.

## 2. Mounting, origins and the WebSocket

- `toNodeHandler(auth)` from `better-auth/node` handles every `/api/auth/*` request on the existing `http` server, before any other route.
- The UI and API are on different sites (Vercel and Render), and third-party cookies are blocked by Safari and increasingly by Chrome. **Recommendation:** make auth first-party with a Vercel rewrite, `{"source": "/api/auth/:path*", "destination": "https://<render host>/api/auth/:path*"}`, placed before the SPA catch-all. Then:
  - The cookie is set on the Vercel origin (`SameSite=Lax`, `Secure`).
  - OAuth callbacks are `https://<app>/api/auth/callback/{google,github,microsoft}`.
  - No CORS is needed.
  - The client always calls the same-origin `/api/auth`, which is how Vite's dev proxy already works.
  - **This needs a `vercel.json` change (a hard limit). Owner question 2.** Until it lands, production sign-in can't reach Render: the deployed CSP `connect-src` doesn't list Render's `https://` origin either.
- **The WebSocket is cross-site, so it uses the bearer plugin, as the owner proposed.**
  - After any sign-in, the client calls `getSession()` (same-origin cookie) and sends `session.token` as `{t: 'auth', token}`.
  - The server checks it with `auth.api.getSession({ headers: { authorization: 'Bearer <token>' } })`.
  - The bearer plugin signs the raw token with the secret before the lookup, so a forged token never matches a session.
  - The existing `renew` event re-checks the token, and sign-out revokes the session.
- `trustedOrigins`: `BETTER_AUTH_URL`, `RELAY_APP_URL`, and in dev `http://localhost:5173`.

## 3. Sign-in methods

- **Email and password.**
  - `requireEmailVerification: true`, minimum 8 characters.
  - `emailVerification.sendOnSignUp` and `autoSignInAfterVerification`.
  - Reset uses `sendResetPassword` and the `/reset?token=` page, with `revokeSessionsOnPasswordReset: true`.
- **Email** goes through `server/mailer.ts` (`createMailer`). In dev with no provider set, auth emails use the console provider, so the link shows in the server log.
  - A new `outbox` provider appends to `DATA_DIR/outbox.jsonl`, so tests can open verification links. It is refused when `NODE_ENV=production`.
  - In production with no mailer, email sign-up can't finish verification. The server logs this at boot, and OAuth still works.
- **Google, GitHub and Microsoft** use `socialProviders`, each turned on only when its env names are set. Google and Microsoft use `prompt: 'select_account'` (which the old Supabase flow also used).
  - The client calls `signIn.social({ provider, callbackURL })`, which keeps `?invite=` across the round trip.
- **Policy is kept:** `server/signup.ts` (allowed domains, invites, owner email) still decides who may join a workspace.
- **One rule is tightened:** the WebSocket accepts an identity only when Better Auth says its email is verified, in every workspace. Before, only HQ checked this (`server/index.ts:711-727`).

## 4. Removed

| What | Where |
|---|---|
| Supabase Auth on the server | `verifyToken` and `identityFromUser` in `server/auth.ts`; `createJwtVerifier` in `server/jwt.ts` (**file deleted**, with `server/jwt.test.ts`) |
| Dev name-only and dev email logins | `server/devAuth.ts` and `server/devAuth.test.ts` (**deleted**); `/api/dev/*` routes and legacy `uuid:name` tokens in `server/index.ts`; "Just try it with a name" in `Login.tsx` |
| Supabase Auth on the client | `src/supabase.ts` (**deleted**, it was auth-only); `supabase.auth.*` in `src/auth.ts` and `src/store.ts` |
| Old tests | `server/auth.test.ts` and `src/auth.test.ts` are rewritten for the new helpers. `server/hosted.test.ts` signs in through Better Auth and keeps the fake Supabase for rows and files. |

`grep -rnE "supabase\.auth|signInWithOAuth|devAuth|verifyToken|jwtVerify" src server` must return nothing outside the migration code.

## 5. Migration: everyone keeps their account

The old identities are Supabase Auth user ids (and, in dev, dev-auth ids). Each workspace document keeps `users[id].email`, copied from a verified identity when that user joined.

1. At boot, `legacyIds(workspaces)` builds `email (lowercased) → id` from every workspace document's users. This is a pure helper with tests.
   - Inactive users are included, since they may come back.
   - When two ids share an email (rare: someone who had both a dev account and a Supabase account), the id found in more workspaces wins, then the one with more messages. The conflict is logged without the address.
2. When Better Auth creates a user whose email is in the map, the adapter wrapper creates the user **with that old id** (`forceAllowId`). Ids in workspace documents then already match, so there is nothing to rewrite.
3. The owner asked for a `normalize()` rewrite step. It isn't needed, because ids are kept rather than changed. Keeping ids avoids rewriting every reference (messages, reactions, channel members, page ACLs, the directory, home documents) and is trivially safe to run twice: a second sign-up with the same email finds the existing Better Auth user and creates nothing.
4. **Old passwords can't be copied.** Supabase keeps them in its private `auth` schema. A former email-and-password user signs up again with the same email and verifies it, and their old account, workspaces and messages come back. The sign-in screen says so when a password is wrong. Former Google, GitHub or Microsoft users sign in with the same provider and are matched by email.
5. **Security.** The old id only works for someone who proves they control the address: the WebSocket refuses unverified emails, and email sign-up has no session until the link is opened. An unverified OAuth email gets the old id but no access.
6. **Users with no email** (dev name-only accounts, Supabase anonymous users) can't be matched. They stay as members, so their messages keep their name. Nobody can sign in as them, and an admin can remove them as before. The boot log reports how many there are.

## 6. Roles: organization plugin or the workspace document?

**Recommendation: keep roles in the workspace document** (`server/access.ts`, Phase 4) and don't use the organization plugin.

- The plugin needs its own tables (`organization`, `member`, `invitation`, `organizationRole`). Membership would live in two places and need syncing with the workspace documents, which already own members, invites and settings.
- Phase 4 permissions cover Relay resources (channels, spaces, pipelines, huddles, uploads). The plugin's `ac` model would still need Relay-side checks for every one of them.
- Dynamic roles in the plugin need `organizationRole`, which is a schema change on the production path (section 1).
- Better Auth stays what it does best: who you are. Relay's documents decide what you may do.

## 7. Tests

- **`server/testKit.ts`.**
  - `serve()` sets `RELAY_EMAIL_PROVIDER=outbox` and `RELAY_TEST_USER_IDS=1`.
  - `Tab.join(name)` really signs up `name@relay.test`, opens the verification link from the outbox, signs in, reads `session.token`, and authenticates the WebSocket with it.
  - With `RELAY_TEST_USER_IDS=1`, outside production only, a new `@relay.test` user gets the email's local part as its id. This keeps the readable ids (`bob`, `owner1`) that hundreds of assertions use. It picks an id; it doesn't skip any check.
- **New unit tests:** legacy id map (conflicts, inactive users, no email); identity from a Better Auth session (verified flag, safe avatar); auth store persistence and reload; the outbox provider refused in production.
- **New end-to-end tests:**
  - Sign-up → unverified sign-in refused → verify → sign-in.
  - Password reset.
  - A forged or revoked token is refused on the WebSocket.
  - A legacy user from a copied `db.json` signs up with their email and sees their own messages.

## Decisions taken without the owner

1. **Document store, not Supabase Postgres tables** (section 1). Postgres needs `pg` and new tables, both hard limits. Open as owner question 1.
2. **First-party auth through a Vercel rewrite** (section 2). The code is built that way. The `vercel.json` edit is a hard limit, so it's owner question 2, and production sign-in is blocked until it lands.
3. **`BETTER_AUTH_SECRET` required in production.** Sign-in is off without it; the secret isn't derived from the Supabase key.
4. **Keep old ids instead of rewriting them** (section 5). The outcome is the same and nothing gets rewritten.
5. **Verified email required for every workspace**, not just HQ.
6. **Roles stay in the workspace document** (section 6).
7. **Test-only ids** via `RELAY_TEST_USER_IDS`, refused in production.

## Owner questions

1. Add `pg` and the Better Auth tables in Supabase (and when), or keep the document store?
2. Add the `/api/auth/:path*` rewrite to `vercel.json`, or host the UI from Render instead (the server already serves `dist`)?
3. Set `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL` and the OAuth client ids and secrets on Render, and register the callback URLs `https://<app>/api/auth/callback/{google,github,microsoft}` with each provider.
4. Pick an email provider for production (`RELAY_EMAIL_PROVIDER=resend` with `RESEND_API_KEY` and `RELAY_EMAIL_FROM`). Without one, email sign-up can't verify.
