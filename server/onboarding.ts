// The Home checklist for someone new (docs/specs/2026-12-teams-connections-roles.md, section 2). Each step is
// read from data that already exists, so nothing is stored per step: only `onboarded` once it is all done.
import type { Channel, OnboardingSteps, Teamspace, User } from '../src/types.ts';

export interface WorkspaceFacts { member: boolean; profile: boolean; space: boolean; message: boolean }

interface Doc {
  users: Record<string, User>;
  channels: Record<string, Channel>;
  messages: { userId: string }[];
  settings: { defaultChannels: string[] };
}

// One workspace's part: in it, a title or picture set, in a teamspace or a channel beyond the ones everyone
// starts in, and a message written.
export function factsFor(userId: string, db: Doc, spaces: Teamspace[]): WorkspaceFacts {
  const user = Object.hasOwn(db.users, userId) ? db.users[userId] : undefined;
  if (!user || user.inactive) return { member: false, profile: false, space: false, message: false };
  const defaults = new Set(db.settings.defaultChannels);
  return {
    member: true,
    profile: !!user.title.trim() || !!user.avatarUrl || !!user.photo,
    space: spaces.some((s) => Object.hasOwn(s.members, userId)) || Object.values(db.channels).some((c) => c.kind !== 'dm' && !defaults.has(c.id) && c.members.includes(userId)),
    message: db.messages.some((m) => m.userId === userId),
  };
}

export function onboardingSteps(facts: WorkspaceFacts[], hasConnection: boolean): OnboardingSteps {
  const any = (k: keyof WorkspaceFacts) => facts.some((f) => f[k]);
  return { workspace: any('member'), profile: any('profile'), connection: hasConnection, space: any('space'), message: any('message') };
}

export const allDone = (s: OnboardingSteps): boolean => Object.values(s).every(Boolean);
