import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isPressed, keyLabel, keyOf, SHORTCUTS } from './shortcutKeys.ts';

const find = (what: string) => SHORTCUTS.flatMap((g) => g.list).find((s) => s.what === what)!;

test('a shortcut lights up for exactly its own keys', () => {
  assert.equal(isPressed(find('Search or run a command'), new Set(['mod', 'k'])), true);
  assert.equal(isPressed(find('Search or run a command'), new Set(['mod', 'shift', 'k'])), false);
  assert.equal(isPressed(find('Go to Messages'), new Set(['mod', 'shift', 'k'])), true);
  assert.equal(isPressed(find('Previous or next channel'), new Set(['alt', 'arrowdown'])), true);
  assert.equal(isPressed(find('Show the shortcuts for where you are'), new Set(['shift', '?'])), true);
  assert.equal(isPressed(find('Send a message'), new Set()), false);
});

test('keys keep their name with Shift held, and on a Mac', () => {
  assert.equal(keyOf({ key: 'K', code: 'KeyK' }, false), 'k');
  assert.equal(keyOf({ key: '!', code: 'Digit1' }, false), '1');
  assert.equal(keyOf({ key: 'Control', code: 'ControlLeft' }, false), 'mod');
  assert.equal(keyOf({ key: 'Meta', code: 'MetaLeft' }, true), 'mod');
  assert.deepEqual([keyLabel('mod', true), keyLabel('mod', false), keyLabel('k', false)], ['⌘', 'Ctrl', 'K']);
});
