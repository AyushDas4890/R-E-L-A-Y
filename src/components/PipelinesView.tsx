// Pipelines: the page frame only (docs/specs/2026-12-pipelines-redesign.md, section 3.1). It builds one
// PipelineCtx and shows the heading row, the tabs (Your turn, Board, How it works, Needs attention) and whichever
// tab is picked. Everything inside a tab, the item drawer and the dialogs live in ./pipelines/. The server applies
// every rule (server/pipelineRuntime.ts); the page only shows what it would accept.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Badge } from '@astryxdesign/core/Badge';
import { Link } from '@astryxdesign/core/Link';
import { Selector } from '@astryxdesign/core/Selector';
import { MoreMenu } from '@astryxdesign/core/MoreMenu';
import type { DropdownMenuOption } from '@astryxdesign/core/DropdownMenu';
import { Tab, TabList } from '@astryxdesign/core/TabList';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { Skeleton } from '@astryxdesign/core/Skeleton';
import { useMediaQuery } from '@astryxdesign/core/hooks';
import { useRelayCtx } from '../ctx.ts';
import type { AdminTab } from '../adminTabs.ts';
import type { ShowFilter } from '../pipelineView.ts';
import { stageTeams, turnBadge, yourTurn } from '../yourTurn.ts';
import { healthOf } from '../workHealth.ts';
import { Icon } from './Icon.tsx';
import { LineGlyph } from './pipelines/StageMarks.tsx';
import { YourTurn } from './pipelines/YourTurn.tsx';
import { Board } from './pipelines/Board.tsx';
import { HowItWorks, MODEL_SENTENCE } from './pipelines/HowItWorks.tsx';
import { NeedsAttention } from './pipelines/NeedsAttention.tsx';
import { ItemDrawer } from './pipelines/ItemDrawer.tsx';
import { NewItemDialog } from './pipelines/NewItemDialog.tsx';
import { PipelineSetup } from './pipelines/PipelineSetup.tsx';
import { ArchivedPipelines } from './pipelines/ArchivedPipelines.tsx';
import { makePipelineCtx, namesText, STORAGE_KEYS, type OpenBoard, type OpenItem, type OpenNewItem, type OpenSetup, type PanelKind, type PipelineTab, type SetupDraftStored, type SetupSection } from './pipelines/types.ts';
import './pipelines/pipelines.css';

const TABS: PipelineTab[] = ['turn', 'board', 'how', 'attention'];

// localStorage can be blocked (private windows, strict settings): then nothing is remembered.
function readStored(key: string, storage: 'local' | 'session' = 'local'): string | null {
  try { return (storage === 'local' ? localStorage : sessionStorage).getItem(key); } catch { return null; }
}
function writeStored(key: string, value: string | null, storage: 'local' | 'session' = 'local'): void {
  try {
    const s = storage === 'local' ? localStorage : sessionStorage;
    if (value === null) s.removeItem(key);
    else s.setItem(key, value);
  } catch { /* storage blocked */ }
}
function readSeen(): Set<string> {
  try {
    const v: unknown = JSON.parse(readStored(STORAGE_KEYS.seen) ?? '[]');
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  } catch { return new Set(); }
}
// A set-up draft kept while an admin went to create groups. Read once and cleared by set-up itself.
function readDraft(): SetupDraftStored | null {
  try {
    const v = JSON.parse(readStored(STORAGE_KEYS.draft, 'session') ?? 'null') as SetupDraftStored | null;
    return v && typeof v === 'object' && Array.isArray(v.stages) ? v : null;
  } catch { return null; }
}

type SetupOpen = { mode: 'new'; draft: SetupDraftStored | null } | { mode: 'edit'; pipelineId: string; section?: SetupSection; stageId?: string };
// The drawer's item and panel. `seq` changes on every open from the frame, so the drawer starts over even when
// it is asked for the item it already shows (Needs first may have switched it to another one).
interface DrawerOpen { id: string; panel: PanelKind | null; moveTo: string | null; seq: number }

