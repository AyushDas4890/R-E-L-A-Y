import { test } from 'node:test';
import assert from 'node:assert/strict';
import { localStamp, sourceItems } from './calendarSources.ts';
import type { Channel } from './types.ts';
import type { PipelineState } from './pipelines.ts';

const channel = (id: string, kind: Channel['kind'], members: string[], name = id) => ({ id, kind, members, name }) as Channel;

test('localStamp writes a moment in local time, to the minute', () => {
  const at = new Date(2026, 11, 7, 9, 5, 30).getTime();
  assert.equal(localStamp(at), '2026-12-07T09:05');
});

test('reminders, scheduled messages and open due dates become read-only calendar items', () => {
  const at = new Date(2026, 11, 8, 14, 30).getTime();
  const pipelines = {
    pipelines: [{ id: 'p1', name: 'Car line' }, { id: 'p2', name: 'Old line', archived: true }],
    items: [
      { id: 'w1', pipelineId: 'p1', title: 'Door handle', due: '2026-12-10', state: 'active' },
      { id: 'w2', pipelineId: 'p1', title: 'Finished', due: '2026-12-11', state: 'done' },
      { id: 'w3', pipelineId: 'p1', title: 'No date', state: 'active' },
      { id: 'w4', pipelineId: 'p2', title: 'Archived', due: '2026-12-12', state: 'active' },
    ],
    waiting: 0,
  } as unknown as PipelineState;
  const items = sourceItems({
    scheduled: [
      { id: 's1', channelId: 'dm-bot', userId: 'me', text: 'Reminder: stretch', at },
      { id: 's2', channelId: 'gen', userId: 'me', text: 'Standup notes', at },
    ],
    channels: { 'dm-bot': channel('dm-bot', 'dm', ['me', 'relaybot']), gen: channel('gen', 'public', ['me'], 'general') },
    pipelines,
    botId: 'relaybot',
  }, (c) => `#${c.name}`);
  assert.deepEqual(items.map((i) => [i.dbId, i.title, i.start, i.prop, i.canEdit]), [
    ['relay:reminders', 'stretch', '2026-12-08T14:30', 'Reminder', false],
    ['relay:scheduled', 'Standup notes', '2026-12-08T14:30', 'To #general', false],
    ['relay:due', 'Door handle', '2026-12-10', 'Due in Car line', false],
  ]);
  assert.deepEqual(items.map((i) => i.goTo), [{ channel: 'dm-bot' }, { channel: 'gen' }, { pipelineItem: 'w1' }]);
});
