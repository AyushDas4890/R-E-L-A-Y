// What the UI offers next to a person, by connection state. The server decides (server/connections.ts mayDM);
// this only picks the button: Message, Connect, Accept, or a disabled Requested.
import type { Channel, ConnectionsState, User } from './types.ts';

export type PersonAction = { kind: 'message' } | { kind: 'connect' } | { kind: 'accept'; requestId: string } | { kind: 'requested' } | { kind: 'blocked' };

export const BOT = 'relaybot';

// People who may message each other without asking first: everyone in the same workspace. A guest sees only the
// channels they were added to, so for them it is the people in those.
export function teammates(a: User | undefined, b: User | undefined, channels: Record<string, Channel>): boolean {
  if (!a || !b || a.inactive || b.inactive || a.bot || b.bot) return false;
  if (a.role !== 'guest' && b.role !== 'guest') return true;
  return Object.values(channels).some((c) => c.kind !== 'dm' && c.members.includes(a.id) && c.members.includes(b.id));
}

export function personAction(state: ConnectionsState | null, me: string, userId: string, sameTeam = false): PersonAction {
  if (userId === me || userId === BOT) return { kind: 'message' };
  if (state?.blocked.some((p) => p.id === userId)) return { kind: 'blocked' };
  if (sameTeam) return { kind: 'message' };
  if (!state) return { kind: 'connect' };
  if (state.connected.some((p) => p.id === userId)) return { kind: 'message' };
  const incoming = state.incoming.find((r) => r.person.id === userId);
  if (incoming) return { kind: 'accept', requestId: incoming.id };
  if (state.outgoing.some((r) => r.person.id === userId)) return { kind: 'requested' };
  return { kind: 'connect' };
}

export const ACTION_LABEL: Record<PersonAction['kind'], string> = { message: 'Message', connect: 'Connect', accept: 'Accept request', requested: 'Requested', blocked: 'Blocked' };

// A pasted invite: the whole link (…?invite=CODE) or just the code. Anything else gives ''.
export function inviteCodeFrom(text: string): string {
  const t = text.trim();
  if (!t) return '';
  const fromLink = /[?&]invite=([^&#\s]+)/.exec(t);
  const code = fromLink ? decodeURIComponent(fromLink[1]) : t;
  return /^[\w-]{4,64}$/.test(code) ? code : '';
}
