import test from 'node:test';
import assert from 'node:assert/strict';
import { callbackWithInvite, friendlyAuthError } from './auth.ts';

test('friendlyAuthError maps Better Auth codes and keeps unknown messages', () => {
  assert.match(friendlyAuthError({ code: 'INVALID_EMAIL_OR_PASSWORD', message: 'Invalid email or password' }), /^Wrong email or password\. .*same email/);
  assert.equal(friendlyAuthError({ code: 'USER_ALREADY_EXISTS' }), 'An account with this email already exists. Sign in instead.');
  assert.equal(friendlyAuthError({ code: 'EMAIL_NOT_VERIFIED' }), 'Check your inbox and confirm your email first.');
  assert.equal(friendlyAuthError({ code: 'PASSWORD_TOO_SHORT' }), 'Use at least 8 characters.');
  assert.equal(friendlyAuthError({ code: 'INVALID_TOKEN' }), 'This link has expired or was already used. Request a new one.');
  assert.equal(friendlyAuthError({ status: 429 }), 'Too many tries. Wait a minute, then try again.');
  assert.equal(friendlyAuthError({ code: 'SOMETHING_NEW', message: 'Something odd' }), 'Something odd');
  assert.equal(friendlyAuthError(null), 'Sign-in failed. Try again.');
});

test('callbacks stay on this site and carry the invite', () => {
  assert.equal(callbackWithInvite(''), '/');
  assert.equal(callbackWithInvite('ab c'), '/?invite=ab%20c');
});
