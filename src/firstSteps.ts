// The short guide someone new sees in #general: what to try first, and which of it is done. Read from what the tab
// already has, so a step is ticked the moment it happens.
import type { Snapshot } from './types.ts';

export type StepId = 'message' | 'profile' | 'teammate' | 'invite' | 'channel' | 'alerts';
export interface Step { id: StepId; label: string; action: string; done: boolean }

export function firstSteps(snap: Pick<Snapshot, 'me' | 'users' | 'channels' | 'messages' | 'settings' | 'teamspaces'>, alerts: 'on' | 'off' | 'unavailable'): Step[] {
  const me = snap.users[snap.me];
  const others = Object.values(snap.users).some((u) => u.id !== snap.me && !u.bot && !u.inactive);
  const mine = snap.messages.filter((m) => m.userId === snap.me && !m.system);
  const toPerson = (channelId: string) => { const c = snap.channels[channelId]; return c?.kind === 'dm' && c.members.some((id) => id !== snap.me && !snap.users[id]?.bot); };
  const defaults = new Set(snap.settings.defaultChannels);
  return [
    { id: 'message', label: 'Say hello in #general', action: 'Write a message', done: mine.length > 0 },
    { id: 'profile', label: 'Add a photo or what you do', action: 'Open profile', done: !!(me?.title.trim() || me?.avatarUrl || me?.photo) },
    // Alone in a new workspace, there is nobody to write to yet.
    others ? { id: 'teammate', label: 'Message a teammate', action: 'See people', done: mine.some((m) => toPerson(m.channelId)) }
      : { id: 'invite', label: 'Invite your team', action: 'Invite people', done: false },
    { id: 'channel', label: 'Join one more channel', action: 'Browse channels', done: Object.values(snap.channels).some((c) => c.kind !== 'dm' && !defaults.has(c.id) && c.members.includes(snap.me)) || snap.teamspaces.some((s) => Object.hasOwn(s.members, snap.me)) },
    ...(alerts === 'unavailable' ? [] : [{ id: 'alerts' as const, label: 'Hear about messages when Relay is closed', action: 'Turn on', done: alerts === 'on' }]),
  ];
}
