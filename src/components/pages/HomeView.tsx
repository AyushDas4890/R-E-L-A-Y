// Overview: the start of the day. What needs this person, their tasks that are late or due today, what is dated in
// the next week, and the pages they were last in. A section with nothing in it is left out.
import { useEffect, useMemo, useState } from 'react';
import { addDays, localDay } from '../../dbquery.ts';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Grid } from '@astryxdesign/core/Grid';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { ClickableCard } from '@astryxdesign/core/ClickableCard';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { ListItem } from '@astryxdesign/core/List';
import { useRelayCtx } from '../../ctx.ts';
import { bucketOf, groupTasks } from '../../myTasks.ts';
import { readRecent } from '../../recent.ts';
import type { CalendarItem, PageNode } from '../../types.ts';
import { agoLabel, dayName } from '../../when.ts';
import { Icon } from '../Icon.tsx';
import { RowsLoading, TaskRow, useMyTasks } from '../MyTasksView.tsx';
import { PageFrame } from '../ui/PageHeader.tsx';
import { Rows, When } from '../ui/Rows.tsx';
import { NeedRow, useNeeds } from './InboxView.tsx';
import { iconOf } from './PageTree.tsx';

interface Props {
  onOpen: (id: string) => void;
  onNew: (db?: boolean) => void;
  onLibrary: () => void;
  onCalendar: () => void;
  onInbox: () => void;
  onTasks: () => void;
}

// Page tiles reflow: up to four across on a wide screen, one full-width column on a phone.
const TILE_COLUMNS = { minWidth: 220, max: 4 } as const;
const SHOWN = { needs: 5, tasks: 6, upcoming: 6, pages: 8 } as const;

function Section({ title, count, action, children }: { title: string; count?: number; action?: { label: string; onClick: () => void }; children: React.ReactNode }) {
  return (
    <VStack as="section" gap={1}>
      <HStack gap={2} hAlign="between" vAlign="center" className="page-section-head">
        <HStack gap={2} vAlign="center">
          <Heading level={2} className="page-section">{title}</Heading>
          {!!count && <Badge label={count} />}
        </HStack>
        {action && <Button size="sm" variant="ghost" label={action.label} onClick={action.onClick} />}
      </HStack>
      {children}
    </VStack>
  );
}

