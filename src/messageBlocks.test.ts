import test from 'node:test';
import assert from 'node:assert/strict';
import { messageBlocks } from './messageBlocks.ts';

test('plain text stays one run of lines, blank lines included', () => {
  assert.deepEqual(messageBlocks('a\n\nb'), [{ kind: 'lines', lines: ['a', '', 'b'] }]);
  assert.deepEqual(messageBlocks(''), [{ kind: 'lines', lines: [''] }]);
});
test('a fence language is a label, not the first line of code', () => {
  assert.deepEqual(messageBlocks('Fix:\n```ts\nconst a = 1;\n```\nNeeds one reviewer.'), [
    { kind: 'lines', lines: ['Fix:'] },
    { kind: 'code', lang: 'ts', code: 'const a = 1;' },
    { kind: 'lines', lines: ['Needs one reviewer.'] },
  ]);
});
test('code without a language keeps every line', () => {
  assert.deepEqual(messageBlocks('```\nlet x\n  y\n```'), [{ kind: 'code', lang: '', code: 'let x\n  y' }]);
  assert.deepEqual(messageBlocks('```npm run build```'), [{ kind: 'code', lang: '', code: 'npm run build' }]);
  assert.deepEqual(messageBlocks('```const a = 1;\nconst b = 2;```'), [{ kind: 'code', lang: '', code: 'const a = 1;\nconst b = 2;' }]);
});
test('a single word in a fence is the code itself', () => {
  assert.deepEqual(messageBlocks('```\nhello\n```'), [{ kind: 'code', lang: '', code: 'hello' }]);
  assert.deepEqual(messageBlocks('```hello\n```'), [{ kind: 'code', lang: '', code: 'hello' }]);
});
test('indentation and blank lines inside code survive', () => {
  assert.deepEqual(messageBlocks('```py\n  a\n\n  b\n```')[0], { kind: 'code', lang: 'py', code: '  a\n\n  b' });
});
test('an unclosed fence runs to the end', () => {
  assert.deepEqual(messageBlocks('look\n```\ncode'), [{ kind: 'lines', lines: ['look'] }, { kind: 'code', lang: '', code: 'code' }]);
});
test('a dash or star list becomes a list after its heading line', () => {
  assert.deepEqual(messageBlocks('QA status:\n- Sign-in\n* Billing\nDone'), [
    { kind: 'lines', lines: ['QA status:'] },
    { kind: 'list', items: [{ text: 'Sign-in', depth: 0 }, { text: 'Billing', depth: 0 }] },
    { kind: 'lines', lines: ['Done'] },
  ]);
});
test('numbered lists keep the numbers that were typed', () => {
  assert.deepEqual(messageBlocks('3. c\n\n5. e'), [{ kind: 'list', items: [{ text: 'c', depth: 0, num: 3 }, { text: 'e', depth: 0, num: 5 }] }]);
});
test('indented items are nested, at most three deep', () => {
  assert.deepEqual(messageBlocks('- a\n  - b\n        - c').map((b) => b.kind === 'list' && b.items.map((i) => i.depth)), [[0, 1, 3]]);
});
test('things that only look like lists stay text', () => {
  for (const line of ['-5 degrees', '**bold** start', '2026. A good year', '1.5 hours', '-', '- ', '--- ', '*emphasis*']) {
    assert.deepEqual(messageBlocks(line), [{ kind: 'lines', lines: [line] }], line);
  }
});
test('list marks inside code are left alone', () => {
  assert.deepEqual(messageBlocks('```\n- a\n1. b\n```'), [{ kind: 'code', lang: '', code: '- a\n1. b' }]);
});
test('markup is carried as text, never interpreted here', () => {
  assert.deepEqual(messageBlocks('- <img src=x onerror=alert(1)> <@u1>'), [{ kind: 'list', items: [{ text: '<img src=x onerror=alert(1)> <@u1>', depth: 0 }] }]);
});
test('quoted lines in a row are one quote', () => {
  assert.deepEqual(messageBlocks('> a\n>\n> b\n\nok'), [{ kind: 'quote', lines: ['a', '', 'b'] }, { kind: 'lines', lines: ['ok'] }]);
});
