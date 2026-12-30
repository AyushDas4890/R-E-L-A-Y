import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applySession, emptySession, forgetInSession, readSpot, sessionFor, spotAnchor, timerLeft, type SessionActor } from './boardSession.ts';

const on = new Set(['a', 'b']);
const as = (userId: string, over: Partial<SessionActor> = {}): SessionActor => ({ userId, now: 1000, canEdit: true, newId: () => 'v1', exists: (id, page) => on.has(id) && (page === undefined || page === 'p1'), hasPage: (p) => p === 'p1', ...over });

test('a reaction is on until the same person presses it again, on shapes that are there', () => {
  const s = emptySession();
  assert.equal(applySession(s, { op: 'react', shape: 'a', emoji: '👍' }, as('ann')), true);
  applySession(s, { op: 'react', shape: 'a', emoji: '👍' }, as('dan'));
  assert.deepEqual(s.reactions, { a: { '👍': ['ann', 'dan'] } });
  applySession(s, { op: 'react', shape: 'a', emoji: '👍' }, as('ann'));
  applySession(s, { op: 'react', shape: 'a', emoji: '👍' }, as('dan'));
  assert.deepEqual(s.reactions, {});
  assert.equal(applySession(s, { op: 'react', shape: 'gone', emoji: '👍' }, as('ann')), false);
  assert.equal(applySession(s, { op: 'react', shape: 'a', emoji: '__proto__' }, as('ann')), false);
});

test('the timer starts, waits, goes on and takes more time; only editors run it', () => {
  const s = emptySession();
  assert.match(String(applySession(s, { op: 'timer', do: 'start', seconds: 60 }, as('ann', { canEdit: false }))), /can edit/);
  applySession(s, { op: 'timer', do: 'start', seconds: 60 }, as('ann'));
  assert.equal(timerLeft(s.timer!, 21_000), 40_000);
  applySession(s, { op: 'timer', do: 'pause' }, as('ann', { now: 21_000 }));
  assert.equal(timerLeft(s.timer!, 900_000), 40_000, 'waiting: time stands still');
  applySession(s, { op: 'timer', do: 'add', seconds: 60 }, as('ann', { now: 900_000 }));
  applySession(s, { op: 'timer', do: 'resume' }, as('ann', { now: 900_000 }));
  assert.deepEqual([timerLeft(s.timer!, 900_000), s.timer!.total], [100_000, 100_000]);
  assert.equal(timerLeft(s.timer!, 9_000_000), 0);
  assert.equal(applySession(s, { op: 'timer', do: 'pause' }, as('ann', { now: 9_000_000 })), false, 'it is over');
  applySession(s, { op: 'timer', do: 'stop' }, as('ann'));
  assert.equal(s.timer, undefined);
  applySession(s, { op: 'timer', do: 'start', seconds: 1e12 }, as('ann'));
  assert.equal(s.timer!.total, 4 * 60 * 60 * 1000);
});

test('a vote: so many dots each, hidden from others until it ends', () => {
  const s = emptySession();
  assert.match(String(applySession(s, { op: 'vote', do: 'start', question: 'Which?', each: 2, page: 'p1' }, as('vic', { canEdit: false }))), /can edit/);
  assert.equal(applySession(s, { op: 'vote', do: 'start', question: 'Which?', each: 2, page: 'nope' }, as('ann')), false);
  applySession(s, { op: 'vote', do: 'start', question: ' Which? ', each: 2, page: 'p1' }, as('ann'));
  assert.match(String(applySession(s, { op: 'vote', do: 'start', question: '', each: 1, page: 'p1' }, as('dan'))), /already running/);
  const vic = as('vic', { canEdit: false });
  applySession(s, { op: 'vote', do: 'cast', shape: 'a' }, vic);
  applySession(s, { op: 'vote', do: 'cast', shape: 'a' }, vic);
  assert.match(String(applySession(s, { op: 'vote', do: 'cast', shape: 'b' }, vic)), /all 2/);
  applySession(s, { op: 'vote', do: 'cast', shape: 'b' }, as('ann'));
  const seen = sessionFor(s, 'ann').vote!;
  assert.deepEqual([seen.question, seen.mine, seen.voters, seen.counts, seen.open], ['Which?', ['b'], 2, undefined, true]);
  assert.ok(!JSON.stringify(sessionFor(s, 'ann')).includes('vic'));
  applySession(s, { op: 'vote', do: 'take', shape: 'a' }, vic);
  applySession(s, { op: 'vote', do: 'end' }, as('ann'));
  assert.equal(applySession(s, { op: 'vote', do: 'cast', shape: 'b' }, vic), false, 'it has ended');
  assert.deepEqual(sessionFor(s, 'dan').vote!.counts, { a: 1, b: 1 });
});

test('dots on something deleted come back', () => {
  const s = emptySession();
  applySession(s, { op: 'vote', do: 'start', question: '', each: 1, page: 'p1' }, as('ann'));
  applySession(s, { op: 'vote', do: 'cast', shape: 'a' }, as('ann'));
  const gone = as('ann', { exists: (id) => id === 'b' });
  assert.equal(applySession(s, { op: 'vote', do: 'cast', shape: 'b' }, gone), true);
  assert.deepEqual(sessionFor(s, 'ann').vote!.mine, ['b']);
});

test('a deleted account takes its reactions and votes along', () => {
  const s = emptySession();
  applySession(s, { op: 'react', shape: 'a', emoji: '👍' }, as('ann'));
  applySession(s, { op: 'vote', do: 'start', question: '', each: 1, page: 'p1' }, as('ann'));
  applySession(s, { op: 'vote', do: 'cast', shape: 'a' }, as('ann'));
  forgetInSession(s, 'ann', 'ghost');
  assert.deepEqual([s.reactions, s.vote!.ballots, s.vote!.by], [{}, {}, 'ghost']);
});

test('a comment’s spot reads back, and a shape’s id is not a spot', () => {
  const page = '0b0e8a52-9d1f-4c52-9d0e-8f3f0f5a1b2c';
  const a = spotAnchor(page, -999_999.6, 1_000_000);
  assert.ok(a.length <= 64);
  assert.deepEqual(readSpot(a), { page, x: -1_000_000, y: 1_000_000 });
  assert.equal(readSpot(page), null);
  assert.equal(readSpot(undefined), null);
});
