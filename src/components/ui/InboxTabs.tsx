// The Inbox is one place with a tab for each kind of thing that waits for someone: what is urgent, conversations,
// threads, tasks, page updates and mentions. Each tab is its own view; this strip is what makes them one.
import { Badge } from '@astryxdesign/core/Badge';
import { ScrollableArea } from '@astryxdesign/core/ScrollableArea';
import { Tab, TabList } from '@astryxdesign/core/TabList';
import { useRelayCtx } from '../../ctx.ts';
import type { InboxTab } from '../../inboxTabs.ts';
import { INBOX_TABS } from '../../inboxTabs.ts';

export function InboxTabs({ value, count }: { value: InboxTab; count?: number }) {
  const { showInbox, inboxCounts } = useRelayCtx();
  return (
    <ScrollableArea axis="inline" label="Inbox sections" className="inbox-tabs">
      <TabList value={value} onChange={(v) => showInbox(v as InboxTab)} aria-label="Inbox">
        {INBOX_TABS.map((t) => {
          const n = t.id === value && count !== undefined ? count : inboxCounts[t.id] ?? 0;
          return <Tab key={t.id} value={t.id} label={t.label} endContent={n > 0 ? <Badge label={n} /> : undefined} />;
        })}
      </TabList>
    </ScrollableArea>
  );
}
