import { test } from 'node:test';
import assert from 'node:assert/strict';
import { safeTest } from './safeRegex.ts';

test('agrees with the built-in engine on ordinary patterns', () => {
  const texts = ['', 'a', 'aa', 'ab', 'abc', 'ba', 'aab', 'bbb', 'a b', 'foo-bar', 'x1y22', 'INV-2024', 'line\nbreak', 'a.b', '{2}', '_a9 ', 'é', 'aabbaabb'];
  const patterns = [
    'a', '^a', 'b$', '^$', '^ab?$', 'a*b', 'a+b', '^a{2}$', 'a{1,2}b', 'b{2,}', '(ab)+', '^(a|b)+$', '(?:ab|ba)', 'a|^b', '[ab]c', '[^a]', '[a-c]+$', '\\d+', '\\D', '^\\w+$',
    '\\s', '\\S\\s\\S', '\\bbar\\b', '\\Bb', '.', '^.+$', 'a\\.b', '[\\d-]+', '[-a]', '\\x61', '\\u0062', '^[A-Z]{3}-\\d{4}$', '(a*)*b', '(a*)+$', '^(aa|bb)*$', 'a??b', '{x}', 'a{,2}', '()', '[]a]',
  ];
  for (const p of patterns) {
    const re = new RegExp(p);
    for (const t of texts) assert.equal(safeTest(p, t), re.test(t), `/${p}/ on ${JSON.stringify(t)}`);
  }
});

test('agrees with the built-in engine on thousands of random small patterns', () => {
  let seed = 7;
  const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
  const gen = (d: number): string => {
    const k = rnd(d > 0 ? 9 : 4);
    if (k < 3) return 'abc'[k];
    if (k === 3) return ['.', '[ab]', '[^a]', '\\w'][rnd(4)];
    if (k < 6) return gen(d - 1) + gen(d - 1);
    if (k === 6) return `(${gen(d - 1)}|${gen(d - 1)})`;
    return `(${gen(d - 1)})${['*', '+', '?', '{1,2}', '{2}'][rnd(5)]}`;
  };
  for (let n = 0; n < 4000; n++) {
    const p = `${rnd(2) ? '^' : ''}${gen(3)}${rnd(2) ? '$' : ''}`;
    const re = new RegExp(p);
    const t = Array.from({ length: rnd(8) }, () => 'abcd'[rnd(4)]).join('');
    assert.equal(safeTest(p, t), re.test(t), `/${p}/ on ${t}`);
  }
});

test('patterns that hang the built-in engine finish at once', () => {
  const started = performance.now();
  for (const p of ['^(a+)+$', '(a*)*$b', '^(a|a)*$', '(.*)*x$', '(x+x+)+y']) safeTest(p, `${'a'.repeat(2500)}${'x'.repeat(2499)}!`);
  assert.ok(performance.now() - started < 2000);
});

test('what it cannot match is refused, not guessed', () => {
  for (const p of ['(?=a)', '(?<!a)b', '(a)\\1', '\\p{L}', '(', 'a)', '[a', '*a', '{2}', 'a**', '[b-a]', 'a{2,1}', 'a{5000}', '((a{100}){100})', 'x'.repeat(300)]) {
    assert.throws(() => safeTest(p, 'a'), Error, p);
  }
});

test('the caller can stop an expensive run', () => {
  let left = 1000;
  assert.throws(() => safeTest('(a|b|c)*d', 'a'.repeat(5000), (n) => { left -= n; if (left < 0) throw new Error('enough'); }), /enough/);
});
