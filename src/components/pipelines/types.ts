// The shared contract for the redesigned Pipelines page (docs/specs/2026-12-pipelines-redesign.md, section 3).
// The frame (src/components/PipelinesView.tsx) builds one PipelineCtx with makePipelineCtx and passes it to every
// component below as a required `ctx` prop. There is no React provider: every leaf gets what it needs from `ctx`
// and its own props, so each one can be built and read on its own.
//
// Server answers: anything that waits for the server (a panel, a dialog, Restore) uses usePipelineRequest
// (./usePipelineRequest.ts), one instance per surface. `ctx.send` is only for fire-and-forget events whose
// refusal needs no place on screen (Unblock from a row, ticking a check).
import type { DragEvent, ReactNode } from 'react';
import type { ClientEvent, ServerEvent, Snapshot } from '../../types.ts';
import type { AdminTab } from '../../adminTabs.ts';
import { permissionsOf } from '../../roles.ts';
import { localDay } from '../../dbquery.ts';
import { stageOf, type Actor, type Pipeline, type PipelineEvent, type PipelineState, type Stage, type TeamRef, type WorkItem } from '../../pipelines.ts';
import { actorFromSnapshot, type RowAction, type RowActionId, type ShowFilter } from '../../pipelineView.ts';
import { isEveryone as isEveryoneTeam, onTeam as onTeamOf, teamLabel as teamLabelOf } from '../../pipelineSetup.ts';

// --- Navigation ---

// Which inline panel the item drawer opens on (section 3.4). null: the status card, no panel.
export type PanelKind = 'handoff' | 'finish' | 'accept' | 'sendBack' | 'takeBack' | 'block' | 'move';

// Opens the item drawer on an item, optionally on a panel. `moveTo` preselects the target stage of the Move
// panel (a manager's drop on a column). Works while the page is already showing.
export type OpenItem = (itemId: string, panel?: PanelKind | null, moveTo?: string) => void;

// The page's tabs (section 3.1). 'archived' is not a tab: it is the Archived pipelines view that replaces the
// tab content (section 3.9).
export type PipelineTab = 'turn' | 'board' | 'how' | 'attention';

// The three sections of set-up, both as Stepper steps (new) and as tabs (edit). Section 3.8.
export type SetupSection = 'basics' | 'stages' | 'check';

// Opens set-up. New: from the empty state or Pipeline settings. Edit: from Pipeline settings, the Board's
// "Add a sentence…" link (basics), How it works' "Edit stage" link (stages, scrolled to `stageId`), and Needs
// attention's "Fix in set-up" (stages, `stageId`).
export type OpenSetup = (req: { mode: 'new' } | { mode: 'edit'; pipelineId: string; section?: SetupSection; stageId?: string }) => void;

// Opens the New item dialog. `pipelineId` preselects the pipeline; `fromTurn` is true when it was opened from
// Your turn, where the dialog shows its own Pipeline selector (section 3.5).
export type OpenNewItem = (opts?: { pipelineId?: string; fromTurn?: boolean }) => void;

// Shows the Board tab. Without `pipelineId` it keeps the picked pipeline ("Open the board" on Your turn).
// `stageId` scrolls to (wide) or switches to (narrow) that stage; `show` sets the Show filter. Used by "12 more
// anyone can pick up in Intake", "Open the board" and Restore.
export type OpenBoard = (pipelineId?: string | null, opts?: { stageId?: string; show?: ShowFilter }) => void;

// Shows How it works for a pipeline (Needs attention's pipeline list doesn't use it; create success does).
export type OpenHowItWorks = (pipelineId: string) => void;

// --- Storage keys (localStorage unless noted) ---

export const STORAGE_KEYS = {
  // The last tab someone was on (a PipelineTab).
  tab: 'relay.pipelines.tab',
  // The pipeline ids whose How it works was shown once on first visit (a JSON string array).
  seen: 'relay.pipelines.seen',
  // The picked pipeline id.
  last: 'relay.pipelines.last',
  // sessionStorage: a set-up draft kept while an admin goes to create groups (a JSON SetupDraftStored).
  draft: 'relay.pipelines.draft',
} as const;

