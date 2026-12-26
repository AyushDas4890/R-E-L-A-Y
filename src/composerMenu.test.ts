import test from 'node:test';
import assert from 'node:assert/strict';
import { applyPick, menuQuery, SLASH_COMMANDS, slashMatches } from './composerMenu.ts';
import { parseSlash } from '../server/slash.ts';

test('an @ at the caret asks for people, also in the middle of the text', () => {
  assert.deepEqual(menuQuery('hi @ke', 6), { kind: 'mention', query: 'ke', from: 3 });
  assert.deepEqual(menuQuery('hi @ke there', 6), { kind: 'mention', query: 'ke', from: 3 });
  assert.deepEqual(menuQuery('@', 1), { kind: 'mention', query: '', from: 0 });
  assert.equal(menuQuery('mail me@ke', 10), null);
  assert.equal(menuQuery('hi @ke ', 7), null);
});
test('a slash only opens the commands at the very start', () => {
  assert.deepEqual(menuQuery('/su', 3), { kind: 'slash', query: 'su', from: 0 });
  assert.equal(menuQuery('and/or', 6), null);
  assert.equal(menuQuery('/remind me', 10), null);
  assert.equal(menuQuery('/usr/bin', 8), null);
});
test('a pick replaces the query and puts the caret after one space', () => {
  assert.deepEqual(applyPick('hi @ke there', 3, 6, '@Ken Ito'), { text: 'hi @Ken Ito there', caret: 12 });
  assert.deepEqual(applyPick('/su', 0, 3, '/summarize'), { text: '/summarize ', caret: 11 });
});
test('every listed command is one the server answers', () => {
  for (const c of SLASH_COMMANDS) assert.ok(parseSlash(`/${c.name}`), c.name);
  assert.deepEqual(slashMatches('re').map((c) => c.name), ['remind', 'recap']);
});
