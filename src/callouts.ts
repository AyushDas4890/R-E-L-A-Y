// @channel and @here. Stored as <!channel> and <!here>, so nobody can call everyone by typing words that look like it,
// and the bot quoting a message never calls them again (the server writes these only for people who may).
import type { Channel, Message, UserGroup } from './types.ts';
import { mentionsUser } from './premium.ts';

export type CallOut = 'channel' | 'here';
export const CALL_OUT = /<!(channel|here)>/g;
// From this many people on, the composer asks before it calls everyone.
export const CONFIRM_FROM = 6;

export const plainCallOuts = (text: string): string => text.replace(CALL_OUT, '@$1');
export const callOutIn = (text: string): CallOut | null => (text.includes('<!channel>') ? 'channel' : text.includes('<!here>') ? 'here' : null);

/** Whether a message is for this person: by name, through a group, or because everyone in the channel was called. */
export function isFor(m: Pick<Message, 'text' | 'here'>, ch: Channel | undefined, userId: string, groups: UserGroup[]): boolean {
  if (mentionsUser(m.text, userId, groups)) return true;
  if (!ch?.members.includes(userId)) return false;
  return m.text.includes('<!channel>') || (m.text.includes('<!here>') && !!m.here?.includes(userId));
}
