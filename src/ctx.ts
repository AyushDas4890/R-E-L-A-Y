import { createContext, useContext } from 'react';
import type { HuddleCalls } from './huddle-call.ts';
import type { Analytics, ClientEvent, ServerEvent, Snapshot } from './types.ts';

export interface RelayCtx {
  snap: Snapshot;
  send: (ev: ClientEvent) => void;
  typing: Record<string, Record<string, number>>;
  openThread: (id: string | null) => void;
  openChannel: (id: string) => void;
  analytics: Analytics | null;
  calls: HuddleCalls;
  // False while the connection is down: typed text is kept until it is back.
  online: boolean;
  // Goes up when the workspace was loaded again after a dropped connection.
  epoch: number;
  // Events for the open page (see PAGE_DOC_EVENTS in store.ts).
  listen: (fn: (ev: ServerEvent) => void) => () => void;
}

export const Ctx = createContext<RelayCtx | null>(null);

export function useRelayCtx(): RelayCtx {
  const value = useContext(Ctx);
  if (!value) throw new Error('useRelayCtx outside provider');
  return value;
}
