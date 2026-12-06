// What the UI offers next to a person, by connection state. The server decides (server/connections.ts mayDM);
// this only picks the button: Message, Connect, Accept, or a disabled Requested.
import type { ConnectionsState } from './types.ts';

export type PersonAction = { kind: 'message' } | { kind: 'connect' } | { kind: 'accept'; requestId: string } | { kind: 'requested' } | { kind: 'blocked' };

export const BOT = 'relaybot';

export function personAction(state: ConnectionsState | null, me: string, userId: string): PersonAction {
  if (userId === me || userId === BOT) return { kind: 'message' };
  if (!state) return { kind: 'connect' };
  if (state.blocked.some((p) => p.id === userId)) return { kind: 'blocked' };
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
