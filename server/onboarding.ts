// The Home checklist for someone new (docs/specs/2026-12-teams-connections-roles.md, section 2). Each step is
// read from data that already exists, so nothing is stored per step: only `onboarded` once it is all done.
import type { Channel, OnboardingSteps, Teamspace, User } from '../src/types.ts';

export interface WorkspaceFacts { member: boolean; profile: boolean; space: boolean; message: boolean; direct: boolean }

interface Doc {
  users: Record<string, User>;
  channels: Record<string, Channel>;
  messages: { userId: string; channelId: string }[];
  settings: { defaultChannels: string[] };
}

const toPerson = (db: Doc, channelId: string, userId: string): boolean => {
  const ch = Object.hasOwn(db.channels, channelId) ? db.channels[channelId] : undefined;
  return ch?.kind === 'dm' && ch.members.some((id) => id !== userId && !db.users[id]?.bot);
};

// One workspace's part: in it, a title or picture set, in a teamspace or a channel beyond the ones everyone
// starts in, a message written, and one to a colleague directly.
export function factsFor(userId: string, db: Doc, spaces: Teamspace[]): WorkspaceFacts {
  const user = Object.hasOwn(db.users, userId) ? db.users[userId] : undefined;
  if (!user || user.inactive) return { member: false, profile: false, space: false, message: false, direct: false };
  const defaults = new Set(db.settings.defaultChannels);
  return {
    member: true,
    profile: !!user.title.trim() || !!user.avatarUrl || !!user.photo,
    space: spaces.some((s) => Object.hasOwn(s.members, userId)) || Object.values(db.channels).some((c) => c.kind !== 'dm' && !defaults.has(c.id) && c.members.includes(userId)),
    message: db.messages.some((m) => m.userId === userId),
    direct: db.messages.some((m) => m.userId === userId && toPerson(db, m.channelId, userId)),
  };
}

export function onboardingSteps(facts: WorkspaceFacts[], hasConnection: boolean): OnboardingSteps {
  const any = (k: keyof WorkspaceFacts) => facts.some((f) => f[k]);
  return { workspace: any('member'), profile: any('profile'), teammate: hasConnection || any('direct'), space: any('space'), message: any('message') };
}

export const allDone = (s: OnboardingSteps): boolean => Object.values(s).every(Boolean);
