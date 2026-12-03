import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Outbox } from './outbox.ts';
import type { ClientEvent } from './types.ts';

const say = (text: string): ClientEvent => ({ t: 'send', channelId: 'general', text });
const texts = (list: ClientEvent[]) => list.map((e) => (e as { text?: string }).text);

test('what the server did not confirm is sent once more after a reconnect, in order', () => {
  const box = new Outbox();
  box.opened();
  box.heard(0);
  assert.deepEqual(['a', 'b', 'c'].map((t) => box.pack(say(t), 'hq').n), [1, 2, 3]);
  box.heard(1);
  box.opened();
  box.heard(2);
  assert.deepEqual(texts(box.again('hq')), ['c']);
  // It waits for its own confirmation now, and is not sent a third time on the same connection.
  assert.deepEqual(box.again('hq'), []);
  assert.equal(box.size, 1);
  box.heard(4);
  assert.equal(box.size, 0);
});

test('a change waits for the workspace it was made in; the person’s own items do not', () => {
  const box = new Outbox();
  box.opened();
  box.heard(0);
  box.pack(say('for A'), 'A');
  box.pack({ t: 'homeAdd', kind: 'note', fields: {} }, 'A');
  box.opened();
  box.heard(0);
  assert.deepEqual(box.again('B').map((e) => e.t), ['homeAdd']);
  const later = box.pack(say('for B'), 'B').n!;
  // The number is new, so the server does not take it for something it has already counted.
  const back = box.again('A');
  assert.deepEqual(texts(back), ['for A']);
  assert.ok(back[0].n! > later);
});

test('requests and passing signals are never kept, and an old server gets plain events', () => {
  const box = new Outbox();
  box.opened();
  assert.equal(box.pack(say('x'), 'hq').n, undefined);
  assert.deepEqual(box.again('hq'), []);
  box.heard(0);
  for (const ev of [{ t: 'typing', channelId: 'general' }, { t: 'pageGet', id: 'p' }, { t: 'huddle', channelId: 'general', on: true }] as unknown as ClientEvent[]) assert.equal(box.pack(ev, 'hq').n, undefined);
  assert.equal(box.size, 0);
  // Kept changes go if the server turns out to have been replaced by an old one, or the person signs out.
  box.pack(say('y'), 'hq');
  box.opened();
  box.again('hq');
  assert.equal(box.size, 0);
});

test('an open page takes its own lost edits back instead of having them sent', () => {
  const box = new Outbox();
  box.opened();
  box.heard(0);
  box.hold('p');
  box.pack({ t: 'blockOps', id: 'p', ops: [{ op: 'remove', id: 'a' }] }, 'hq');
  box.pack({ t: 'blockOps', id: 'q', ops: [{ op: 'remove', id: 'b' }] }, 'hq');
  // Still on its way: nothing to take.
  assert.deepEqual(box.takeEdits('p'), []);
  box.opened();
  box.heard(0);
  assert.deepEqual(box.again('hq').map((e) => (e as { id?: string }).id), ['q']);
  assert.deepEqual(box.takeEdits('p'), [{ op: 'remove', id: 'a' }]);
  assert.deepEqual(box.takeEdits('p'), []);
});

test('a page edit that is sent again asks the server to keep both versions', () => {
  const box = new Outbox();
  box.opened();
  box.heard(0);
  box.pack({ t: 'blockOps', id: 'p', ops: [] }, 'hq');
  box.opened();
  box.heard(0);
  assert.equal((box.again('hq')[0] as { keep?: boolean }).keep, true);
});
