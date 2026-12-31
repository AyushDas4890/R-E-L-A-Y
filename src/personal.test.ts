import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clockOptions, DEFAULTS, personal, readPersonal, setPersonal } from './personal.ts';

test('stored settings: unknown values fall back, one by one', () => {
  assert.deepEqual(readPersonal(null), DEFAULTS);
  assert.deepEqual(readPersonal('not json'), DEFAULTS);
  assert.deepEqual(readPersonal('{"clock":"13","textSize":"xl","enterSends":false,"mic":5}'), { ...DEFAULTS, textSize: 'xl', enterSends: false });
});

test('the clock follows the choice', () => {
  const at = new Date(2026, 0, 5, 16, 5);
  const show = () => at.toLocaleTimeString('en-US', clockOptions());
  setPersonal({ clock: '24' });
  assert.equal(show(), '16:05');
  setPersonal({ clock: '12' });
  assert.match(show(), /^4:05\sPM$/);
  setPersonal({ clock: 'auto' });
  assert.equal(personal().clock, 'auto');
});