// What set-up keeps in sessionStorage under STORAGE_KEYS.draft. A stage's team is a picker value
// ("group:id" / "space:id") or '' when none is picked yet.
export interface SetupDraftStored {
  templateId: string | null;
  name: string;
  description: string;
  channelId: string | null;
  stages: { id: string; name: string; team: string; checklist: string[] }[];
  everyoneOk: boolean;
}

// --- Context ---

// A person named in copy: "Ana Ruiz and Ben Ode manage pipelines", "Message Ana Ruiz".
export interface NamedPerson { id: string; name: string }

export interface PipelineCtx {
  // The whole snapshot, for anything not listed here (channels, messages, groups, teamspaces, roles).
  snap: Snapshot;
  // snap.pipelines: every pipeline and item this person can see, archived ones included.
  state: PipelineState;
  // Pipelines that aren't archived, in stored order; and the archived ones.
  live: Pipeline[];
  archived: Pipeline[];
  // The viewer as the rules see them (src/pipelineView.ts actorFromSnapshot).
  a: Actor;
  // The viewer's user id (snap.me).
  me: string;
  // The viewer has "Manage pipelines" (a.manages).
  isManager: boolean;
  // The viewer has "Manage workspace": may create user groups in Workspace settings.
  canManageWorkspace: boolean;
  // Active, non-bot people whose role has managePipelines, the first three by name. Empty when roles aren't
  // in the snapshot: copy then says "a workspace admin".
  managers: NamedPerson[];
  // Active, non-bot people whose role has manageWorkspace, the first three by name (who can create groups).
  admins: NamedPerson[];
  // The first `pipelines` data has arrived. While false, show Skeleton rows, never an empty state.
  loaded: boolean;
  // yyyy-mm-dd in the viewer's local time (dbquery.ts localDay, as My tasks and Calendar use), and now in ms.
  // Both fixed per render of the frame.
  today: string;
  now: number;
  // At 768 px and below: `useMediaQuery('(max-width: 768px)')`.
  isNarrow: boolean;
  // A fine pointer: `useMediaQuery('(pointer: fine)')`. Drag is offered only when true.
  isFinePointer: boolean;
  // Raw send, fire and forget. Use usePipelineRequest for anything whose answer is shown.
  send: (ev: PipelineEvent) => void;
  // Server events for this page (plain refusals included), for a component that needs one directly.
  // usePipelineRequest reads RelayCtx itself.
  listen: (fn: (ev: ServerEvent) => void) => () => void;
  // Opens a DM with someone (RelayCtx.messagePerson: it asks to connect first when DMs aren't open yet).
  openDM: (userId: string) => void;
  // Opens Workspace settings on a tab. Not in RelayCtx: App.tsx passes its `openAdmin` to the frame as the new
  // `onOpenAdmin` prop.
  openAdmin: (tab: AdminTab) => void;
  // RelayCtx.openChannel / openThread, for "Open the conversation" and the updates channel.
  openChannel: (channelId: string) => void;
  openThread: (threadId: string) => void;
  // Frame navigation (see the types above).
  openItem: OpenItem;
  openBoard: OpenBoard;
  openHowItWorks: OpenHowItWorks;
  openSetup: OpenSetup;
  openNewItem: OpenNewItem;
  showArchived: () => void;
  // Helpers bound to the snapshot.
  // A user's name, or 'Someone' when unknown.
  nameOf: (userId: string) => string;
  // A team's name, with the default space shown as "Everyone".
  teamLabel: (team: TeamRef) => string;
  // Whether a team is the default space (Everyone).
  isEveryone: (team: TeamRef) => boolean;
  // Whether any person (not only the viewer) is on a team: active, non-bot, the default space without guests.
  onTeam: (userId: string, team: TeamRef) => boolean;
  // Lookups in `state`.
  pipelineOf: (pipelineId: string) => Pipeline | undefined;
  itemOf: (itemId: string) => WorkItem | undefined;
  // Whether `create` would pass for the viewer: on stage 1's team, or manages pipelines. False when archived.
  canStart: (p: Pipeline) => boolean;
}

