// The Inbox's tabs, in order. Three of them were places of their own and still open by their old names
// (Ctrl+Shift+K, the palette, links), so each says which view draws it.
export const INBOX_TABS = [
  { id: 'needs', label: 'Needs you', view: 'activity' },
  { id: 'dms', label: 'Messages', view: 'dms' },
  { id: 'threads', label: 'Threads', view: 'threads' },
  { id: 'tasks', label: 'My tasks', view: 'tasks' },
  { id: 'updates', label: 'Page updates', view: 'activity' },
  { id: 'mentions', label: 'Mentions', view: 'activity' },
] as const;
export type InboxTab = (typeof INBOX_TABS)[number]['id'];
/** The views that are part of the Inbox, for lighting up its row in the sidebar. */
export const isInboxView = (view: string): boolean => INBOX_TABS.some((t) => t.view === view);
