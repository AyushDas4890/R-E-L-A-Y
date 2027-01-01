import { createContext, useContext } from 'react';
import type { HuddleCalls } from './huddle-call.ts';
import type { InboxTab } from './inboxTabs.ts';
import type { Analytics, ClientEvent, ConnectionsState, Message, ServerEvent, Snapshot } from './types.ts';

export interface RelayCtx {
  snap: Snapshot;
  send: (ev: ClientEvent) => void;
  typing: Record<string, Record<string, number>>;
  openThread: (id: string | null) => void;
  openChannel: (id: string) => void;
  // Goes to a message, wherever it is, and points at it.
  openMessage: (id: string) => void;
  // Opens a thread in the side panel, fetching it first when this tab doesn't have it.
  loadThread: (parentId: string) => void;
  markUnread: (m: Message) => void;
  // Shows a pipeline item's board with its drawer open (from a Relay Bot update about it).
  openPipelineItem: (itemId: string) => void;
  openDecision: (decisionId: string) => void;
  // Opens a DM with someone, or asks to connect first when they aren't someone you may message (src/connect.ts).
  messagePerson: (userId: string) => void;
  // Opens one tab of the Inbox, and how much is new in each.
  showInbox: (tab: InboxTab) => void;
  inboxCounts: Partial<Record<InboxTab, number>>;
  // The tab of the Inbox's own view that is open.
  inboxTab: InboxTab;
  analytics: Analytics | null;
  calls: HuddleCalls;
  // False while the connection is down: typed text is kept until it is back.
  online: boolean;
  // Goes up when the workspace was loaded again after a dropped connection.
  epoch: number;
  // The person's connections, across workspaces: who they may DM (server/connections.ts).
  connections: ConnectionsState | null;
  // Events for the open page (see PAGE_DOC_EVENTS in store.ts).
  listen: (fn: (ev: ServerEvent) => void) => () => void;
}

export const Ctx = createContext<RelayCtx | null>(null);

export function useRelayCtx(): RelayCtx {
  const value = useContext(Ctx);
  if (!value) throw new Error('useRelayCtx outside provider');
  return value;
}
