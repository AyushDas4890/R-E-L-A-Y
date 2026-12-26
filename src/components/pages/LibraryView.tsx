// Templates, imports and the conversion of channel canvases and lists into pages and databases.
import { useState, type ReactNode } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { Grid } from '@astryxdesign/core/Grid';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { ClickableCard } from '@astryxdesign/core/ClickableCard';
import { ListItem } from '@astryxdesign/core/List';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { useRelayCtx } from '../../ctx.ts';
import { planCsv } from '../../csvImport.ts';
import { draftsToBlocks, parseMarkdown } from '../../editor.ts';
import { createWithBlocks } from '../../pageActions.ts';
import { DB_PRESETS, TEMPLATES } from '../../templates.ts';
import type { Channel, ListItem as ChannelTask } from '../../types.ts';
import { PageFrame } from '../ui/PageHeader.tsx';
import { Rows } from '../ui/Rows.tsx';

interface Props {
  onOpen: (id: string) => void;
}

const CATEGORIES = ['Work', 'Team', 'Docs', 'Personal'] as const;

// The title of a canvas: its first heading or line.
const canvasTitle = (md: string, fallback: string): string => {
  const line = md.split('\n').find((l) => l.trim()) ?? '';
  return line.replace(/^#{1,6}\s*/, '').trim().slice(0, 80) || fallback;
};

export function LibraryView({ onOpen }: Props) {
  const ctx = useRelayCtx();
  const { snap, send } = ctx;
  const [note, setNote] = useState('');
  const sourceNodes = new Map(snap.pages.filter((n) => n.source).map((n) => [n.source!, n]));

  const company = snap.teamspaces.find((t) => t.id === 'general')?.name ?? 'Company';

  const make = (event: Parameters<typeof send>[0]) => createWithBlocks({ send, listen: ctx.listen }, event, [], onOpen);
  const useTemplate = (id: string, shared: boolean) => make({ t: 'pageCreate', parentId: null, template: id, ...(shared ? { teamspaceId: 'general', shared: true } : {}) });
  const useDb = (preset: string, shared: boolean) => make({ t: 'dbCreate', parentId: null, preset, title: DB_PRESETS.find((p) => p.id === preset)?.name ?? '', ...(shared ? { teamspaceId: 'general', shared: true } : {}) });
  const [shared, setShared] = useState(false);

  const importFile = async (file: File) => {
    if (file.size > 1_000_000) return setNote('That file is too large (limit 1 MB).');
    const text = await file.text();
    const name = file.name.replace(/\.[^.]+$/, '').slice(0, 100);
    if (/\.csv$/i.test(file.name)) {
      const plan = planCsv(text);
      if (!plan) return setNote('That CSV has no columns.');
      make({ t: 'dbCreate', parentId: null, title: name, props: plan.props, rows: plan.rows, ...(shared ? { teamspaceId: 'general', shared: true } : {}) });
      setNote(`Importing ${plan.rows.length} rows${plan.skipped ? ` (the first 500 of ${plan.rows.length + plan.skipped})` : ''}.`);
    } else if (/\.(md|markdown|txt)$/i.test(file.name)) {
      const blocks = draftsToBlocks(parseMarkdown(text));
      createWithBlocks({ send, listen: ctx.listen }, { t: 'pageCreate', parentId: null, title: name, ...(shared ? { teamspaceId: 'general', shared: true } : {}) }, blocks, onOpen);
      setNote(`Importing “${name}”.`);
    } else setNote('Import a Markdown (.md, .txt) or CSV file.');
  };

  // Channel content that can become pages. Private channels turn into private pages: sharing is the owner's call.
  const channels: Channel[] = Object.values(snap.channels).filter((c) => c.kind !== 'dm');
  const withCanvas = channels.filter((c) => (snap.canvases[c.id] ?? '').trim());
  const withList = channels.filter((c) => (snap.lists[c.id] ?? []).length > 0);

  const convertCanvas = (c: Channel) => {
    const md = snap.canvases[c.id] ?? '';
    const blocks = draftsToBlocks(parseMarkdown(md));
    createWithBlocks({ send, listen: ctx.listen }, { t: 'pageCreate', parentId: null, title: canvasTitle(md, `#${c.name} canvas`), icon: '📝', source: `canvas:${c.id}`, ...(c.kind === 'public' ? { teamspaceId: 'general', shared: true } : {}) }, blocks, onOpen);
  };
  const convertList = (c: Channel) => {
    const items: ChannelTask[] = snap.lists[c.id] ?? [];
    make({
      t: 'dbCreate', parentId: null, title: `#${c.name} list`, icon: '✅', preset: 'tasks', source: `list:${c.id}`, ...(c.kind === 'public' ? { teamspaceId: 'general', shared: true } : {}),
      rows: items.map((i) => ({
        Name: i.title,
        Status: i.status === 'done' || i.done ? 'Done' : i.status === 'doing' ? 'In progress' : 'Not started',
        ...(i.due && /^\d{4}-\d{2}-\d{2}$/.test(i.due) ? { Due: { start: i.due } } : {}),
      })) as never,
    });
  };

  return (
    <PageFrame
      title="Templates"
      description={`Start from something ready-made. New pages go to ${shared ? `the ${company} space` : 'your private pages'}.`}
      toolbar={(
        <SegmentedControl label="Where new pages go" size="sm" value={shared ? 'shared' : 'private'} onChange={(v) => setShared(v === 'shared')}>
          <SegmentedControlItem value="private" label="Private" />
          <SegmentedControlItem value="shared" label={company} />
        </SegmentedControl>
      )}
    >
      <VStack gap={6}>
        {CATEGORIES.map((cat) => (
          <Block key={cat} title={cat}>
            <Tiles items={TEMPLATES.filter((t) => t.category === cat)} onPick={(id) => useTemplate(id, shared)} />
          </Block>
        ))}
        <Block title="Databases"><Tiles items={DB_PRESETS} onPick={(id) => useDb(id, shared)} /></Block>
        <Block title="Import" text="Bring in a Markdown file as a page, or a CSV file as a database.">
          <label className="db-file"><input type="file" accept=".md,.markdown,.txt,.csv,text/markdown,text/plain,text/csv" onChange={(e) => { const f = e.target.files?.[0]; if (f) void importFile(f); e.target.value = ''; }} />Choose a file…</label>
          {note && <Text type="supporting" as="p" role="status">{note}</Text>}
        </Block>
        {(withCanvas.length > 0 || withList.length > 0) && (
          <Block title="Convert from channels" text="Canvases become pages and lists become databases. The original stays in the channel.">
            <Rows label="Convert from channels">
              {withCanvas.map((c) => {
                const done = sourceNodes.get(`canvas:${c.id}`);
                return <ListItem key={`c${c.id}`} label={`#${c.name}`} description="Canvas" endContent={done ? <Button size="sm" variant="ghost" label="Open page" onClick={() => onOpen(done.id)} /> : <Button size="sm" label="Convert to a page" onClick={() => convertCanvas(c)} />} />;
              })}
              {withList.map((c) => {
                const done = sourceNodes.get(`list:${c.id}`);
                const count = (snap.lists[c.id] ?? []).length;
                return <ListItem key={`l${c.id}`} label={`#${c.name}`} description={`List, ${count} ${count === 1 ? 'item' : 'items'}`} endContent={done ? <Button size="sm" variant="ghost" label="Open database" onClick={() => onOpen(done.id)} /> : <Button size="sm" label="Convert to a database" onClick={() => convertList(c)} />} />;
              })}
            </Rows>
          </Block>
        )}
      </VStack>
    </PageFrame>
  );
}

function Block({ title, text, children }: { title: string; text?: string; children: ReactNode }) {
  return (
    <VStack as="section" gap={2} hAlign="stretch">
      <VStack gap={0.5}>
        <Heading level={2} className="page-section">{title}</Heading>
        {text && <Text type="supporting" as="p">{text}</Text>}
      </VStack>
      {children}
    </VStack>
  );
}

function Tiles({ items, onPick }: { items: { id: string; icon: string; name: string; description: string }[]; onPick: (id: string) => void }) {
  return (
    <Grid columns={{ minWidth: 220, max: 4 }} gap={3}>
      {items.map((t) => (
        <ClickableCard key={t.id} label={`${t.name}: ${t.description}`} padding={3} onClick={() => onPick(t.id)}>
          <VStack gap={1}>
            <Text type="large" aria-hidden>{t.icon}</Text>
            <Text weight="medium">{t.name}</Text>
            <Text type="supporting">{t.description}</Text>
          </VStack>
        </ClickableCard>
      ))}
    </Grid>
  );
}
