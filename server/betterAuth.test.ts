// Sign-in through Better Auth on a real server: email confirmation, password reset, tokens on the WebSocket,
// and people from the old sign-in getting their accounts back.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createMailHealth, forgetUnprovenPassword } from './betterAuth.ts';
import { authCall, lastEmail, linkIn, passwordSignIn, PASSWORD, serve, sleep, tabsOf, type Served } from './testKit.ts';

let srv: Served;
const Tab = tabsOf(() => srv.port);

before(async () => {
  srv = await serve();
});
after(async () => {
  await srv.stop();
});

const waitForEmail = async (to: string, subject: RegExp) => {
  for (let i = 0; i < 50; i++) {
    const m = lastEmail(srv.port, to);
    if (m && subject.test(m.subject)) return m;
    await sleep(20);
  }
  assert.fail(`no "${subject}" email for ${to}`);
};

test('a new account signs in only after confirming its email', async () => {
  const email = 'nora@example.com';
  const r = await authCall(srv.port, '/sign-up/email', { email, password: PASSWORD, name: 'Nora' });
  assert.equal(r.status, 200);
  // Signing up gives no session; signing in is refused until the link is opened.
  assert.equal(r.headers.get('set-auth-token'), null);
  assert.equal((await passwordSignIn(srv.port, email)).code, 'EMAIL_NOT_VERIFIED');
  const mail = await waitForEmail(email, /Confirm your email/);
  const opened = await fetch(linkIn(mail.text), { redirect: 'manual' });
  assert.equal(opened.status, 302);
  const { token } = await passwordSignIn(srv.port, email);
  assert.ok(token);
  const t = await Tab.join(token!);
  assert.ok(t.last('workspaces'), 'signed in, with a workspace list');
  // A wrong password is refused like an unknown email.
  assert.equal((await passwordSignIn(srv.port, email, 'wrong-password')).code, 'INVALID_EMAIL_OR_PASSWORD');
  t.ws.close();
});

test('a made-up or altered token opens nothing', async () => {
  const { token } = await passwordSignIn(srv.port, 'nora@example.com');
  for (const bad of ['nope', `${token}x`, `${token!.split('.')[0]}.forged`, 'a'.repeat(600), 'name:name']) {
    const t = await Tab.open();
    const r = await t.ask({ t: 'auth', token: bad });
    assert.equal(r.find((e) => e.t === 'error')?.code, 'auth-required', bad.slice(0, 20));
    t.ws.close();
  }
});

test('a password reset works once and signs out every other session', async () => {
  const email = 'nora@example.com';
  const { token: old } = await passwordSignIn(srv.port, email);
  const asked = await authCall(srv.port, '/request-password-reset', { email, redirectTo: '/reset' });
  assert.equal(asked.status, 200);
  const mail = await waitForEmail(email, /Reset your Relay password/);
  const landing = await fetch(linkIn(mail.text), { redirect: 'manual' });
  const resetToken = new URL(landing.headers.get('location')!, 'http://x').searchParams.get('token');
  assert.ok(resetToken);
  assert.equal((await authCall(srv.port, '/reset-password', { newPassword: 'a-new-password-2', token: resetToken })).status, 200);
  // The same link can't be used twice.
  assert.notEqual((await authCall(srv.port, '/reset-password', { newPassword: 'another-one-333', token: resetToken })).status, 200);
  assert.equal((await passwordSignIn(srv.port, email)).code, 'INVALID_EMAIL_OR_PASSWORD');
  assert.ok((await passwordSignIn(srv.port, email, 'a-new-password-2')).token);
  const stale = await Tab.open();
  assert.equal((await stale.ask({ t: 'auth', token: old })).find((e) => e.t === 'error')?.code, 'auth-required');
  stale.ws.close();
});

