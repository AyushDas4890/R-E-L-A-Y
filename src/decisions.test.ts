import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanDecisions, decisionOverdue, entryText, mayChange, passesDecision, type Decision } from './decisions.ts';

const base = (over: Partial<Decision> = {}): Decision => ({
  id: 'd1', title: 'Ship on Friday', detail: '', channelId: 'general', status: 'open', createdBy: 'ann', createdAt: 1, updatedAt: 1,
  history: [{ kind: 'made', at: 1, by: 'ann' }], ...over,
});

test('who may change a decision: its recorder, its owner, admins', () => {
  const d = base({ owner: 'dan' });
  assert.equal(mayChange(d, 'ann', false), true);
  assert.equal(mayChange(d, 'dan', false), true);
  assert.equal(mayChange(d, 'sam', false), false);
  assert.equal(mayChange(d, 'sam', true), true);
});

test('filters: open, mine, overdue, done', () => {
  const today = '2026-12-08';
  const open = base({ owner: 'dan', due: '2026-12-01' });
  const later = base({ id: 'd2', owner: 'ann', due: '2026-12-20' });
  const done = base({ id: 'd3', status: 'done', due: '2026-12-01' });
  const dropped = base({ id: 'd4', status: 'dropped' });
  const pick = (f: Parameters<typeof passesDecision>[0]) => [open, later, done, dropped].filter((d) => passesDecision(f, d, 'dan', today)).map((d) => d.id);
  assert.deepEqual(pick('open'), ['d1', 'd2']);
  assert.deepEqual(pick('mine'), ['d1']);
  assert.deepEqual(pick('overdue'), ['d1']);
  assert.deepEqual(pick('done'), ['d3', 'd4']);
  assert.equal(pick('all').length, 4);
  assert.equal(decisionOverdue(done, today), false, 'a done decision is never overdue');
});

test('stored decisions are cleaned', () => {
  const out = cleanDecisions([
    base({ due: 'soon', status: 'weird' as never, itemId: '__proto__' }),
    { id: '__proto__', title: 'x', channelId: 'general' },
    { id: 'ok', title: '   ', channelId: 'general' },
    { id: 'nochan', title: 'x' },
    null,
  ]);
  assert.equal(out.length, 1);
  assert.equal(out[0].due, undefined);
  assert.equal(out[0].status, 'open');
  assert.equal(out[0].itemId, undefined);
  assert.deepEqual(cleanDecisions('nope'), []);
});

test('history reads as sentences', () => {
  const name = (id: string) => ({ ann: 'Ann', dan: 'Dan' })[id] ?? 'Someone';
  assert.equal(entryText({ kind: 'owner', to: 'dan', at: 1, by: 'ann' }, name), 'Ann made Dan the owner');
  assert.equal(entryText({ kind: 'status', status: 'dropped', note: 'No budget', at: 1, by: 'dan' }, name), 'Dan dropped it: “No budget”');
  assert.equal(entryText({ kind: 'implemented', at: 1, by: 'dan' }, name), 'Its pipeline item finished, so it’s done');
});
