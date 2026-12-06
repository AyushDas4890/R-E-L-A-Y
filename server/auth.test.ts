import test from 'node:test';
import assert from 'node:assert/strict';
import { identityFromUser, legacyIds } from './auth.ts';
import { createAuthStore, emptyAuthDoc, pruneExpired, reviveDates, type AuthDoc } from './authStore.ts';
import { socialProviders, testUserId } from './betterAuth.ts';
import type { Store } from './store.ts';

test('a Better Auth user becomes an identity', () => {
  assert.deepEqual(identityFromUser({ id: 'u1', name: ' Ada ', email: 'a@b.com', emailVerified: true, image: 'https://x/a.png' }), {
    userId: 'u1', name: 'Ada', email: 'a@b.com', avatarUrl: 'https://x/a.png', emailVerified: true,
  });
  // No name: the email's local part, then a fallback. Only `true` counts as verified.
  assert.equal(identityFromUser({ id: 'u2', email: 'bob@b.com' }).name, 'bob');
  assert.equal(identityFromUser({ id: 'u3' }).name, 'Member');
  assert.equal(identityFromUser({ id: 'u4', email: 'c@b.com', emailVerified: null }).emailVerified, false);
  assert.equal(identityFromUser({ id: 'u5', name: 'x'.repeat(80) }).name.length, 40);
  assert.equal(identityFromUser({ id: 'u6', image: 'http://insecure/a.png' }).avatarUrl, undefined);
});

test('old accounts are found by email, the most used one winning a shared address', () => {
  const map = legacyIds([
    { users: { a1: { id: 'a1', email: 'Ann@X.io' }, b1: { id: 'b1', email: 'bob@x.io', inactive: true }, n1: { id: 'n1' }, bot: { id: 'bot', email: 'bot@x.io' } }, messages: [{ userId: 'a1' }, { userId: 'a2' }] },
    { users: { a2: { id: 'a2', email: 'ann@x.io' }, a1: { id: 'a1', email: 'ann@x.io' } }, messages: [{ userId: 'a2' }, { userId: 'a2' }] },
    { users: { a2: { id: 'a2', email: 'ann@x.io' } }, messages: [] },
  ], new Set(['bot']));
  // a2 is in three workspaces, a1 in two: a2 keeps the address.
  assert.equal(map.byEmail.get('ann@x.io'), 'a2');
  // Members who left may come back, so they keep theirs too.
  assert.equal(map.byEmail.get('bob@x.io'), 'b1');
  assert.equal(map.byEmail.has('bot@x.io'), false);
  assert.equal(map.conflicts, 1);
  assert.equal(map.withoutEmail, 1);
});

test('a tie between two old accounts goes to the one with more messages', () => {
  const map = legacyIds([
    { users: { p: { id: 'p', email: 'z@x.io' } }, messages: [] },
    { users: { q: { id: 'q', email: 'z@x.io' } }, messages: [{ userId: 'q' }] },
  ]);
  assert.equal(map.byEmail.get('z@x.io'), 'q');
});

test('dates read back as dates, and junk rows are dropped', () => {
  const t = reviveDates({ session: [{ id: 's', expiresAt: '2030-01-01T00:00:00.000Z', token: '2030-01-01T00:00:00.000Z' }, null as never], user: 'nope' as never });
  assert.ok(t.session[0].expiresAt instanceof Date);
  // Only the known date fields are turned into dates.
  assert.equal(typeof t.session[0].token, 'string');
  assert.equal(t.session.length, 1);
  assert.equal(t.user, undefined);
});

test('expired sessions and tokens are pruned', () => {
  const now = Date.UTC(2026, 0, 1);
  const tables = { session: [{ id: 'old', expiresAt: new Date(now - 1) }, { id: 'live', expiresAt: new Date(now + 1) }], verification: [{ id: 'v', expiresAt: new Date(now - 5) }], user: [{ id: 'u' }] };
  assert.equal(pruneExpired(tables, now), 2);
  assert.deepEqual(tables.session.map((r) => r.id), ['live']);
  assert.equal(tables.user.length, 1);
});

function memoryStore(initial?: AuthDoc): Store<AuthDoc> & { saved: AuthDoc[] } {
  const saved: AuthDoc[] = [];
  return {
    saved,
    load: async () => structuredClone(initial ?? emptyAuthDoc()),
    save: async (d) => { saved.push(JSON.parse(JSON.stringify(d))); },
  };
}

test('the auth store keeps its dev secret and saves every write', async () => {
  const backing = memoryStore();
  const s = await createAuthStore(backing, { delayMs: 5 });
  // The new secret is written at once, so a restart keeps every session working.
  assert.equal(backing.saved.length, 1);
  assert.equal(backing.saved[0].devSecret, s.secret);
  const adapter = s.adapter({} as never);
  await adapter.create({ model: 'user', data: { id: 'u1', email: 'a@b.io', name: 'A', emailVerified: true, createdAt: new Date(), updatedAt: new Date() }, forceAllowId: true });
  await s.flush();
  assert.equal(backing.saved.at(-1)?.tables.user.length, 1);
  // A reload sees the same secret and the user.
  const again = await createAuthStore(memoryStore(backing.saved.at(-1)), { delayMs: 5 });
  assert.equal(again.secret, s.secret);
  assert.equal(again.tables.user[0].id, 'u1');
});

test('a failed save is retried on the next flush', async () => {
  let fail = true;
  const saved: AuthDoc[] = [];
  const store: Store<AuthDoc> = { load: async () => ({ ...emptyAuthDoc(), devSecret: 'k' }), save: async (d) => { if (fail) throw new Error('down'); saved.push(d); } };
  const errors: string[] = [];
  const s = await createAuthStore(store, { delayMs: 5, onError: (e) => errors.push(e.message) });
  await s.adapter({} as never).create({ model: 'verification', data: { id: 'v', identifier: 'x', value: 'y', expiresAt: new Date(Date.now() + 60_000), createdAt: new Date(), updatedAt: new Date() }, forceAllowId: true });
  await s.flush();
  assert.deepEqual(errors, ['down']);
  fail = false;
  await s.flush();
  assert.equal(saved.length, 1);
});

test('readable test ids only for @relay.test, only when asked, never in production', () => {
  const env = { RELAY_TEST_USER_IDS: '1', NODE_ENV: 'development' };
  assert.equal(testUserId(env, 'Bob@relay.test'), 'bob');
  assert.equal(testUserId(env, 'bob@relay.test.evil.io'), null);
  assert.equal(testUserId(env, 'bob@example.com'), null);
  assert.equal(testUserId(env, '__proto__@relay.test'), null);
  assert.equal(testUserId({ ...env, NODE_ENV: 'production' }, 'bob@relay.test'), null);
  assert.equal(testUserId({ NODE_ENV: 'development' }, 'bob@relay.test'), null);
});

test('a provider is on only when both of its settings are there', () => {
  assert.deepEqual(Object.keys(socialProviders({})), []);
  assert.deepEqual(Object.keys(socialProviders({ GOOGLE_CLIENT_ID: 'g', GITHUB_CLIENT_ID: 'h', GITHUB_CLIENT_SECRET: ' s ' })), ['github']);
  const ms = socialProviders({ MICROSOFT_CLIENT_ID: 'm', MICROSOFT_CLIENT_SECRET: 's' }).microsoft;
  assert.equal(ms?.tenantId, 'common');
  assert.equal(socialProviders({ GITHUB_CLIENT_ID: 'h', GITHUB_CLIENT_SECRET: ' s ' }).github?.clientSecret, 's');
});
