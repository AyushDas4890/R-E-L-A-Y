import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Decision } from './decisions.ts';
import type { Pipeline, WorkItem } from './pipelines.ts';
import type { Message } from './types.ts';
import { findDecisions, findFiles, findItems, messageMatches } from './findWork.ts';

const msg = (id: string, text: string, ts: number, over: Partial<Message> = {}): Message => ({ id, channelId: 'general', userId: 'ann', text, ts, reactions: {}, ...over });
const pipeline = (id: string, archived = false): Pipeline => ({ id, name: id, description: '', createdBy: 'x', createdAt: 0, archived, stages: [{ id: 's', name: 'S', team: { kind: 'group', id: 'g' }, checklist: [] }, { id: 't', name: 'T', team: { kind: 'group', id: 'g' }, checklist: [] }] });
const item = (id: string, over: Partial<WorkItem> = {}): WorkItem => ({ id, pipelineId: 'p', title: id, notes: '', stageId: 's', state: 'active', checks: {}, files: [], links: [], comments: [], timeline: [], createdBy: 'x', createdAt: 0, updatedAt: 0, ...over });

test('messages match on their text or an attached file’s name, never system notes or bot updates', () => {
  assert.equal(messageMatches(msg('a', 'The Budget is final', 1), 'budget'), true);
  assert.equal(messageMatches(msg('b', 'see attached', 1, { files: [{ name: 'Q3-budget.xlsx', type: 'x', size: 1 }] }), 'budget'), true);
  assert.equal(messageMatches(msg('c', 'budget', 1, { system: true }), 'budget'), false);
  assert.equal(messageMatches(msg('d', '**Decision: Budget**', 1, { userId: 'relaybot', decision: 'x' }), 'budget'), false);
});

test('decisions and items: open ones first, archived pipelines left out', () => {
  const d = (id: string, status: Decision['status'], updatedAt: number): Decision => ({ id, title: `Budget ${id}`, detail: '', channelId: 'general', status, createdBy: 'x', createdAt: 0, updatedAt, history: [] });
  assert.deepEqual(findDecisions([d('a', 'done', 9), d('b', 'open', 1), d('c', 'open', 5)], 'budget').map((x) => x.id), ['c', 'b', 'a']);
  const state = { pipelines: [pipeline('p'), pipeline('old', true)], items: [item('budget done', { state: 'done', updatedAt: 9 }), item('x', { notes: 'about the budget', updatedAt: 1 }), item('budget old', { pipelineId: 'old' })], waiting: 0 };
  assert.deepEqual(findItems(state, 'budget').map((i) => i.id), ['x', 'budget done']);
});

test('files from messages and pipeline items, newest first', () => {
  const v = (at: number) => ({ name: 'Budget.pdf', type: 'application/pdf', size: 10, by: 'x', at });
  const state = { pipelines: [pipeline('p')], items: [item('door', { files: [{ id: 'f1', name: 'Budget.pdf', stageId: 's', versions: [v(5), v(8)] }] })], waiting: 0 };
  const messages = [msg('m', 'here', 7, { files: [{ name: 'budget-notes.txt', type: 'text/plain', size: 3 }] }), msg('n', 'no file', 9)];
  const hits = findFiles(messages, state, 'budget');
  assert.deepEqual(hits.map((h) => [h.name, h.where.kind, h.at]), [['Budget.pdf', 'item', 8], ['budget-notes.txt', 'message', 7]]);
  // The same message listed twice (loaded and from the server) shows once.
  assert.equal(findFiles([messages[0], messages[0]], state, 'notes').length, 1);
});