// What the frame has that the context needs, besides the snapshot.
export interface PipelineCtxInput {
  snap: Snapshot;
  send: (ev: ClientEvent) => void;
  listen: (fn: (ev: ServerEvent) => void) => () => void;
  messagePerson: (userId: string) => void;
  openAdmin: (tab: AdminTab) => void;
  openChannel: (channelId: string) => void;
  openThread: (threadId: string) => void;
  isNarrow: boolean;
  isFinePointer: boolean;
  loaded: boolean;
  nav: Pick<PipelineCtx, 'openItem' | 'openBoard' | 'openHowItWorks' | 'openSetup' | 'openNewItem' | 'showArchived'>;
  // Defaults to Date.now().
  now?: number;
}

// The context, from the snapshot and the frame's callbacks. Pure apart from its inputs; call it in a useMemo.
export function makePipelineCtx(input: PipelineCtxInput): PipelineCtx {
  const { snap } = input;
  const state = snap.pipelines;
  const a = actorFromSnapshot(snap);
  const now = input.now ?? Date.now();
  const people = (perm: 'managePipelines' | 'manageWorkspace'): NamedPerson[] => Object.values(snap.users)
    .filter((u) => !u.bot && !u.inactive && permissionsOf(u, snap.roles).has(perm))
    .sort((x, y) => x.name.localeCompare(y.name))
    .slice(0, 3)
    .map((u) => ({ id: u.id, name: u.name }));
  const on = onTeamOf(snap);
  return {
    snap,
    state,
    live: state.pipelines.filter((p) => !p.archived),
    archived: state.pipelines.filter((p) => p.archived),
    a,
    me: snap.me,
    isManager: a.manages,
    canManageWorkspace: snap.myPermissions.includes('manageWorkspace'),
    managers: snap.roles.length ? people('managePipelines') : [],
    admins: snap.roles.length ? people('manageWorkspace') : [],
    loaded: input.loaded,
    today: localDay(now),
    now,
    isNarrow: input.isNarrow,
    isFinePointer: input.isFinePointer,
    send: (ev) => input.send(ev),
    listen: input.listen,
    openDM: input.messagePerson,
    openAdmin: input.openAdmin,
    openChannel: input.openChannel,
    openThread: input.openThread,
    ...input.nav,
    nameOf: (userId) => snap.users[userId]?.name ?? 'Someone',
    teamLabel: (team) => teamLabelOf(team, snap),
    isEveryone: (team) => isEveryoneTeam(team, snap),
    onTeam: on,
    pipelineOf: (id) => state.pipelines.find((p) => p.id === id),
    itemOf: (id) => state.items.find((i) => i.id === id),
    canStart: (p) => !p.archived && (a.manages || (!!p.stages[0] && a.on(p.stages[0].team))),
  };
}

