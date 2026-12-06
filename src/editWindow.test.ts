import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EDIT_WINDOW_MS, canStillEdit, editClosesAt, editedTitle } from './editWindow.ts';

test('a message can be edited for 15 minutes after it was sent', () => {
  const m = { ts: 1_000_000 };
  assert.equal(EDIT_WINDOW_MS, 15 * 60_000);
  assert.equal(editClosesAt(m), 1_000_000 + 15 * 60_000);
  assert.equal(canStillEdit(m, m.ts), true);
  assert.equal(canStillEdit(m, m.ts + EDIT_WINDOW_MS - 1), true);
  assert.equal(canStillEdit(m, m.ts + EDIT_WINDOW_MS), false);
  assert.equal(canStillEdit(m, m.ts + 60 * 60_000), false);
});

test('the edited tooltip shows the edit time when it is known', () => {
  assert.equal(editedTitle({ editedAt: 5 }, (ts) => `at ${ts}`), 'Edited at 5');
  assert.equal(editedTitle({}, (ts) => `at ${ts}`), 'Edited');
});