export function PipelinesView({ openItem, onOpened, onOpenAdmin }: { openItem?: string | null; onOpened?: () => void; onOpenAdmin: (tab: AdminTab) => void }) {
  const relay = useRelayCtx();
  const { snap } = relay;
  const isNarrow = useMediaQuery('(max-width: 768px)');
  const isFinePointer = useMediaQuery('(pointer: fine)');
  // Ages ("3d here") and due dates move on while the page is open.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  const [picked, setPicked] = useState<string | null>(() => readStored(STORAGE_KEYS.last));
  const [tab, setTab] = useState<PipelineTab | null>(null);
  const [boardAsk, setBoardAsk] = useState<{ stageId?: string; show?: ShowFilter } | null>(null);
  const [archivedView, setArchivedView] = useState(false);
  const [setup, setSetup] = useState<SetupOpen | null>(null);
  const [newItem, setNewItem] = useState<{ pipelineId: string | null; fromTurn: boolean } | null>(null);
  const [drawer, setDrawer] = useState<DrawerOpen | null>(null);
  // The pipeline just created: How it works shows its success Banner.
  const [created, setCreated] = useState<string | null>(null);
  const seen = useRef(readSeen());
  const markSeen = useCallback((id: string) => {
    if (seen.current.has(id)) return;
    seen.current.add(id);
    writeStored(STORAGE_KEYS.seen, JSON.stringify([...seen.current].slice(-200)));
  }, []);

  // --- Navigation, stable across renders so the leaves' memos and effects hold ---

  const openItemNav = useCallback<OpenItem>((itemId, panel, moveTo) => {
    setDrawer((d) => ({ id: itemId, panel: panel ?? null, moveTo: moveTo ?? null, seq: (d?.seq ?? 0) + 1 }));
  }, []);
  const openBoard = useCallback<OpenBoard>((pipelineId, opts) => {
    if (pipelineId) setPicked(pipelineId);
    setBoardAsk(opts && (opts.stageId || opts.show) ? { ...opts } : null);
    setArchivedView(false);
    setTab('board');
  }, []);
  const openHowItWorks = useCallback((pipelineId: string) => {
    setPicked(pipelineId);
    setArchivedView(false);
    setTab('how');
  }, []);
  const openSetup = useCallback<OpenSetup>((req) => {
    setSetup(req.mode === 'new' ? { mode: 'new', draft: readDraft() } : req);
  }, []);
  const openNewItem = useCallback<OpenNewItem>((opts) => {
    setNewItem({ pipelineId: opts?.pipelineId ?? null, fromTurn: !!opts?.fromTurn });
  }, []);
  const showArchived = useCallback(() => setArchivedView(true), []);
  const nav = useMemo(() => ({ openItem: openItemNav, openBoard, openHowItWorks, openSetup, openNewItem, showArchived }), [openItemNav, openBoard, openHowItWorks, openSetup, openNewItem, showArchived]);

  // App passes fresh functions on every render; reading them through a ref keeps the context (and every memo
  // keyed on it in the tabs) stable until the data really changes.
  const outside = useRef({ relay, onOpenAdmin });
  outside.current = { relay, onOpenAdmin };
  const links = useMemo(() => ({
    send: (ev: Parameters<typeof relay.send>[0]) => outside.current.relay.send(ev),
    listen: (fn: Parameters<typeof relay.listen>[0]) => outside.current.relay.listen(fn),
    messagePerson: (userId: string) => outside.current.relay.messagePerson(userId),
    openAdmin: (t: AdminTab) => outside.current.onOpenAdmin(t),
    openChannel: (id: string) => outside.current.relay.openChannel(id),
    openThread: (id: string) => outside.current.relay.openThread(id),
  }), []);
  const ctx = useMemo(() => makePipelineCtx({
    snap,
    ...links,
    isNarrow,
    isFinePointer,
    // The workspace snapshot carries the pipelines from the start (server/index.ts), and every change after it
    // arrives as a `pipelines` push. The page only renders with a snapshot, so the data is always there.
    loaded: !!snap.pipelines,
    nav,
    now,
  }), [snap, links, isNarrow, isFinePointer, nav, now]);

  const { live, archived, isManager } = ctx;
  const pipeline = live.find((p) => p.id === picked) ?? live[0];
  useEffect(() => { if (pipeline) writeStored(STORAGE_KEYS.last, pipeline.id); }, [pipeline]);

  // Your turn without a team lens, for its badge and the landing tab.
  const turn = useMemo(() => yourTurn(ctx.state, ctx.a, ctx.today, { now: ctx.now, isEveryone: ctx.isEveryone }), [ctx]);
  const onAnyTeam = useMemo(() => stageTeams(ctx.state, ctx.a).length > 0, [ctx]);
  const attentionCount = useMemo(() => (isManager ? healthOf(ctx.state, ctx.now, ctx.today, { onTeam: ctx.onTeam }).rows.length : 0), [ctx, isManager]);
  // A manager on no stage team has no Your turn; Needs attention is for managers only.
  const shows = (t: PipelineTab): boolean => (t === 'turn' ? !(isManager && !onAnyTeam) : t === 'attention' ? isManager : true);
  const fallbackTab: PipelineTab = isManager && !onAnyTeam ? 'attention' : 'turn';

  // The landing tab, worked out once: Your turn when something waits to be accepted or was sent back, otherwise
  // the last tab, otherwise Your turn (Needs attention for a manager on no team). A later push never moves you.
  // Set during render (React's pattern for state derived once), so the first paint already shows it.
  if (ctx.loaded && tab === null) {
    const urgent = turn.some((s) => (s.id === 'toAccept' || s.id === 'sentBack') && s.rows.length > 0);
    const stored = readStored(STORAGE_KEYS.tab) as PipelineTab | null;
    let first: PipelineTab = urgent && shows('turn') ? 'turn' : stored && TABS.includes(stored) && shows(stored) ? stored : fallbackTab;
    // The first time someone opens a pipeline's Board, How it works shows for it once instead.
    if (first === 'board' && pipeline && !seen.current.has(pipeline.id)) first = 'how';
    setTab(first);
  }
  const current: PipelineTab = tab && shows(tab) ? tab : fallbackTab;

  // A tab picked by hand is remembered. Board falls back to How it works the first time for each pipeline.
  const pickTab = (value: string) => {
    const next = value as PipelineTab;
    writeStored(STORAGE_KEYS.tab, next);
    setBoardAsk(null);
    setTab(next === 'board' && pipeline && !seen.current.has(pipeline.id) ? 'how' : next);
  };
  const pickPipeline = (id: string) => {
    setPicked(id);
    setBoardAsk(null);
    if (current === 'board' && !seen.current.has(id)) setTab('how');
  };
  // Whatever How it works showed counts as seen.
  useEffect(() => { if (current === 'how' && pipeline) markSeen(pipeline.id); }, [current, pipeline, markSeen]);

  // Opened from elsewhere (Palette, Inbox, Calendar, My tasks, chat, a toast's "Open"), also while the page is
  // already showing: that item's pipeline, on the Board unless Your turn or Needs attention is showing.
  useEffect(() => {
    if (!openItem) return;
    const item = snap.pipelines.items.find((i) => i.id === openItem);
    if (item) setPicked(item.pipelineId);
    setArchivedView(false);
    setBoardAsk(null);
    setTab((t) => (t === 'turn' || t === 'attention' ? t : 'board'));
    openItemNav(openItem);
    onOpened?.();
    // Only a new request applies; the snapshot changes on every push.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openItem]);

  const closeDrawer = useCallback(() => setDrawer(null), []);
  // The item went away (finished elsewhere, out of sight): forget it, so it doesn't pop back up if it returns.
  useEffect(() => { if (drawer && !ctx.itemOf(drawer.id)) setDrawer(null); }, [drawer, ctx]);
  const setPanel = useCallback((panel: PanelKind | null) => setDrawer((d) => (d ? { ...d, panel, moveTo: panel === 'move' ? d.moveTo : null } : d)), []);

  // --- Row 1 ---

  const startable = live.filter((p) => ctx.canStart(p));
  const newItemButton = (() => {
    if (archivedView || !live.length) return null;
    if (current === 'turn') {
      if (!startable.length) return null;
      const first = pipeline && ctx.canStart(pipeline) ? pipeline.id : startable[0].id;
      return <Button variant="primary" label="New item" icon={<Icon n="plus" />} onClick={() => openNewItem({ pipelineId: first, fromTurn: true })} />;
    }
    if (!pipeline || !ctx.canStart(pipeline)) return null;
    return <Button variant="primary" label="New item" icon={<Icon n="plus" />} onClick={() => openNewItem({ pipelineId: pipeline.id })} />;
  })();
  const settings: DropdownMenuOption[] = [
    ...(pipeline ? [{ id: 'edit', label: 'Edit this pipeline', onClick: () => openSetup({ mode: 'edit', pipelineId: pipeline.id }) }] : []),
    { id: 'new', label: 'New pipeline', onClick: () => openSetup({ mode: 'new' }) },
    { type: 'divider' },
    { id: 'archived', label: `Archived pipelines (${archived.length})`, onClick: showArchived },
  ];
  const showPicker = !archivedView && live.length >= 2 && (current === 'board' || current === 'how');

  const header = (
    <VStack gap={1}>
      <HStack gap={2} hAlign="between" vAlign="center" wrap="wrap">
        <Heading level={1} className="page-title">Pipelines</Heading>
        <HStack gap={2} vAlign="end" wrap="wrap">
          {showPicker && pipeline && (
            <Selector label="Pipeline" value={pipeline.id} onChange={pickPipeline} presentation="adaptive"
              options={live.map((p) => ({ value: p.id, label: p.name }))} />
          )}
          {newItemButton}
          {isManager && <MoreMenu label="Pipeline settings" alignment="end" presentation="adaptive" items={settings} />}
        </HStack>
      </HStack>
      <Text type="supporting">Work that moves from team to team, one stage at a time.</Text>
    </VStack>
  );

  // --- Tab content ---

  const skeleton = (
    <VStack gap={2}>
      {[0, 1, 2, 3].map((i) => <Skeleton key={i} index={i} height="var(--spacing-12)" />)}
    </VStack>
  );

  let body;
  if (!ctx.loaded) body = skeleton;
  else if (archivedView && isManager) {
    body = <ArchivedPipelines ctx={ctx} onBack={() => setArchivedView(false)} onRestored={(id) => openBoard(id)} />;
  } else if (!live.length) {
    // Nobody can see a live pipeline: say what pipelines are and who sets them up.
    const first = ctx.managers[0];
    body = isManager ? (
      <EmptyState headingLevel={2} title="Move work between teams" description={MODEL_SENTENCE} icon={<LineGlyph lit={1} />}
        actions={(
          <HStack gap={3} vAlign="center" wrap="wrap">
            <Button variant="primary" label="Set up a pipeline" onClick={() => openSetup({ mode: 'new' })} />
            {archived.length > 0 && <Link onClick={showArchived}>{`Archived pipelines (${archived.length})`}</Link>}
          </HStack>
        )} />
    ) : (
      <EmptyState headingLevel={2} title="No pipelines yet" icon={<LineGlyph lit={-1} tone="dormant" />}
        description={ctx.managers.length
          ? `Pipelines are set up by ${namesText(ctx.managers)}. Ask ${ctx.managers.length === 1 ? 'them' : 'one of them'} to set one up for your team.`
          : 'Pipelines are set up by a workspace admin. Ask one to set one up for your team.'}
        actions={first && first.id !== ctx.me ? <Button label={`Message ${first.name}`} onClick={() => ctx.openDM(first.id)} /> : undefined} />
    );
  } else {
    const content = current === 'turn' ? <YourTurn ctx={ctx} />
      : current === 'attention' ? <NeedsAttention ctx={ctx} />
        : !pipeline ? null
          : current === 'how' ? <HowItWorks ctx={ctx} pipeline={pipeline} created={created === pipeline.id} onDismissCreated={() => setCreated(null)} />
            : <Board ctx={ctx} pipeline={pipeline} stageId={boardAsk?.stageId ?? null} show={boardAsk?.show ?? null} />;
    const turnCount = turnBadge(turn);
    body = (
      <VStack gap={4}>
        <TabList value={current} onChange={pickTab} layout={isNarrow ? 'fill' : 'hug'} hasDivider>
          {shows('turn') && <Tab value="turn" label="Your turn" endContent={turnCount > 0 ? <Badge key={turnCount} className="pl-count" variant="info" label={turnCount} /> : undefined} />}
          <Tab value="board" label="Board" />
          <Tab value="how" label="How it works" />
          {shows('attention') && <Tab value="attention" label="Needs attention" endContent={attentionCount > 0 ? <Badge key={attentionCount} className="pl-count" variant="warning" label={attentionCount} /> : undefined} />}
        </TabList>
        <VStack key={current} className="pl-tab" gap={0}>
          {content}
        </VStack>
      </VStack>
    );
  }

  const setupPipeline = setup?.mode === 'edit' ? ctx.pipelineOf(setup.pipelineId) ?? null : null;
  const drawerShown = drawer && ctx.itemOf(drawer.id) ? drawer : null;

  return (
    <VStack gap={4} padding={isNarrow ? 4 : 6} className="pl-root">
      {header}
      {body}

      {drawerShown && (
        <ItemDrawer key={drawerShown.seq} ctx={ctx} itemId={drawerShown.id} panel={drawerShown.panel} onPanelChange={setPanel}
          moveTo={drawerShown.moveTo} onClose={closeDrawer} />
      )}

      {newItem && (
        <NewItemDialog ctx={ctx} pipelineId={newItem.pipelineId} fromTurn={newItem.fromTurn} onClose={() => setNewItem(null)}
          onCreated={(id) => { setNewItem(null); openItemNav(id); }} />
      )}

      {setup && isManager && (setup.mode === 'new' || setupPipeline) && (
        <PipelineSetup
          key={setup.mode === 'new' ? 'new' : setup.pipelineId}
          ctx={ctx}
          mode={setup.mode}
          initial={setupPipeline}
          section={setup.mode === 'edit' ? setup.section : undefined}
          stageId={setup.mode === 'edit' ? setup.stageId ?? null : null}
          draft={setup.mode === 'new' ? setup.draft : null}
          onClose={() => setSetup(null)}
          onCreated={(id) => {
            setSetup(null);
            setCreated(id);
            markSeen(id);
            openHowItWorks(id);
          }}
          onSaved={() => setSetup(null)}
        />
      )}
    </VStack>
  );
}