// "Ana Ruiz and Ben Ode", "Ana Ruiz, Ben Ode and Cy Lim", or `fallback` when nobody is named.
export function namesText(people: NamedPerson[], fallback = 'a workspace admin'): string {
  if (!people.length) return fallback;
  const names = people.map((p) => p.name);
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

// --- Component props (section 3) ---

interface WithCtx { ctx: PipelineCtx }

// 3.2 Your turn. It computes its own sections with src/yourTurn.ts (the team lens changes them); the frame
// computes them again, without a lens, for the tab badge and the landing tab. Rows open the drawer through
// ctx.openItem; "N more anyone can pick up" and "Open the board" use ctx.openBoard.
export interface YourTurnProps extends WithCtx {}

// 3.3 Board, for one live pipeline. It owns its Show filter, search, Done paging and (narrow) stage switcher.
// `stageId` / `show` come from ctx.openBoard and are applied whenever they change.
export interface BoardProps extends WithCtx {
  pipeline: Pipeline;
  stageId?: string | null;
  show?: ShowFilter | null;
}

// Drag handlers for a board row. Only the stage's own active rows, and only on a fine pointer.
export interface RowDrag {
  onDragStart: (e: DragEvent) => void;
  onDragEnd: (e: DragEvent) => void;
}

// 3.3 Item row: one ListItem, the same on Board, Your turn and Needs attention (./ItemRow.tsx).
export interface ItemRowProps extends WithCtx {
  pipeline: Pipeline;
  item: WorkItem;
  // Prefix the description with "<Pipeline> · <Stage>" (Your turn and Needs attention, when the viewer sees 2
  // or more pipelines).
  showPipeline?: boolean;
  // Replaces the default two description lines (next step; state tokens and "Sam · 3d here · Due Fri 19 Dec").
  // The "<Pipeline> · <Stage>" prefix still shows when `showPipeline` is set.
  description?: ReactNode;
  // Shown before the default second line's text, after the state tokens: Board's "From Design" on rows waiting
  // to be accepted. Ignored when `description` is set.
  lead?: string;
  // Buttons before the Actions menu: Your turn's "Accept" / "Send back", Board's inline "Accept" / "Send back".
  endActions?: ReactNode;
  // Replaces the Actions menu entries (default: rowActions(pipeline, item, ctx.a)). Needs attention passes Open
  // and, for managers, a divider and Move. An empty array hides the menu.
  actions?: RowAction[];
  // What a menu entry does. Default: 'open' opens the drawer, 'unblock' sends {op:'block', reason:null}, every
  // other id opens the drawer on its panel (see panelFor).
  onAction?: (id: RowActionId) => void;
  // Default: ctx.openItem(item.id).
  onOpen?: () => void;
  drag?: RowDrag;
  isSelected?: boolean;
}

// 3.4 Item drawer. Takes the id, not the item, because pushes replace item objects and Needs first switches
// the drawer to another item (it keeps its own back stack for "Back to <previous title>"; a new `itemId`
// from the frame clears it). `panel` is controlled: the drawer calls onPanelChange to open or close a panel,
// and the frame passes it back. `moveTo` preselects the Move panel's stage.
export interface ItemDrawerProps extends WithCtx {
  itemId: string;
  panel: PanelKind | null;
  onPanelChange: (panel: PanelKind | null) => void;
  moveTo?: string | null;
  onClose: () => void;
}

// 3.4 Inline panel, inside the status card. It sends with usePipelineRequest, keeps itself open on a refusal
// (with the server's message in a Banner inside it), and on success calls onDone with the one-line
// confirmation the card shows for 4 s: "Handed off. Waiting for Build to accept." / "Accepted. Build has it
// now." / "Sent back to Design.".
export interface ActionPanelProps extends WithCtx {
  pipeline: Pipeline;
  item: WorkItem;
  kind: PanelKind;
  // Move only: the stage to preselect.
  moveTo?: string | null;
  onCancel: () => void;
  onDone: (confirmation: string) => void;
}

// 3.4 Needs first / Needed by, a Collapsible in the drawer.
export interface NeedsFirstProps extends WithCtx {
  pipeline: Pipeline;
  item: WorkItem;
  // The viewer can change it: on the item's stage team, or manages, while it is active and not archived.
  canEdit: boolean;
  // Switches the drawer to another item (the drawer pushes the current one on its back stack).
  onOpenItem: (itemId: string) => void;
}

// 3.6 How it works, for one live pipeline. `created` shows the success Banner "<Name> is ready. Design can
// start adding items." with Button "Add the first item"; onDismissCreated hides it.
export interface HowItWorksProps extends WithCtx {
  pipeline: Pipeline;
  created?: boolean;
  onDismissCreated?: () => void;
}

// 3.7 Needs attention, managers only, across every live pipeline. It owns its pipeline narrowing and kind
// filter. "Fix in set-up" uses ctx.openSetup; rows use ItemRow with Open and Move actions.
export interface NeedsAttentionProps extends WithCtx {}

// 3.8 Set-up dialog. New: a Stepper (Basics · Stages · Check). Edit: a TabList with the same sections, and
// "Archive pipeline…". It keeps itself open while saving (usePipelineRequest) and on a refusal.
export interface PipelineSetupProps extends WithCtx {
  mode: 'new' | 'edit';
  // The pipeline being edited; null for a new one.
  initial: Pipeline | null;
  // Where it opens; default 'basics'.
  section?: SetupSection;
  // Stages section: the stage to scroll to.
  stageId?: string | null;
  // New: a draft restored from sessionStorage (STORAGE_KEYS.draft). Set-up shows "Continue your draft?" with
  // "Continue" / "Start over" when present, and clears the key either way.
  draft?: SetupDraftStored | null;
  onClose: () => void;
  // New: the server confirmed it. The frame closes the dialog and shows How it works with `created`.
  onCreated: (pipelineId: string) => void;
  // Edit: the server confirmed the save (or the archive). The frame closes the dialog.
  onSaved?: (pipelineId: string) => void;
}

// 3.9 Archived pipelines, managers only. It replaces the tab content. Restore sends {op:'archive', id,
// archived:false} with usePipelineRequest and, once confirmed, calls onRestored (the frame opens its Board).
export interface ArchivedPipelinesProps extends WithCtx {
  onBack: () => void;
  onRestored: (pipelineId: string) => void;
}

// 3.5 New item dialog. One `item` op with title, notes, assignee and due. On success (a new item by the viewer
// with that title) it calls onCreated, and the frame closes it and opens the drawer on the item.
export interface NewItemDialogProps extends WithCtx {
  // The pipeline to start in; null lets the person pick (only when fromTurn).
  pipelineId: string | null;
  // Opened from Your turn: show the Pipeline selector when the viewer can start items in 2 or more pipelines.
  fromTurn: boolean;
  onClose: () => void;
  onCreated: (itemId: string) => void;
}

// --- Shared helpers for the contract ---

// The panel a row action opens; null for 'open', and for 'unblock', which is sent straight away.
export function panelFor(id: RowActionId): PanelKind | null {
  switch (id) {
    case 'handoff': case 'finish': case 'accept': case 'sendBack': case 'takeBack': case 'block': case 'move': return id;
    case 'open': case 'unblock': return null;
  }
}

// A team as a noun in copy: "Design team", or "Everyone" for the default space. A name that already ends in
// "team" ("Design team") isn't given a second one.
export function teamNoun(ctx: Pick<PipelineCtx, 'teamLabel' | 'isEveryone'>, team: TeamRef): string {
  const label = ctx.teamLabel(team);
  return ctx.isEveryone(team) || /\bteam$/i.test(label) ? label : `${label} team`;
}

// The stage an item is on, and its 1-based position: "Stage 2 of 4".
export function stageAt(p: Pipeline, item: WorkItem): { stage: Stage | undefined; index: number; count: number } {
  const stage = stageOf(p, item.stageId);
  return { stage, index: stage ? p.stages.indexOf(stage) + 1 : 0, count: p.stages.length };
}

// --- Stage hues (docs/specs/2026-12-pipelines-visual.md, sections 2 and 3) ---

// Every stage gets a hue by its position: teal, purple, pink, repeating; Done is always success green. The hue
// is drawn only in small decorative marks (pipelines.css), never on text, Tokens or large surfaces.
export const STAGE_HUES = ['teal', 'purple', 'pink'] as const;
export type StageHue = (typeof STAGE_HUES)[number];

// "pl-hue-teal" etc. by 0-based stage position; 'done' for the Done column and Done state. Negative or
// out-of-range positions wrap, so any integer is safe.
export const hueClass = (index: number | 'done'): string =>
  `pl-hue-${index === 'done' ? 'done' : STAGE_HUES[((index % STAGE_HUES.length) + STAGE_HUES.length) % STAGE_HUES.length]}`;
