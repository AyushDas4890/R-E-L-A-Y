import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allDone, factsFor, onboardingSteps } from './onboarding.ts';
import type { Channel, User } from '../src/types.ts';

const u = (id: string, over: Partial<User> = {}): User => ({ id, name: id, color: '#000', title: '', status: { emoji: '', text: '' }, ...over });
const ch = (id: string, members: string[], kind: Channel['kind'] = 'public'): Channel => ({ id, name: id, topic: '', kind, members, createdAt: 0 });
const db = (over: Partial<{ users: Record<string, User>; channels: Record<string, Channel>; messages: { userId: string; channelId: string }[] }> = {}) => ({
  users: { ann: u('ann') },
  channels: { general: ch('general', ['ann']), random: ch('random', ['ann']) },
  messages: [] as { userId: string; channelId: string }[],
  settings: { defaultChannels: ['general', 'random'] },
  ...over,
});

test('a fresh member has only the workspace step done', () => {
  const steps = onboardingSteps([factsFor('ann', db(), [])], false);
  assert.deepEqual(steps, { workspace: true, profile: false, teammate: false, space: false, message: false });
  assert.equal(allDone(steps), false);
});

test('each step follows what the person did, in any of their workspaces', () => {
  const busy = db({
    users: { ann: u('ann', { title: 'Designer' }) },
    channels: { general: ch('general', ['ann']), design: ch('design', ['ann']), dm: ch('dm-ann-bob', ['ann', 'bob'], 'dm') },
    messages: [{ userId: 'ann', channelId: 'dm' }],
  });
  const steps = onboardingSteps([factsFor('ann', db(), []), factsFor('ann', busy, [])], false);
  assert.ok(allDone(steps));
  // A DM is no space; a teamspace membership is.
  const dmOnly = db({ channels: { general: ch('general', ['ann']), dm: ch('dm-ann-bob', ['ann', 'bob'], 'dm') } });
  assert.equal(factsFor('ann', dmOnly, []).space, false);
  assert.equal(factsFor('ann', dmOnly, [{ id: 's', name: 's', icon: '', description: '', kind: 'open', members: { ann: 'member' } }]).space, true);
  assert.equal(factsFor('ann', db({ users: { ann: u('ann', { avatarUrl: 'https://x/a.png' }) } }), []).profile, true);
});

test('not a member, or no longer one, counts for nothing', () => {
  assert.deepEqual(factsFor('bob', db(), []), { member: false, profile: false, space: false, message: false, direct: false });
  assert.equal(factsFor('ann', db({ users: { ann: u('ann', { inactive: true, title: 'x' }) } }), []).member, false);
  assert.deepEqual(onboardingSteps([], false), { workspace: false, profile: false, teammate: false, space: false, message: false });
});