test('someone from the old sign-in gets their account, messages and role back by email', async () => {
  // A workspace from before Better Auth: a member with a Supabase id, their email and a message.
  const owner = await Tab.join('owner1', 'hq');
  assert.ok(owner.snap);
  owner.ws.close();
  await sleep(400);
  const file = path.join(srv.data, 'db.json');
  const db = JSON.parse(fs.readFileSync(file, 'utf8'));
  const oldId = '6f1c2d3e-0000-4000-8000-00000000abcd';
  db.users[oldId] = { id: oldId, name: 'Olga', color: '#000', title: 'Lead', status: { emoji: '', text: '' }, role: 'admin', email: 'Olga@Example.com' };
  db.channels.general.members.push(oldId);
  db.messages.push({ id: 'old-msg', channelId: 'general', userId: oldId, text: 'written before the move', ts: Date.now() - 86_400_000, reactions: {} });
  fs.writeFileSync(file, JSON.stringify(db));
  await srv.restart();

  const r = await authCall(srv.port, '/sign-up/email', { email: 'olga@example.com', password: PASSWORD, name: 'Olga N' });
  assert.equal(r.status, 200);
  const user = ((await r.json()) as { user: { id: string } }).user;
  assert.equal(user.id, oldId);
  await fetch(linkIn((await waitForEmail('olga@example.com', /Confirm/)).text), { redirect: 'manual' });
  const { token } = await passwordSignIn(srv.port, 'olga@example.com');
  const t = await Tab.join(token!, 'hq');
  assert.equal(t.snap.me, oldId);
  assert.equal(t.snap.users[oldId].role, 'admin');
  assert.ok(t.snap.messages.some((m) => m.id === 'old-msg' && m.userId === oldId));
  t.ws.close();
  // Signing up again with the same address makes no second account. (The answer looks the same as a real
  // sign-up, so nobody can find out which addresses have accounts.)
  await authCall(srv.port, '/sign-up/email', { email: 'olga@example.com', password: 'different-pass-9', name: 'Olga' });
  await sleep(400);
  const users = JSON.parse(fs.readFileSync(path.join(srv.data, 'auth.json'), 'utf8')).tables.user.filter((u: { email: string }) => u.email === 'olga@example.com');
  assert.deepEqual(users.map((u: { id: string }) => u.id), [oldId]);
  assert.ok((await passwordSignIn(srv.port, 'olga@example.com')).token);
});

test('sessions survive a restart', async () => {
  const { token } = await passwordSignIn(srv.port, 'olga@example.com');
  await sleep(400);
  await srv.restart();
  const t = await Tab.join(token!, 'hq');
  assert.ok(t.snap, JSON.stringify(t.ev.slice(-2)));
  t.ws.close();
});

test('GitHub joining an unconfirmed account drops the password nobody proved, and leaves confirmed ones alone', async () => {
  const rows = (verified: boolean) => {
    const accounts = [{ id: 'a1', providerId: 'credential' }, { id: 'a2', providerId: 'google' }];
    const done: string[] = [];
    return {
      done,
      findUserById: async () => ({ emailVerified: verified }),
      findAccounts: async () => accounts,
      deleteAccount: async (id: string) => void done.push(`account ${id}`),
      deleteUserSessions: async (id: string) => void done.push(`sessions ${id}`),
    };
  };
  const unconfirmed = rows(false);
  await forgetUnprovenPassword(unconfirmed, { userId: 'u1', providerId: 'github' });
  assert.deepEqual(unconfirmed.done, ['account a1', 'sessions u1']);
  const confirmed = rows(true);
  await forgetUnprovenPassword(confirmed, { userId: 'u1', providerId: 'github' });
  assert.deepEqual(confirmed.done, []);
  const signUp = rows(false);
  await forgetUnprovenPassword(signUp, { userId: 'u1', providerId: 'credential' });
  assert.deepEqual(signUp.done, [], 'a password sign-up itself is not a provider joining');
});

test('password guesses are counted per account, and one account’s limit leaves others alone', async () => {
  const guess = (email: string) => authCall(srv.port, '/sign-in/email', { email, password: 'not-the-password' }, { 'x-forwarded-for': `203.0.113.${Math.floor(Math.random() * 250)}` });
  const codes: number[] = [];
  for (let i = 0; i < 21; i++) codes.push((await guess('target@relay.test')).status);
  assert.ok(codes.slice(0, 20).every((c) => c === 401), codes.join(' '));
  assert.equal(codes[20], 429, 'a made-up address per try doesn’t get around the account limit');
  assert.equal((await guess('someone-else@relay.test')).status, 401);
});

test('a refused email marks email as down for a while, and a sent one clears it', () => {
  let t = 0;
  const health = createMailHealth(1000, () => t);
  assert.equal(health.working(), true);
  health.failed();
  t = 500;
  assert.equal(health.working(), false);
  t = 1600;
  assert.equal(health.working(), true, 'assumed to work again once the failure is old');
  health.failed();
  health.sent();
  assert.equal(health.working(), true);
});

test('the sign-in page is told whether email is going out', async () => {
  const r = await fetch(`http://127.0.0.1:${srv.port}/api/sign-in-options`);
  assert.deepEqual(await r.json(), { providers: [], email: true, emailWorking: true });
});
