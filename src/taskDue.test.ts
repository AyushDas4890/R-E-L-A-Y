import test from 'node:test';
import assert from 'node:assert/strict';
import { dayOf, dueLabel } from './taskDue.ts';

test('close days are named and past ones are late', () => {
  const at = (due: string) => dueLabel(due, '2026-12-26', 'en-US');
  assert.deepEqual(at('2026-12-26'), { text: 'Today', late: false });
  assert.deepEqual(at('2026-12-27'), { text: 'Tomorrow', late: false });
  assert.deepEqual(at('2026-12-25'), { text: 'Yesterday', late: true });
  assert.deepEqual(at('2026-12-31'), { text: 'Dec 31', late: false });
  assert.deepEqual(at('2026-11-02'), { text: 'Nov 2', late: true });
  assert.deepEqual(at('2027-01-04'), { text: 'Jan 4, 2027', late: false });
});
test('no date or a broken one has no label', () => {
  assert.deepEqual(dueLabel('', '2026-12-26'), { text: '', late: false });
  assert.deepEqual(dueLabel('soon', '2026-12-26'), { text: '', late: false });
});
test('today is the local calendar day', () => {
  assert.equal(dayOf(new Date(2026, 0, 5, 23, 59)), '2026-01-05');
});
