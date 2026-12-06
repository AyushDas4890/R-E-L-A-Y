import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDialogStore } from './dialogs.ts';

test('confirm resolves true or false and leaves the queue', async () => {
  const s = createDialogStore();
  const yes = s.confirm({ title: 'Delete?' });
  const no = s.confirm({ title: 'Leave?' });
  assert.equal(s.get().dialogs.length, 2);
  s.answer(s.get().dialogs[0].id, true);
  assert.equal(await yes, true);
  s.answer(s.get().dialogs[0].id, false);
  assert.equal(await no, false);
  assert.equal(s.get().dialogs.length, 0);
});

test('prompt resolves the text, or null when cancelled', async () => {
  const s = createDialogStore();
  const named = s.prompt({ title: 'Name' });
  s.answer(s.get().dialogs[0].id, 'launch');
  assert.equal(await named, 'launch');
  const cancelled = s.prompt({ title: 'Name' });
  s.answer(s.get().dialogs[0].id, null);
  assert.equal(await cancelled, null);
});

test('answering an unknown id changes nothing', () => {
  const s = createDialogStore();
  void s.confirm({ title: 'x' });
  s.answer(999, true);
  assert.equal(s.get().dialogs.length, 1);
});

test('toasts keep the newest three and expire on the timer', () => {
  const timers: (() => void)[] = [];
  const s = createDialogStore((fn) => timers.push(fn));
  for (const m of ['a', 'b', 'c', 'd']) s.toast(m);
  assert.deepEqual(s.get().toasts.map((t) => t.message), ['b', 'c', 'd']);
  timers[3]();
  assert.deepEqual(s.get().toasts.map((t) => t.message), ['b', 'c']);
});

test('subscribers hear every change', () => {
  const s = createDialogStore();
  let calls = 0;
  const off = s.subscribe(() => calls++);
  void s.confirm({ title: 'x' });
  s.answer(s.get().dialogs[0].id, true);
  off();
  void s.confirm({ title: 'y' });
  assert.equal(calls, 2);
});
