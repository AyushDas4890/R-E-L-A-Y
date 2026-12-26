// The one frame for the app's own pages (Overview, Inbox, People and so on): a header with the page's name on the
// left and its actions on the right, then the page, which scrolls under it. Header and content share one centred
// column, so the title starts at the same place on every page. Styles are the .page-view rules in collab.css.
import type { ReactNode } from 'react';
import { Layout, LayoutContent, LayoutHeader } from '@astryxdesign/core/Layout';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';

// 'page' is for everything people read or scan in rows; 'full' is for boards and grids that use all the room.
export type PageWidth = 'page' | 'full';
export const PAGE_WIDTH: Record<PageWidth, number | undefined> = { page: 1040, full: undefined };

export interface PageHeaderProps {
  title: string;
  /** One short sentence under the title. */
  description?: ReactNode;
  /** Buttons at the end of the title row. At most one is primary, and it comes last. */
  actions?: ReactNode;
  /** A TabList; it sits on the header's bottom line. */
  tabs?: ReactNode;
  /** Search, filters or a view switch, under the title row. */
  toolbar?: ReactNode;
}

export function PageHeader({ title, description, actions, tabs, toolbar }: PageHeaderProps) {
  return (
    <VStack gap={3} className="page-head">
      <HStack gap={3} hAlign="between" vAlign="center" wrap="wrap">
        <VStack gap={0.5} className="page-names">
          <Heading level={1} className="page-title">{title}</Heading>
          {description && <Text type="supporting" as="p">{description}</Text>}
        </VStack>
        {actions && <HStack gap={2} vAlign="center" wrap="wrap">{actions}</HStack>}
      </HStack>
      {toolbar}
      {tabs}
    </VStack>
  );
}

export function PageFrame({ width = 'page', children, ...head }: PageHeaderProps & { width?: PageWidth; children: ReactNode }) {
  return (
    <Layout
      className="page-view"
      contentWidth={PAGE_WIDTH[width]}
      header={<LayoutHeader hasDivider paddingBlockEnd={head.tabs ? 0 : undefined}><PageHeader {...head} /></LayoutHeader>}
      content={<LayoutContent label={head.title}>{children}</LayoutContent>}
    />
  );
}
