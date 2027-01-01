import { test } from 'node:test';
import assert from 'node:assert/strict';
import { firstSteps } from './firstSteps.ts';
import type { Channel, Message, Snapshot, User } from './types.ts';

const user = (id: string, over: Partial<User> = {}): User => ({ id, name: id, color: '', title: '', status: { emoji: '', text: '' }, ...over });
const ch = (id: string, members: string[], kind: Channel['kind'] = 'public'): Channel => ({ id, name: id, topic: '', kind, members, createdAt: 0 });
const snap = (over: Partial<Snapshot> = {}) => ({
  me: 'ann', users: { ann: user('ann'), ben: user('ben'), relaybot: user('relaybot', { bot: true }) }, messages: [], teamspaces: [], settings: { defaultChannels: ['general'] },
  channels: { general: ch('general', ['ann', 'ben']) }, ...over,
}) as unknown as Snapshot;
const open = (s: Snapshot, alerts: 'on' | 'off' | 'unavailable' = 'off') => firstSteps(s, alerts).filter((x) => !x.done).map((x) => x.id);

test('each step is ticked by doing it', () => {
  assert.deepEqual(open(snap()), ['message', 'profile', 'teammate', 'channel', 'alerts']);
  const msg = (channelId: string) => ({ id: channelId, userId: 'ann', channelId, text: 'hi', ts: 1, reactions: {} }) as Message;
  assert.deepEqual(open(snap({ messages: [msg('general')] }), 'on'), ['profile', 'teammate', 'channel']);
  const busy = snap({
    users: { ann: user('ann', { title: 'PM' }), ben: user('ben') }, messages: [msg('general'), msg('dm')],
    channels: { general: ch('general', ['ann']), dm: ch('dm', ['ann', 'ben'], 'dm'), design: ch('design', ['ann']) },
  });
  assert.deepEqual(open(busy, 'on'), []);
  const bot = snap({ messages: [msg('dm')], channels: { general: ch('general', ['ann']), dm: ch('dm', ['ann', 'relaybot'], 'dm') } });
  assert.ok(open(bot).includes('teammate'), 'writing to Relay Bot is not writing to a teammate');
});

test('someone alone is asked to invite people, and alerts are left out where they can’t work', () => {
  const alone = snap({ users: { ann: user('ann'), gone: user('gone', { inactive: true }) } });
  assert.deepEqual(open(alone, 'unavailable'), ['message', 'profile', 'invite', 'channel']);
});
