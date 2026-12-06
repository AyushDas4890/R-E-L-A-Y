import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inviteCodeFrom, personAction } from './connect.ts';
import type { ConnectionsState, PersonHit } from './types.ts';

const p = (id: string, state: PersonHit['state'] = 'none'): PersonHit => ({ id, name: id, handle: id, state });
const state: ConnectionsState = {
  connected: [p('ann', 'connected')],
  incoming: [{ id: 'r1', person: p('bob', 'incoming'), at: 1 }],
  outgoing: [{ id: 'r2', person: p('cy', 'outgoing'), at: 1 }],
  blocked: [p('dee')],
  me: { id: 'me', handle: 'me', onboarded: 0 },
};

test('the button next to a person follows the connection', () => {
  assert.equal(personAction(state, 'me', 'ann').kind, 'message');
  assert.deepEqual(personAction(state, 'me', 'bob'), { kind: 'accept', requestId: 'r1' });
  assert.equal(personAction(state, 'me', 'cy').kind, 'requested');
  assert.equal(personAction(state, 'me', 'dee').kind, 'blocked');
  assert.equal(personAction(state, 'me', 'eve').kind, 'connect');
  // Yourself and the bot never need a connection; without the list yet, offer to connect.
  assert.equal(personAction(state, 'me', 'me').kind, 'message');
  assert.equal(personAction(null, 'me', 'relaybot').kind, 'message');
  assert.equal(personAction(null, 'me', 'ann').kind, 'connect');
});

test('an invite is read from a whole link or the bare code', () => {
  assert.equal(inviteCodeFrom('  AbC123  '), 'AbC123');
  assert.equal(inviteCodeFrom('https://relay.example/?invite=XyZ-9876#x'), 'XyZ-9876');
  assert.equal(inviteCodeFrom('https://relay.example/?a=1&invite=k3y_42'), 'k3y_42');
  assert.equal(inviteCodeFrom('not a code'), '');
  assert.equal(inviteCodeFrom(''), '');
});
