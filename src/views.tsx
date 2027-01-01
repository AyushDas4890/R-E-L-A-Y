// The app's screens, each under its usual name but downloaded on its own (loads.ts). App.tsx imports them from here
// and never notices. A part that is already here renders at once, without passing through a loading state.
import { createElement, useEffect, type ComponentType, type ReactNode } from 'react';
import type { Chunk } from './chunk.ts';
import { useRelayCtx } from './ctx.ts';
import { toast } from './dialogs.ts';
import * as parts from './loads.ts';
import { reloadWithDrafts } from './unsent.ts';

type Kind = 'view' | 'panel' | 'modal';

const updated = 'This part of Relay didn’t load. Relay may have been updated since you opened it.';

function Waiting({ part, kind }: { part: Chunk<unknown>; kind: Kind }) {
  const failed = parts.useChunkState(part) === 'failed';
  useEffect(() => {
    if (!failed) return;
    const again = () => void part.load();
    window.addEventListener('online', again);
    return () => window.removeEventListener('online', again);
  }, [failed, part]);
  const content: ReactNode = failed ? (
    <div className="empty" role="alert">
      <h3>Couldn’t load this</h3>
      <p className="muted">{updated} Your unsent messages are kept when you reload.</p>
      <p className="part-actions">
        <button type="button" className="ghost-btn" onClick={() => void part.load()}>Try again</button>
        <button type="button" className="send-btn" onClick={reloadWithDrafts}>Reload</button>
      </p>
    </div>
  ) : <div className="part-wait" role="status" aria-label="Loading" />;
  return kind === 'panel' ? <aside className="panel">{content}</aside> : content;
}

// A stand-in for the component `name` of `part`, with the same props.
function from<M, K extends keyof M & string>(part: Chunk<M>, name: K, kind: Kind = 'view'): M[K] {
  function View(props: { onClose?: () => void }) {
    const state = parts.useChunkState(part);
    // A failure from before this was opened (the quiet download ahead of time) is worth another go.
    useEffect(() => { void part.load(); }, []);
    const close = kind === 'modal' ? props.onClose : undefined;
    useEffect(() => part.subscribe(() => {
      if (!close || part.state() !== 'failed') return;
      toast(updated, 'error', 15_000, { label: 'Reload', onClick: reloadWithDrafts });
      close();
    }), [close]);
    const code = part.get();
    if (code) return createElement(code[name] as ComponentType<object>, props);
    return kind === 'modal' && state !== 'ready' ? null : <Waiting part={part} kind={kind} />;
  }
  View.displayName = `Part(${name})`;
  return View as M[K];
}

// The shell is here before a workspace renders (useRelay waits for it), so these never wait.
export const Backdrop = from(parts.shell, 'Backdrop');
export const Composer = from(parts.shell, 'Composer');
export const CallOverlay = from(parts.shell, 'CallOverlay', 'modal');
export const FirstSteps = from(parts.shell, 'FirstSteps');
export const HuddleBar = from(parts.shell, 'HuddleBar');
export const MessageList = from(parts.shell, 'MessageList');
export const NewChannelModal = from(parts.shell, 'NewChannelModal', 'modal');
export const PlanModal = from(parts.shell, 'PlanModal', 'modal');
export const SchedulePicker = from(parts.shell, 'SchedulePicker', 'modal');
export const SearchPalette = from(parts.shell, 'SearchPalette', 'modal');
export const ShortcutsModal = from(parts.shell, 'ShortcutsModal', 'modal');
export const WorkflowsView = from(parts.shell, 'WorkflowsView');
export const InviteModal = from(parts.shell, 'InviteModal', 'modal');
export const PageTree = from(parts.shell, 'PageTree');
export const CompanyNav = from(parts.shell, 'CompanyNav');
export const RailSpaces = from(parts.shell, 'RailSpaces');
export const SidebarBrand = from(parts.shell, 'SidebarBrand');
export const SidebarSearch = from(parts.shell, 'SidebarSearch');
export const SidebarUser = from(parts.shell, 'SidebarUser');
export const SideResize = from(parts.shell, 'SideResize');
export const SideScroll = from(parts.shell, 'SideScroll');
export const WorkspaceSwitcher = from(parts.shell, 'WorkspaceSwitcher');
export const HomeScreen = from(parts.homeScreen, 'HomeScreen');

export const ThreadPanel = from(parts.panels, 'ThreadPanel', 'panel');
export const CanvasPanel = from(parts.panels, 'CanvasPanel', 'panel');
export const DetailsPanel = from(parts.panels, 'DetailsPanel', 'panel');
export const ListPanel = from(parts.lists, 'ListPanel', 'panel');
export const DraftsView = from(parts.drafts, 'DraftsView');
export const ThreadsView = from(parts.threads, 'ThreadsView');
export const EmojiPicker = from(parts.emoji, 'EmojiPicker');
export const ForwardDialog = from(parts.chatDialogs, 'ForwardDialog', 'modal');
export const PollDialog = from(parts.chatDialogs, 'PollDialog', 'modal');
export const DirectoryView = from(parts.views, 'DirectoryView');
export const DmsView = from(parts.views, 'DmsView');
export const HuddlesView = from(parts.views, 'HuddlesView');
export const SavedView = from(parts.views, 'SavedView');
export const InboxView = from(parts.inbox, 'InboxView');
export const MyTasksView = from(parts.tasks, 'MyTasksView');
export const PageView = from(parts.page, 'PageView');
export const HomeView = from(parts.pagesHome, 'HomeView');
export const LibraryView = from(parts.library, 'LibraryView');
export const CalendarApp = from(parts.calendar, 'CalendarApp');
export const DecisionsView = from(parts.decisions, 'DecisionsView');
export const RecordDecision = from(parts.decisions, 'RecordDecision', 'modal');
export const AddToPipeline = from(parts.addToPipeline, 'AddToPipeline', 'modal');
export const PipelinesView = from(parts.pipelines, 'PipelinesView');
export const WhiteboardView = from(parts.whiteboard, 'WhiteboardView');
export const UserSettings = from(parts.settings, 'UserSettings', 'modal');
export const AdminModal = from(parts.admin, 'AdminModal', 'modal');
export const TeamspaceModal = from(parts.spaces, 'TeamspaceModal', 'modal');

// Dialogs and toasts can only be asked for once somebody is signed in, and wait in their queue until this is here.
export const DialogHost = () => {
  parts.useChunkState(parts.shell);
  const code = parts.shell.get();
  return code ? <code.DialogHost /> : null;
};

const TermsGateView = from(parts.admin, 'TermsGate');
// Most workspaces have no terms, so the admin code is only downloaded for this when there are some to accept. The
// scrim is up meanwhile: nothing can be used before the terms are accepted.
export function TermsGate() {
  const { snap } = useRelayCtx();
  if (!snap.settings.terms || snap.termsAccepted >= snap.settings.termsVersion) return null;
  return parts.admin.get() ? <TermsGateView /> : <div className="scrim"><div className="modal"><TermsGateView /></div></div>;
}
