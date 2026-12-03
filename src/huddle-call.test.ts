import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HuddleCalls, iceServers } from './huddle-call.ts';
import type { ClientEvent } from './types.ts';

test('a call waits for a lost server and joins again when it is back', () => {
  (globalThis as { window?: object }).window ??= {};
  const sent: ClientEvent[] = [];
  const calls = new HuddleCalls((ev) => sent.push(ev));
  try {
    calls.setOnline(true);
    assert.deepEqual(sent, []);
    calls.handle({ t: 'huddleCall', channelId: 'general', self: 'tab1', peers: [] });
    const call = calls.call;
    calls.setOnline(false);
    assert.equal(calls.call, call);
    calls.setOnline(true);
    assert.deepEqual(sent, [{ t: 'huddle', channelId: 'general', action: 'join' }]);
    // The same call goes on under its new name, so the camera and screen stay on.
    calls.handle({ t: 'huddleCall', channelId: 'general', self: 'tab2', peers: [] });
    assert.equal(calls.call, call);
    assert.equal(call!.self, 'tab2');
  } finally {
    calls.end();
  }
});

test('relay servers come from the server, and no public relay is assumed', () => {
  const relay = { urls: ['turn:turn.example.com:3478'], username: 'u', credential: 'p' };
  const turn = (list: RTCIceServer[]) => list.filter((s) => [s.urls].flat().some((u) => u.startsWith('turn')));
  assert.deepEqual(turn(iceServers()), []);
  assert.deepEqual(turn(iceServers([relay])), [relay]);
});

test('the mute and sound switches control the call that is on, and the next one', () => {
  (globalThis as { window?: object }).window ??= {};
  const calls = new HuddleCalls(() => undefined);
  const join = (channelId: string) => calls.handle({ t: 'huddleCall', channelId, self: 'tab1', peers: [] });
  try {
    join('general');
    assert.equal(calls.call!.muted, false);
    calls.setMuted(true);
    calls.setDeafened(true);
    assert.equal(calls.call!.muted, true);
    assert.equal(calls.call!.deafened, true);
    // Muted people stay muted when they move on to another huddle.
    join('random');
    assert.equal(calls.call!.channelId, 'random');
    assert.equal(calls.call!.muted, true);
    assert.equal(calls.call!.deafened, true);
    calls.setMuted(false);
    assert.equal(calls.call!.muted, false);
  } finally {
    calls.end();
  }
});