export function HomeView({ onOpen, onNew, onLibrary, onCalendar, onInbox, onTasks }: Props) {
  const { snap, send, listen, openChannel, openPipelineItem } = useRelayCtx();
  const [feed, setFeed] = useState<CalendarItem[] | null>(null);
  useEffect(() => {
    const off = listen((ev) => {
      if (ev.t === 'calendarFeed') setFeed(ev.items);
    });
    send({ t: 'calendarFeed' });
    return off;
  }, [listen, send]);
  const today = localDay();
  const { needs: allNeeds, openNeed } = useNeeds(onOpen);
  const mine = useMyTasks(onOpen);
  // Late and due-today work has its own section here, so it isn't listed twice.
  const needs = allNeeds.filter((n) => n.kind !== 'overdue' && n.kind !== 'dueToday');
  const due = groupTasks(mine.tasks, today).filter((g) => g.id === 'overdue' || g.id === 'today').flatMap((g) => g.tasks);
  const dueRows = new Set(due.map((t) => t.key));

  const soon = addDays(today, 7);
  const upcoming = (feed ?? [])
    .filter((i) => i.start.slice(0, 10) >= today && i.start.slice(0, 10) <= soon && !dueRows.has(`row:${i.dbId}.${i.rowId}`))
    .sort((a, b) => a.start.localeCompare(b.start)).slice(0, SHOWN.upcoming);
  const openEvent = (i: CalendarItem) => {
    if (!i.goTo) onOpen(`${i.dbId}.${i.rowId}`);
    else if ('channel' in i.goTo) openChannel(i.goTo.channel);
    else openPipelineItem(i.goTo.pipelineItem);
  };

  // The pages this person was last in, then the ones other people changed lately.
  const pages = useMemo(() => {
    const live = new Map(snap.pages.filter((n) => !n.trashed).map((n) => [n.id, n]));
    const visited = readRecent().map((id) => live.get(id)).filter((n): n is PageNode => !!n);
    const edited = [...live.values()].sort((a, b) => b.editedAt - a.editedAt);
    return [...new Set([...visited, ...edited])].slice(0, SHOWN.pages);
  }, [snap.pages]);
  const favorites = snap.pageFavorites.map((id) => snap.pages.find((n) => n.id === id)).filter((n): n is PageNode => !!n && !n.trashed).slice(0, SHOWN.pages);

  const tiles = (nodes: PageNode[]) => (
    <Grid columns={TILE_COLUMNS} gap={3}>
      {nodes.map((n) => {
        const title = n.title || 'Untitled';
        return (
          <ClickableCard key={n.id} label={`Open ${title}`} padding={3} onClick={() => onOpen(n.id)}>
            <HStack gap={2} vAlign="center">
              <span className="page-mark" aria-hidden>{iconOf(n)}</span>
              <VStack gap={0} className="page-names">
                <Text weight="medium" maxLines={1}>{title}</Text>
                <Text type="supporting" maxLines={1}>{n.kind === 'database' ? 'Database · ' : n.kind === 'board' ? 'Whiteboard · ' : ''}Edited {agoLabel(n.editedAt)}</Text>
              </VStack>
            </HStack>
          </ClickableCard>
        );
      })}
    </Grid>
  );

  const waiting = mine.loading || feed === null;
  const nothing = !needs.length && !due.length && !upcoming.length;
  const later = mine.tasks.filter((t) => bucketOf(t.due, today) === 'week').length;
  return (
    <PageFrame
      title="Overview"
      description={new Date().toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })}
      actions={(
        <>
          <Button variant="ghost" label="Templates" icon={<Icon n="layout" size={15} />} onClick={onLibrary} />
          <Button label="New database" icon={<Icon n="database" size={15} />} onClick={() => onNew(true)} />
          <Button variant="primary" label="New page" icon={<Icon n="plus" size={15} />} onClick={() => onNew(false)} />
        </>
      )}
    >
      <VStack gap={8}>
        {nothing && waiting ? <RowsLoading label="Gathering your day" /> : nothing ? (
          <EmptyState isCompact headingLevel={2} icon={<Icon n="check" size={20} />} title="You are clear for today"
            description={later ? `Nothing is waiting on you. ${later} of your tasks ${later === 1 ? 'is' : 'are'} due in the next 7 days.` : 'Nothing is waiting on you, and nothing is dated in the next 7 days.'}
            actions={later ? <Button size="sm" label="Open My tasks" onClick={onTasks} /> : undefined} />
        ) : (
          <HStack gap={8} wrap="wrap" vAlign="start" className="start-cols">
            {(needs.length > 0 || due.length > 0) && (
              <VStack gap={6} className="start-main">
                {needs.length > 0 && (
                  <Section title="Needs you" count={needs.length} action={{ label: 'Open Inbox', onClick: onInbox }}>
                    <Rows label="Needs you">{needs.slice(0, SHOWN.needs).map((n) => <NeedRow key={n.key} need={n} onOpen={openNeed} />)}</Rows>
                  </Section>
                )}
                {due.length > 0 && (
                  <Section title="Due today and overdue" count={due.length} action={{ label: 'Open My tasks', onClick: onTasks }}>
                    <Rows label="Due today and overdue">{due.slice(0, SHOWN.tasks).map((t) => <TaskRow key={t.key} task={t} today={today} onOpen={mine.open} onTick={mine.tick} />)}</Rows>
                  </Section>
                )}
              </VStack>
            )}
            {upcoming.length > 0 && (
              <VStack className="start-side">
                <Section title="Next 7 days" action={{ label: 'Open Calendar', onClick: onCalendar }}>
                  <Rows label="Next 7 days">
                    {upcoming.map((i) => (
                      <ListItem key={`${i.dbId}.${i.rowId}.${i.prop}`} label={i.title || 'Untitled'} description={i.dbTitle}
                        endContent={<When text={dayName(i.start.slice(0, 10), today)} />} onClick={() => openEvent(i)} />
                    ))}
                  </Rows>
                </Section>
              </VStack>
            )}
          </HStack>
        )}
        {favorites.length > 0 && <Section title="Favorites">{tiles(favorites)}</Section>}
        {pages.length > 0 && <Section title="Recent pages">{tiles(pages)}</Section>}
      </VStack>
    </PageFrame>
  );
}
