import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Decision } from './decisions.ts';
import type { Actor, Pipeline, WorkItem } from './pipelines.ts';
import type { Channel, InboxItem, Message } from './types.ts';
import { needsYou, type NeedsInput } from './needsYou.ts';

const DAY = 86_400_000;
const pipeline: Pipeline = {
  id: 'p', name: 'Car', description: '', createdBy: 'boss', createdAt: 0,
  stages: [{ id: 's1', name: 'Design', team: { kind: 'group', id: 'd' }, checklist: [] }, { id: 's2', name: 'Build', team: { kind: 'group', id: 'b' }, checklist: [] }],
};
const item = (id: string, over: Partial<WorkItem> = {}): WorkItem => ({
  id, pipelineId: 'p', title: id, notes: '', stageId: 's1', state: 'active', checks: {}, files: [], links: [], comments: [], timeline: [],
  createdBy: 'x', createdAt: 0, updatedAt: 0, ...over,
});
const ch = (id: string, kind: Channel['kind'] = 'public'): Channel => ({ id, name: id, topic: '', kind, members: ['me', 'ann'], createdAt: 0 });
const msg = (id: string, channelId: string, text: string, ts: number, over: Partial<Message> = {}): Message => ({ id, channelId, userId: 'ann', text, ts, reactions: {}, ...over });
const me: Actor = { id: 'me', on: (t) => t.id === 'b', manages: false, uploads: true };

function input(over: Partial<NeedsInput> = {}): NeedsInput {
  return {
    me: 'me', today: '1970-01-11', now: 10 * DAY, actor: me, pipelines: { pipelines: [pipeline], items: [], waiting: 0 }, decisions: [], messages: [],
    channels: { general: ch('general'), 'dm-ann-me': ch('dm-ann-me', 'dm'), quiet: ch('quiet') }, groups: [], lastRead: {}, inbox: [], nameOf: (id) => ({ ann: 'Ann', me: 'Me' })[id] ?? 'Someone', ...over,
  };
}

test('what others wait on comes first, then late work, then what to read', () => {
  const items = [
    item('handed', { handoff: { from: 's1', to: 's2', by: 'ann', note: '', at: 9 * DAY } }),
    item('late', { assignee: 'me', due: '1970-01-05' }),
    item('stuck', { assignee: 'me', blocked: { by: 'me', reason: 'Parts', at: 8 * DAY } }),
    item('today', { assignee: 'me', due: '1970-01-11' }),
    item('ready', { assignee: 'me', timeline: [{ kind: 'ready', at: 9.5 * DAY, by: 'ann' }] }),
    item('not mine', { assignee: 'ann', due: '1970-01-01' }),
    item('finished', { assignee: 'me', due: '1970-01-01', state: 'done' }),
  ];
  const decisions: Decision[] = [
    { id: 'd1', title: 'Pick a vendor', detail: '', channelId: 'general', owner: 'me', due: '1970-01-09', status: 'open', createdBy: 'ann', createdAt: 0, updatedAt: 0, history: [] },
    { id: 'd2', title: 'Later', detail: '', channelId: 'general', owner: 'me', due: '1970-02-01', status: 'open', createdBy: 'ann', createdAt: 0, updatedAt: 0, history: [] },
  ];
  const messages = [
    msg('m1', 'general', 'hey <@me> look', 5 * DAY),
    msg('m2', 'general', 'and <@me> again', 6 * DAY),
    msg('m3', 'general', 'just chatter', 7 * DAY),
    msg('m4', 'dm-ann-me', 'ping', 8 * DAY),
    msg('m5', 'quiet', '<@me> old news', 1 * DAY),
    msg('m6', 'general', 'Relay Bot about <@me>', 9 * DAY, { pipelineItem: 'late' }),
  ];
  const inbox: InboxItem[] = [
    { id: 'i1', kind: 'mention', pageId: 'pg', by: 'ann', at: 3 * DAY, text: 'see @[me]' },
    { id: 'i2', kind: 'share', pageId: 'pg', by: 'ann', at: 3 * DAY, text: '' },
    { id: 'i3', kind: 'mention', pageId: 'pg', by: 'ann', at: 3 * DAY, text: '', read: true },
  ];
  const needs = needsYou(input({ pipelines: { pipelines: [pipeline], items, waiting: 1 }, decisions, messages, inbox, lastRead: { quiet: 2 * DAY } }));
  assert.deepEqual(needs.map((n) => n.key), [
    'handoff-handed',
    'overdue-late',
    'decision-d1',
    'blocked-stuck',
    'today-today',
    'ready-ready',
    'dm-dm-ann-me',
    'mention-general',
    'page-i1',
  ]);
  const mention = needs.find((n) => n.key === 'mention-general')!;
  assert.equal(mention.title, 'Ann mentioned you in #general');
  assert.equal(mention.detail, '2 unread · and @Me again');
  assert.deepEqual(mention.target, { kind: 'channel', id: 'general', threadId: undefined });
  assert.equal(needs[0].detail, 'Waiting for your team to accept it into Build (Car)');
  assert.equal(needs.find((n) => n.key === 'page-i1')!.detail, 'see @Me');
});

test('read conversations, archived pipelines and old “ready” news drop out', () => {
  const items = [item('ready', { assignee: 'me', timeline: [{ kind: 'ready', at: 7 * DAY, by: 'ann' }] })];
  const messages = [msg('m1', 'general', '<@me>', 5 * DAY)];
  assert.deepEqual(needsYou(input({ pipelines: { pipelines: [pipeline], items, waiting: 0 }, messages, lastRead: { general: 6 * DAY } })), []);
  const archived = { ...pipeline, archived: true };
  assert.deepEqual(needsYou(input({ pipelines: { pipelines: [archived], items: [item('x', { assignee: 'me', due: '1970-01-01' })], waiting: 0 } })), []);
});
