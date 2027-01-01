import { calm, clockOptions } from './personal.ts';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type DragEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { enablePush, resendPush } from './pushClient.ts';
import { Ctx } from './ctx.ts';
import { channelLabel } from './format.tsx';
import { useAuthToken, useLastRead, useOlderHistory, useRelay, useUnread } from './store.ts';
import { Login, SignInStage } from './components/Login.tsx';
import { ResetPassword } from './components/ResetPassword.tsx';
import { Boot } from './components/Boot.tsx';
import { useRoute } from './components/Site.tsx';
import { landingUrl } from './landing.ts';
import { gsap } from './loads.ts';
import { Avatar } from './components/Avatar.tsx';
import { useCallSwitches, useHuddleCalls } from './huddle-call.ts';
import {
  AdminModal,
  Backdrop,
  CalendarApp,
  CallOverlay,
  CanvasPanel,
  CompanyNav,
  Composer,
  DecisionsView,
  DetailsPanel,
  DirectoryView,
  DraftsView,
  DmsView,
  HomeScreen,
  HomeView,
  FirstSteps,
  HuddleBar,
  HuddlesView,
  InboxView,
  InviteModal,
  LibraryView,
  ListPanel,
  MessageList,
  MyTasksView,
  NewChannelModal,
  PageTree,
  PageView,
  PipelinesView,
  PlanModal,
  RailSpaces,
  SavedView,
  SchedulePicker,
  SearchPalette,
  ShortcutsModal,
  SidebarBrand,
  SidebarSearch,
  SidebarUser,
  SideResize,
  SideScroll,
  TeamspaceModal,
  TermsGate,
  ThreadPanel,
  ThreadsView,
  UserSettings,
  WhiteboardView,
  WorkflowsView,
  WorkspaceSwitcher,
} from './views.tsx';
import { seesAdminTab, type AdminTab } from './adminTabs.ts';
import { canPost, isAdmin } from './premium.ts';
import { setEmojiUrls } from './customEmoji.ts';
import { threadsOf } from './threads.ts';
import { keepWorkspaceLink, takeMessageLink } from './session.ts';
import { INTERNAL } from './dnd.ts';
import { dndPresets, useChannelLevels, useDnd, useMessageAlerts, usePrefsMigration, type ChannelLevel } from './notify.ts';
import { clampSide, SIDE_DEFAULT, SIDE_MAX, SIDE_MIN, useAppearance } from './appearance.ts';
import { Icon, type IconName } from './components/Icon.tsx';
import type { NewPageOptions } from './components/pages/PageTree.tsx';
import { pushRecent, recordRecent } from './recent.ts';
import { nextChannel } from './shortcuts.ts';
import { localDay } from './dbquery.ts';
import { confirmDialog, promptDialog, toast } from './dialogs.ts';
import { personAction, teammates } from './connect.ts';
import { INBOX_TABS, isInboxView, type InboxTab } from './inboxTabs.ts';
import type { StepId } from './firstSteps.ts';
import type { Permission } from './roles.ts';
import { companyRows, pageLabel, personLabel, PLACE_NAME, type CompanyRow } from './sidebar.ts';
import { draftPlaces, onDrafts } from './unsent.ts';
import { trapTab } from './trapTab.ts';
import type { Message, Snapshot } from './types.ts';
import { useMediaQuery } from '@astryxdesign/core/hooks';

type Modal = null | 'spaces' | 'search' | 'new' | 'profile' | 'plan' | 'admin' | 'invite' | 'shortcuts' | { schedule: string; done: () => void };
type Panel = null | { kind: 'thread'; id: string } | { kind: 'canvas' } | { kind: 'list' } | { kind: 'details' };
type View = 'channel' | 'activity' | 'threads' | 'dms' | 'saved' | 'drafts' | 'directory' | 'huddles' | 'page' | 'home' | 'calendar' | 'library' | 'workflows' | 'pipelines' | 'decisions' | 'tasks';
type Menu = null | 'workspace' | 'switcher' | 'dnd' | 'bell' | 'channel' | 'addChannel';
interface Place { view: View; channel: string; page?: string }

const untilLabel = (ts: number) => new Date(ts).toLocaleString([], { weekday: 'short', ...clockOptions() });
const params = new URLSearchParams(window.location.search);
const inviteFromUrl = () => params.get('invite') ?? '';
// ?ws=<id> links open a specific (open) workspace; noted before the socket connects.
try { keepWorkspaceLink({ href: window.location.href, storage: sessionStorage, replace: (url) => window.history.replaceState(window.history.state, '', url) }); } catch { /* storage blocked: the link opens the usual workspace */ }
// The landing page scrolls itself (ScrollSmoother); the browser restoring an old scroll offset on
// Back would drop the visitor mid-page, on a section they didn't ask for.
if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
const LEVEL_LABEL: Record<ChannelLevel, string> = { all: 'All new posts', mentions: 'Just mentions', mute: 'Mute' };
// The open place's name, for the crumbs and the browser tab.
function placeName(snap: Snapshot, { view, channel, page }: Place): string {
  if (view === 'channel') {
    const c = snap.channels[channel] ?? snap.channels.general;
    return c ? `${c.kind === 'dm' ? '' : '# '}${channelLabel(c, snap.users, snap.me)}` : '';
  }
  if (view !== 'page') return PLACE_NAME[view];
  const node = snap.pages.find((x) => x.id === page);
  return node ? pageLabel(node) : 'Page';
}
const remember = (key: string, value: string) => {
  try { localStorage.setItem(key, value); } catch { /* storage blocked: the setting just won't persist */ }
};
const recall = (key: string) => {
  try { return localStorage.getItem(key); } catch { return null; }
};

export default function App() {
  const { token, ready, signOut } = useAuthToken();
  const [invite, setInvite] = useState(inviteFromUrl);
  // The only public route the app still owns is /reset; the rest of the public site is its own project.
  const [siteRoute, goSite] = useRoute();
  // The password reset email links to /reset?token=…; the page stays up until it's finished or left.
  const [resetting, setResetting] = useState(false);
  useEffect(() => { setResetting(siteRoute === 'reset'); }, [siteRoute]);
  const session = token ? { token, invite } : null;
  // A pipeline toast's "Open". Set further down, once a workspace is showing; a render that stops earlier (at
  // Home, signing in) leaves it as it was, so the toast never reaches a function that doesn't exist yet.
  const openPipelineItemRef = useRef<((id: string) => void) | null>(null);
  const { snap, typing, error, authError, analytics, workspaces, atHome, home, connections, found, lastWorkspace, connected, online, epoch, send, listen, clearError, switchWorkspace, joinWith, goHome } = useRelay(session, { openPipelineItem: (id) => openPipelineItemRef.current?.(id) });
  const calls = useHuddleCalls(send, listen, online, snap ? `${snap.workspace.id}:${snap.me}` : '');
  const leave = () => {
    void signOut();
    setModal(null);
    setPanel(null);
    setMenu(null);
  };
  const { lastRead, markRead, forget: forgetRead } = useLastRead(snap, send);
  // Before anything draws a message.
  useMemo(() => setEmojiUrls(snap?.emoji ?? []), [snap?.emoji]);
  const loadOlder = useOlderHistory(snap, send, connected);
  const unread = useUnread(snap, lastRead);
  // Navigation history, so the top bar's back and forward buttons work like a browser.
  const [history, setHistory] = useState<{ stack: Place[]; at: number }>({ stack: [{ view: 'channel', channel: 'general' }], at: 0 });
  const place = history.stack[history.at];
  const active = place.channel;
  const view = place.view;
  const [panel, setPanel] = useState<Panel>(null);
  const [modal, setModal] = useState<Modal>(null);
  const [menu, setMenu] = useState<Menu>(null);
  const appearance = useAppearance();
  // On phones the sidebar is a full sheet, so the collapsed icon rail only applies on wider screens.
  const phone = useMediaQuery('(max-width: 768px)');
  // The sidebar stays open or closed (Ctrl+\) and people can drag its edge.
  const [sideCollapsed, setSideCollapsed] = useState(() => recall('relay.sideCollapsed') === '1');
  const [sideW, setSideW] = useState(() => clampSide(Number(recall('relay.sideW'))));
  const [resizing, setResizing] = useState(false);
  const { muted: micMuted, deafened } = useCallSwitches(calls);
  // The admin console's first tab, when a sidebar menu item opens it on one.
  const [adminStart, setAdminStart] = useState<AdminTab | undefined>();
  useEffect(() => remember('relay.sideCollapsed', sideCollapsed ? '1' : '0'), [sideCollapsed]);
  useEffect(() => remember('relay.sideW', String(sideW)), [sideW]);
  const startResize = (e: ReactPointerEvent) => {
    e.preventDefault();
    setResizing(true);
    const onMove = (ev: PointerEvent) => setSideW(clampSide(ev.clientX));
    const onUp = () => {
      setResizing(false);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };
  // Phone layout: the channel list is its own screen, opened from the header or tab bar.
  const [navOpen, setNavOpen] = useState(false);
  // On a phone the tab bar steps aside while someone reads back through a channel (MessageList says when).
  const [readingBack, setReadingBack] = useState(false);
  // A pipeline item to open when the Pipelines view next shows (the calendar's due dates link there).
  const [pipelineItem, setPipelineItem] = useState<string | null>(null);
  const [decisionShown, setDecisionShown] = useState<string | null>(null);
  const [inboxTab, setInboxTab] = useState<InboxTab>('needs');
  // Which sidebar sections are folded ("more" is the Company section's rarer rows, folded until opened).
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(() => {
    try { return (JSON.parse(recall('relay.sideClosed') ?? '{}') ?? {}) as Record<string, boolean>; } catch { return {}; }
  });
  useEffect(() => remember('relay.sideClosed', JSON.stringify(collapsed)), [collapsed]);
  // Dragging a channel in the sidebar: which one, and which header or channel it is hovering over.
  const [dragCh, setDragCh] = useState<string | null>(null);
  const [dropKey, setDropKey] = useState<string | null>(null);
  // A page I just asked for opens as soon as the server says it exists.
  const openAfterCreate = useRef(false);
  const [showBrowse, setShowBrowse] = useState(false);
  const [bannerHidden, setBannerHidden] = useState(() => localStorage.getItem('relay.alertBanner') === 'hidden');
  const dnd = useDnd(snap, send);
  const levels = useChannelLevels(snap, send);
  usePrefsMigration(snap, send);

  // The phone's sidebar sheet takes one step of browser history, so the phone's Back button closes it.
  const openNav = () => {
    if (navOpen) return;
    window.history.pushState({ relayNav: true }, '');
    setNavOpen(true);
  };
  const closeNav = () => {
    if (!navOpen) return;
    setNavOpen(false);
    if ((window.history.state as { relayNav?: boolean } | null)?.relayNav) window.history.back();
  };
  useEffect(() => {
    const onPop = () => setNavOpen(false);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  // Focus goes into the sheet with it, and back to the button that opened it.
  const sideRef = useRef<HTMLElement>(null);
  const navOpener = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (navOpen) {
      navOpener.current = document.activeElement as HTMLElement | null;
      sideRef.current?.querySelector<HTMLElement>('.sb-toggle')?.focus();
    } else if (navOpener.current) {
      if (document.activeElement === document.body || sideRef.current?.contains(document.activeElement)) navOpener.current.focus();
      navOpener.current = null;
    }
  }, [navOpen]);

  const go = (to: Partial<Place>) => {
    setHistory(({ stack, at }) => {
      const next = { ...stack[at], ...to };
      if (next.view === stack[at].view && next.channel === stack[at].channel && next.page === stack[at].page) return { stack, at };
      const kept = stack.slice(0, at + 1).concat(next).slice(-50);
      return { stack: kept, at: kept.length - 1 };
    });
    closeNav();
    setMenu(null);
    // A phone's side panel covers the whole page, so it would hide the place just opened.
    if (phone) setPanel(null);
  };
  // Only a channel that is on screen counts as being looked at; `active` also names the one behind the calendar.
  const alerts = useMessageAlerts(snap, view === 'channel' ? active : '', dnd.active, (channelId, threadId) => {
    go({ view: 'channel', channel: channelId });
    setPanel(threadId ? { kind: 'thread', id: threadId } : null);
  }, levels.levelOf);

  // The workspace shortcuts need the current sidebar, unread counts and panel, so the render below
  // installs them here each time and the single keydown listener calls through.
  const shortcutKey = useRef<(e: KeyboardEvent) => void>(() => {});
  // Off until a workspace has rendered (and again whenever none is showing).
  shortcutKey.current = () => {};
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'k') return shortcutKey.current(e);
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setModal('search');
      }
      if ((e.metaKey || e.ctrlKey) && e.key === '\\') {
        e.preventDefault();
        setSideCollapsed((c) => !c);
      }
      if (e.key === 'Escape') setMenu(null);
      shortcutKey.current(e);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(
    () =>
      listen((ev) => {
        if (ev.t === 'pageCreated' && openAfterCreate.current) {
          openAfterCreate.current = false;
          go({ view: 'page', page: ev.id });
        }
      }),
    [listen],
  );
  // A group DM this tab just started opens as soon as the server has made it. Hooks stay above the early
  // returns below, so openChannel (defined after them) is reached through a ref.
  const openChannelRef = useRef<(id: string) => void>(() => undefined);
  // A conversation this tab asked for, by its id or as "whatever channel I make next": it opens once the server has
  // made it. Before that the page would show #general with its composer, and words meant for one person go there.
  const expected = useRef<{ id: string } | { notAmong: Set<string> } | null>(null);
  useEffect(() => {
    const want = expected.current;
    if (!snap || !want) return;
    const found = 'id' in want ? snap.channels[want.id] : Object.values(snap.channels).find((c) => c.createdBy === snap.me && c.kind !== 'dm' && !want.notAmong.has(c.id));
    if (!found) return;
    expected.current = null;
    openChannelRef.current(found.id);
  }, [snap?.channels]);
  // Refused: a conversation that turns up much later for another reason must not take the page there.
  useEffect(() => listen((ev) => { if (ev.t === 'error') expected.current = null; }), [listen]);
  useEffect(() => listen((ev) => { if (ev.t === 'groupDMOpened') setTimeout(() => openChannelRef.current(ev.channelId), 0); }), [listen]);

  // Push notifications that are on in this browser are on in every workspace it opens.
  useEffect(() => { if (snap) void resendPush(send); }, [snap?.workspace.id]);

  // Going to one message: the server says where it is and sends what is missing, then the list scrolls to it.
  const [jump, setJump] = useState<{ id: string } | null>(null);
  const jumping = useRef('');
  const openMessage = (id: string) => { jumping.current = id; send({ t: 'openMessage', id }); };
  useEffect(() => listen((ev) => {
    if (ev.t !== 'messageAt' || jumping.current !== ev.id) return;
    jumping.current = '';
    openChannelRef.current(ev.channelId);
    // A reply that was also sent to the channel is in the list itself.
    const inThread = ev.messages.some((m) => m.id === ev.id && m.inChannel) ? undefined : ev.threadId;
    if (inThread) setPanel({ kind: 'thread', id: inThread });
    setJump({ id: inThread ?? ev.id });
    // Once is enough: coming back to this view later must not scroll there again.
    setTimeout(() => setJump(null), 1500);
  }), [listen]);
  // ?m=<id> links do the same once the workspace has loaded, also after a trip to a sign-in page (src/session.ts).
  useEffect(() => {
    const id = snap && takeMessageLink(sessionStorage);
    if (id) setTimeout(() => openMessage(id), 0);
  }, [snap?.workspace.id]);
  // A channel someone marked as unread stays that way until they leave it and come back.
  const keptUnread = useRef('');
  // The sidebar can show only what is unread.
  const [onlyUnread, setOnlyUnread] = useState(false);

  // ?channel=<id> links (a push notification) open that conversation once the workspace has loaded.
  const channelLink = useRef(params.get('channel'));
  useEffect(() => {
    if (!snap || !channelLink.current) return;
    const id = channelLink.current;
    channelLink.current = null;
    if (snap.channels[id]) setTimeout(() => openChannel(id), 0);
  }, [snap?.workspace.id]);

  // ?p=<page id> links open that page once the workspace has loaded.
  const deepLink = useRef(params.get('p'));
  useEffect(() => {
    if (!snap || !deepLink.current) return;
    const id = deepLink.current;
    deepLink.current = null;
    // After the effect below that resets history for a new workspace.
    setTimeout(() => go({ view: 'page', page: id }), 0);
  }, [snap?.workspace.id]);

  // A workspace opens on #general with a clean history; its Home page is one click away in the sidebar.
  // Coming back from the main Home into the same workspace also starts there.
  useEffect(() => {
    if (!snap || atHome) return;
    setHistory({ stack: [{ view: 'channel', channel: 'general' }], at: 0 });
    setPanel(null);
  }, [snap?.workspace.id, atHome]);

  // markRead below bumps lastRead as soon as a channel opens, so the "New messages" divider uses
  // what was unread at the moment the channel was opened: lastRead then, and the newest message
  // then, so messages arriving while the reader watches don't grow a divider.
  const [unreadAtOpen, setUnreadAtOpen] = useState({ lastRead: 0, newest: 0 });
  useLayoutEffect(() => {
    let newest = 0;
    for (const m of snap?.messages ?? []) if (m.channelId === active && !m.threadId && m.ts > newest) newest = m.ts;
    keptUnread.current = '';
    setUnreadAtOpen({ lastRead: lastRead[active] ?? 0, newest });
    setReadingBack(false);
  }, [active, view, snap?.workspace.id]);
  // A tab in the background reads nothing: what arrives there stays unread until someone comes back to it, and then
  // the divider shows where they left off.
  const [inFront, setInFront] = useState(() => document.visibilityState !== 'hidden');
  useEffect(() => {
    const onVisible = () => setInFront(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);
  useEffect(() => {
    if (!inFront || !snap || view !== 'channel' || keptUnread.current === active) return;
    const seen = lastRead[active] ?? 0;
    const missed = snap.messages.filter((m) => m.channelId === active && !m.threadId && m.userId !== snap.me && m.ts > seen);
    if (missed.length) setUnreadAtOpen({ lastRead: seen, newest: missed[missed.length - 1].ts });
  }, [inFront]);
  useEffect(() => {
    if (inFront && snap && view === 'channel' && snap.channels[active] && keptUnread.current !== active) markRead(active);
  }, [inFront, active, view, snap?.messages.length, snap?.workspace.id]);
  // The invite did its work; left in the address, a reload would go back to that workspace every time.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (!snap || !url.searchParams.has('invite')) return;
    url.searchParams.delete('invite');
    window.history.replaceState(window.history.state, '', url);
  }, [snap?.workspace.id]);

  const title = snap ? placeName(snap, place) : '';
  const totalUnread = Object.entries(unread).reduce((n, [cid, u]) => n + (levels.levelOf(cid) === 'mute' ? 0 : u.mentions || 0), 0);
  // Signed out, the tab keeps the title from index.html, which is also what search engines show.
  useEffect(() => {
    document.title = snap ? `${totalUnread ? `(${totalUnread}) ` : ''}${title} · ${snap.workspace.name} · Relay` : session ? 'Relay' : 'Sign in to Relay';
  }, [totalUnread, title, snap?.workspace.name, !!session]);

  const channelMessages = useMemo(
    () => (snap ? snap.messages.filter((m) => m.channelId === active && (!m.threadId || m.inChannel)) : []),
    [snap, active],
  );

  const threadsNew = useMemo(
    () => (snap ? threadsOf(snap.messages, snap.me, snap.prefs?.threads, snap.groups, snap.threadsSince ?? 0).filter((t) => t.unread > 0 && !snap.channels[t.parent.channelId]?.archived).length : 0),
    [snap?.messages, snap?.prefs, snap?.groups, snap?.channels],
  );

  // Conversations with something unsent. Not the ones being written in, or the sidebar would jump with every message.
  const unsent = useSyncExternalStore(onDrafts, () => draftPlaces(snap?.workspace.id ?? ''));
  const waiting = useMemo(() => unsent.split(' ').filter((p) => p && !(view === 'channel' && p === `${active}/`) && !(panel?.kind === 'thread' && p.endsWith(`/${panel.id}`))), [unsent, view, active, panel]);

  // Workspace entrance: chrome slides in once, then each channel switch staggers its messages in.
  const inWorkspace = !!snap && !!session && !authError;
  useEffect(() => {
    if (!inWorkspace || calm()) return;
    // clearProps hands transforms back to CSS when done; rail buttons and sidebar items have CSS
    // transform transitions that otherwise fight the tween and leave them stuck part-way.
    const tl = gsap.timeline({ defaults: { ease: 'power3.out', clearProps: 'transform,opacity' } });
    tl.from('.shell > header', { y: -30, opacity: 0, duration: 0.6 })
      .from('.rail > *', { x: -24, opacity: 0, duration: 0.5, stagger: 0.04 }, '-=0.4')
      .from('.sidebar', { x: -40, opacity: 0, duration: 0.6 }, '-=0.5')
      .from('.side-item, .side-section > *', { x: -16, opacity: 0, duration: 0.4, stagger: 0.02 }, '-=0.4')
      .from('.main', { y: 30, opacity: 0, duration: 0.7 }, '-=0.6');
    return () => { tl.revert(); };
  }, [inWorkspace, snap?.workspace.id]);
  useEffect(() => {
    if (!inWorkspace || calm()) return;
    const rows = gsap.utils.toArray<HTMLElement>('.main .message-list .vrow > *').slice(-30);
    const tween = gsap.fromTo(rows, { y: 18, opacity: 0 }, { y: 0, opacity: 1, duration: 0.45, stagger: 0.025, ease: 'power3.out', clearProps: 'transform,opacity' });
    gsap.fromTo('.channel-head', { y: -10, opacity: 0 }, { y: 0, opacity: 1, duration: 0.4, ease: 'power2.out', clearProps: 'transform,opacity' });
    return () => { tween.kill(); };
  }, [inWorkspace, active, view]);

  if (resetting || siteRoute === 'reset') {
    const leaveReset = () => {
      window.history.replaceState(null, '', '/');
      setResetting(false);
      goSite('home');
    };
    const cancelReset = () => leaveReset();
    return <SignInStage onBack={cancelReset}><ResetPassword onDone={leaveReset} onCancel={cancelReset} /></SignInStage>;
  }
  // Signed in, but the server turned the person away: an unconfirmed email, a domain outside the
  // allowed list, the owner's approval pending, no invite, or removed from the organisation. These
  // show on the sign-in page with the server's message, an invite-code field and a Sign out button.
  // Nobody refused here is offered other workspaces or a way to create one.
  const blocked = !!authError && authError.code !== 'auth-required';
  if (!session || blocked || (authError && authError.code === 'auth-required')) {
    if (!ready) return <Boot status="Starting Relay…" />;
    return (
      <Login
        key={authError?.code ?? 'signin'}
        onBack={authError ? undefined : () => window.location.assign(landingUrl('/'))}
        invite={invite}
        onInvite={setInvite}
        error={authError?.message}
        signedIn={!!blocked}
        onSignOut={leave}
        initialMode={authError?.code === 'unverified' ? 'verify' : undefined}
        email={authError?.code === 'unverified' ? recall('relay.lastEmail') ?? undefined : undefined}
      />
    );
  }
  // Opening the app lands here: your own page, with the workspaces you can enter on the side.
  if (atHome && !snap) {
    if (!connected && !home.name && !workspaces.mine.length) return <Boot status="Connecting to Relay server…" hint="The server sleeps when idle and can take up to a minute to wake. This page keeps retrying on its own." />;
    return (
      <>
        {error && <div className="banner error" role="alert"><span>{error}</span><button className="icon-btn" aria-label="Dismiss" onClick={clearError}><Icon n="close" size={14} /></button></div>}
        <HomeScreen name={home.name} items={home.items} mine={workspaces.mine} lastWorkspace={lastWorkspace} send={send} onEnter={switchWorkspace} onSignOut={leave} connections={connections} found={found} onJoin={joinWith} />
      </>
    );
  }
  if (!snap) {
    return (
      <Boot
        status={connected ? 'Loading workspace…' : 'Connecting to Relay server…'}
        hint={connected ? undefined : 'The server sleeps when idle and can take up to a minute to wake. This page keeps retrying on its own.'}
      />
    );
  }

  const me = snap.users[snap.me];
  const channels = Object.values(snap.channels);
  const archivedChannels = channels.filter((c) => c.archived);
  const joined = channels.filter((c) => c.kind !== 'dm' && !c.archived && c.members.includes(snap.me));
  const browse = channels.filter((c) => c.kind === 'public' && !c.archived && !c.members.includes(snap.me));
  const dms = channels.filter((c) => c.kind === 'dm');
  const people = Object.values(snap.users).filter((u) => u.id !== snap.me && !u.bot && !u.inactive);
  const ch = snap.channels[active] ?? snap.channels.general ?? channels[0];
  const typingNow = Object.keys(typing[ch?.id] ?? {}).map((id) => snap.users[id]?.name).filter(Boolean);
  const isMember = ch?.members.includes(snap.me);
  // Relay Bot sits in the channels everyone starts in, but it is nobody's teammate.
  const humans = (ch?.members ?? []).filter((id) => !snap.users[id]?.bot);
  const starred = snap.starred.map((id) => snap.channels[id]).filter((c) => c && !c.archived);
  const starredIds = new Set(snap.starred);
  const level = ch ? levels.levelOf(ch.id) : 'mentions';

  const openChannel = (id: string) => {
    recordRecent(`ch:${id}`);
    go({ view: 'channel', channel: id });
    setPanel(null);
  };
  const showView = (v: View) => go({ view: v });
  const openPage = (id: string) => {
    pushRecent(id.split('.')[0]);
    go({ view: 'page', page: id });
  };
  const createPage = (parentId: string | null, space: string | null, options: NewPageOptions = {}) => {
    openAfterCreate.current = true;
    const where = space ? { teamspaceId: space, shared: true } : {};
    if (options.board) send({ t: 'boardCreate', parentId, ...where, title: '' });
    else if (options.db) send({ t: 'dbCreate', parentId, ...where, title: '', ...(typeof options.db === 'string' ? { preset: options.db } : {}) });
    else send({ t: 'pageCreate', parentId, ...where, ...(options.template ? { template: options.template } : {}) });
  };
  const toggleMenu = (m: Menu) => setMenu(menu === m ? null : m);
  type ChannelTarget = { to: 'starred' } | { to: 'channels' } | { to: 'section'; id: string; before?: string };
  // Dropping a channel on Starred stars it, on Channels returns it to the main list, on a section files it there
  // (before the channel it landed on, if any). Leaving Starred un-stars it, since a starred channel shows only there.
  const moveChannel = (id: string, target: ChannelTarget) => {
    const isStarred = starredIds.has(id);
    if (target.to === 'starred') {
      if (!isStarred) send({ t: 'star', channelId: id });
      return;
    }
    if (isStarred) send({ t: 'star', channelId: id });
    const next = snap.sections.map((sec) => {
      const ids = sec.channelIds.filter((x) => x !== id);
      if (target.to !== 'section' || sec.id !== target.id) return { ...sec, channelIds: ids };
      const at = target.before ? ids.indexOf(target.before) : -1;
      return { ...sec, channelIds: at < 0 ? [...ids, id] : [...ids.slice(0, at), id, ...ids.slice(at)] };
    });
    if (JSON.stringify(next) !== JSON.stringify(snap.sections)) send({ t: 'sections', sections: next });
  };
  const dropProps = (key: string, target: ChannelTarget) => ({
    onDragOver: (e: DragEvent) => { if (dragCh) { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'move'; if (dropKey !== key) setDropKey(key); } },
    onDragLeave: (e: DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null) && dropKey === key) setDropKey(null); },
    onDrop: (e: DragEvent) => { if (!dragCh) return; e.preventDefault(); e.stopPropagation(); moveChannel(dragCh, target); setDragCh(null); setDropKey(null); },
  });
  // Favorites start folded while there are none, so an empty section costs one line.
  const closed = (key: string) => collapsed[key] ?? (key === 'archived' || (key === 'starred' && starred.length === 0));
  // A folded section still shows what needs you: unread channels, and the open one.
  const inSection = (key: string, list: typeof channels) => (closed(key) || onlyUnread ? list.filter((c) => (unread[c.id] && levels.levelOf(c.id) !== 'mute') || (view === 'channel' && c.id === ch?.id)) : list);
  const section = (key: string, label: string, actions?: ReactNode) => {
    const isClosed = closed(key);
    return (
      <div
        className={`side-section ${dragCh && dropKey === `head:${key}` ? 'dnd-over' : ''}`}
        {...(key === 'starred' ? dropProps(`head:${key}`, { to: 'starred' }) : key === 'channels' ? dropProps(`head:${key}`, { to: 'channels' }) : snap.sections.some((sec) => sec.id === key) ? dropProps(`head:${key}`, { to: 'section', id: key }) : {})}
      >
        <button
          type="button"
          className={`side-toggle ${isClosed ? 'closed' : ''}`}
          aria-expanded={!isClosed}
          onClick={() => setCollapsed((c) => ({ ...c, [key]: !isClosed }))}
        >
          <span className="side-chevron"><Icon n="chevronDown" size={11} /></span>
          <span className="side-section-label">{label}</span>
        </button>
        {actions && <span className="side-section-actions">{actions}</span>}
      </div>
    );
  };
  const openThread = (id: string | null) => (id ? loadThread(id) : setPanel(null));
  // The panel says "not here" until the thread is in. What this tab has may lack its older replies.
  const loadThread = (id: string) => { if (!snap.messages.some((m) => m.id === id && !m.threadId) || snap.history[snap.messages.find((m) => m.id === id)!.channelId]) send({ t: 'openThread', id }); setPanel({ kind: 'thread', id }); };
  const markUnread = (m: Message) => {
    send({ t: 'markUnread', id: m.id });
    if (m.threadId && !m.inChannel) return setPanel(null);
    keptUnread.current = m.channelId;
    forgetRead(m.channelId);
    if (m.channelId === active) setUnreadAtOpen({ lastRead: m.ts - 1, newest: Infinity });
    toast('Marked as unread from here.');
  };
  const togglePanel = (kind: 'canvas' | 'list' | 'details') => setPanel(panel?.kind === kind ? null : { kind });

  let dmUnread = 0;
  for (const c of dms) if (levels.levelOf(c.id) !== 'mute') dmUnread += unread[c.id]?.count ?? 0;
  const pagesNew = snap.inbox.filter((i) => !i.read).length;
  const inboxCounts = { dms: dmUnread, threads: threadsNew, updates: pagesNew, mentions: totalUnread };
  const showInbox = (tab: InboxTab) => {
    setInboxTab(tab);
    showView(INBOX_TABS.find((t) => t.id === tab)!.view);
  };
  const openPipelineItem = (id: string) => { setPipelineItem(id); showView('pipelines'); };
  openPipelineItemRef.current = openPipelineItem;
  const openDecision = (id: string) => { setDecisionShown(id); showView('decisions'); };
  const ctx = { snap, send, typing, showInbox, inboxTab, inboxCounts, openThread, openChannel, openPipelineItem, openDecision, openMessage, loadThread, markUnread, messagePerson: (userId: string) => void dmWith(userId), analytics, calls, listen, online, epoch, connections };
  const admin = isAdmin(me);
  // What this person's role allows here. The server checks every one; this only hides what it would refuse.
  const may = (p: Permission) => snap.myPermissions.includes(p);
  const looksAfter = admin || (['manageWorkspace', 'manageRoles', 'inviteMembers', 'removeMembers', 'viewAnalytics'] as const).some(may);
  const sectioned = new Set(snap.sections.flatMap((sec) => sec.channelIds));
  const addSection = async () => {
    const name = await promptDialog({ title: 'New sidebar section', label: 'Section name', confirmLabel: 'Create' });
    if (name?.trim()) send({ t: 'sections', sections: [...snap.sections, { id: crypto.randomUUID(), name: name.trim(), channelIds: [] }] });
  };
  const removeSection = (id: string) => send({ t: 'sections', sections: snap.sections.filter((sec) => sec.id !== id) });
  const renameWorkspace = async () => {
    const name = await promptDialog({ title: 'Rename workspace', label: 'Workspace name', defaultValue: snap.workspace.name, confirmLabel: 'Rename' });
    if (name?.trim()) send({ t: 'renameWorkspace', name: name.trim() });
  };

  openChannelRef.current = openChannel;

  // Teammates are messaged at once; someone else (a guest's case) is asked to connect first.
  const dmWith = async (userId: string) => {
    const next = personAction(connections, snap.me, userId, teammates(me, snap.users[userId], snap.channels));
    const name = snap.users[userId] ? personLabel(snap.users[userId], snap.users) : 'this person';
    if (next.kind === 'requested') return toast(`Your request to ${name} is waiting for an answer.`);
    if (next.kind === 'blocked') return toast(`You blocked ${name}. Unblock them on Home, under Connections.`);
    if (next.kind === 'accept') {
      if (await confirmDialog({ title: `Accept ${name}’s request?`, message: 'You’ll be able to message each other.', confirmLabel: 'Accept' })) send({ t: 'connectAnswer', id: next.requestId, accept: true });
      return;
    }
    if (next.kind === 'connect') {
      if (await confirmDialog({ title: `Connect with ${name}?`, message: 'Direct messages open once they accept your request.', confirmLabel: 'Send request' })) send({ t: 'connect', userId });
      return;
    }
    if (!may('dmMembers') && userId !== snap.me && userId !== 'relaybot') return toast('Your role in this workspace can’t send direct messages.', 'error');
    const existing = dms.find((d) => d.members.includes(userId) && d.members.length === (userId === snap.me ? 1 : 2));
    if (existing) openChannel(existing.id);
    else {
      expected.current = { id: `dm-${[snap.me, userId].sort().join('-')}` };
      send({ t: 'openDM', userId });
    }
  };

  // Runs a command picked in the palette (ids from src/commands.ts). The palette has closed itself first.
  const runCommand = (id: string) => {
    const views: Record<string, View> = { 'go-home': 'channel', 'go-dms': 'dms', 'go-activity': 'activity', 'go-threads': 'threads', 'go-saved': 'saved', 'go-drafts': 'drafts', 'go-people': 'directory', 'go-calendar': 'calendar', 'go-pages': 'home', 'go-tasks': 'tasks', 'go-huddles': 'huddles', 'go-workflows': 'workflows', 'go-pipelines': 'pipelines', 'go-decisions': 'decisions', 'go-library': 'library', 'new-dm': 'dms' };
    if (id === 'go-activity') return showInbox('needs');
    if (views[id]) return showView(views[id]);
    switch (id) {
      case 'new-channel': return setModal('new');
      case 'set-status': return setModal('profile');
      case 'toggle-density': return appearance.setDensity(appearance.density === 'compact' ? 'comfortable' : 'compact');
      case 'theme-dark': return appearance.setTheme('apple-dark');
      case 'theme-light': return appearance.setTheme('apple');
      case 'shortcuts': return setModal('shortcuts');
      case 'admin-console': return openAdmin();
      case 'invite-people': return setModal('invite');
    }
  };

  // `zone` says where in the sidebar the item sits ('starred', 'channels', 'dms' or a section id), so a drop on it knows where to put the dragged channel.
  const sidebarItem = (c: (typeof channels)[number], zone?: string) => {
    const muted = levels.levelOf(c.id) === 'mute';
    const u = muted ? undefined : unread[c.id];
    const label = channelLabel(c, snap.users, snap.me);
    const other = c.kind === 'dm' ? c.members.find((m) => m !== snap.me) ?? snap.me : '';
    return (
      <button
        key={c.id}
        className={`side-item ${view === 'channel' && c.id === ch?.id ? 'active' : ''} ${u ? 'unread' : ''} ${muted ? 'muted' : ''} ${dragCh === c.id ? 'dnd-dragging' : ''} ${dragCh && dragCh !== c.id && dropKey === `item:${c.id}` ? 'dnd-over' : ''}`}
        onClick={() => openChannel(c.id)}
        {...(zone && c.members.includes(snap.me)
          ? {
              draggable: true,
              onDragStart: (e: DragEvent) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData(INTERNAL, c.id); e.dataTransfer.setData('text/plain', ''); setDragCh(c.id); },
              onDragEnd: () => { setDragCh(null); setDropKey(null); },
              ...dropProps(`item:${c.id}`, zone === 'starred' ? { to: 'starred' } : zone === 'channels' || zone === 'dms' ? { to: 'channels' } : { to: 'section', id: zone, before: c.id }),
            }
          : {})}
      >
        <span className="hash">{c.kind === 'dm' ? <Avatar user={snap.users[other]} size={18} online={snap.online.includes(other)} /> : c.kind === 'private' ? <Icon n="lock" size={14} /> : <Icon n="hash" size={14} />}</span>
        <span className="label">{label}</span>
        {snap.huddles.some((h) => h.channelId === c.id) && <span title="Huddle live"><Icon n="headphones" size={14} /></span>}
        {waiting.some((p) => p.startsWith(`${c.id}/`)) && <span className="side-muted" title="Unsent draft"><Icon n="pencil" size={13} /></span>}
        {muted && <span className="side-muted" title="Muted"><Icon n="bellOff" size={14} /></span>}
        {/* A number is something for you (a mention, or any direct message); a dot is just new. */}
        {u && (u.mentions > 0 || c.kind === 'dm') ? <span className="count" aria-label={`${u.mentions || u.count} unread`}>{u.mentions || u.count}</span> : u ? <span className="pip" role="img" aria-label="Unread" /> : null}
      </button>
    );
  };
  // Channels in the order the sidebar shows them: starred, then sections, then Channels, then DMs.
  const sidebarOrder = [
    ...starred.map((c) => c.id),
    ...snap.sections.flatMap((sec) => sec.channelIds.filter((id) => snap.channels[id]?.members.includes(snap.me) && !starredIds.has(id))),
    ...joined.filter((c) => !sectioned.has(c.id) && !starredIds.has(c.id)).map((c) => c.id),
    ...dms.filter((c) => !starredIds.has(c.id)).map((c) => c.id),
  ];
  const unreadCounts: Record<string, number> = {};
  for (const [cid, u] of Object.entries(unread)) if (levels.levelOf(cid) !== 'mute') unreadCounts[cid] = u.count;
  shortcutKey.current = (e: KeyboardEvent) => {
    const mod = e.metaKey || e.ctrlKey;
    const target = e.target as HTMLElement | null;
    const typingInField = !!target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);
    // Alt+arrows belong to the field (word/line movement) while typing, and to a view that already used them (moving
    // a calendar event or reordering Home's cards); only claimed when there is a channel to go to.
    if (e.altKey && !mod && !typingInField && !e.defaultPrevented && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      const to = nextChannel(sidebarOrder, view === 'channel' ? active : '', e.key === 'ArrowDown' ? 1 : -1, e.shiftKey, unreadCounts);
      if (to) { e.preventDefault(); openChannel(to); }
      return;
    }
    // Not while any dialog is open: App-level modals, the palette (the 'search' modal), or a dialog a view opened itself.
    const dialogOpen = !!modal || !!document.querySelector('[role="dialog"], [aria-modal="true"]');
    if (mod && e.shiftKey && !dialogOpen && e.key.toLowerCase() === 'k') { e.preventDefault(); return showView('dms'); }
    if (mod && e.shiftKey && !dialogOpen && e.key.toLowerCase() === 'a') { e.preventDefault(); return showInbox('needs'); }
    // Esc from a field inside the right panel (the thread reply composer, say) closes the panel too.
    const fieldOutsidePanel = typingInField && !target?.closest('.panel');
    if (e.key === 'Escape' && navOpen && !dialogOpen && !menu && !e.defaultPrevented) return closeNav();
    if (e.key === 'Escape' && panel && !modal && !menu && !fieldOutsidePanel && !e.defaultPrevented) return setPanel(null);
    // A whiteboard has a list of its own.
    const onBoard = !!(e.target as Element | null)?.closest?.('.wb') || (e.target === document.body && !!document.querySelector('.wb'));
    if (e.key === '?' && !mod && !e.altKey && !typingInField && !modal && !onBoard) { e.preventDefault(); setModal('shortcuts'); }
  };
  // Someone new gets a short guide in the first channel they see, until they finish or dismiss it.
  const newHere = !!ch && ch.id === 'general' && !!connections && !connections.me.onboarded;
  const firstStep = (id: Exclude<StepId, 'alerts'>) => {
    if (id === 'message') document.querySelector<HTMLElement>('.main .composer textarea')?.focus();
    else if (id === 'profile') setModal('profile');
    else if (id === 'teammate') showView('directory');
    else if (id === 'invite') setModal('invite');
    else {
      setShowBrowse(true);
      setSideCollapsed(false);
      setCollapsed((c) => ({ ...c, channels: false }));
      if (phone) openNav();
    }
  };
  const channelEmpty = channelMessages.filter((m) => !m.system && m.userId !== 'relaybot').length === 0;

  // The sidebar: an icon rail when collapsed on a wide screen, the full Figma layout otherwise.
  const rail = sideCollapsed && !phone;
  const company = companyRows({
    admin: may('viewAnalytics'),
    updates: totalUnread + pagesNew,
    threads: threadsNew,
    drafts: waiting.length,
    directMessages: dmUnread,
    liveHuddles: snap.huddles.length,
    flagged: snap.admin?.flags.length ?? 0,
    handoffs: snap.pipelines.waiting,
    decisionsDue: (snap.decisions ?? []).filter((d) => d.status === 'open' && d.owner === snap.me && !!d.due && d.due <= localDay()).length,
  });
  const activeRow: CompanyRow | null = isInboxView(view) ? 'activity' : (['home', 'directory', 'huddles', 'saved', 'drafts', 'calendar', 'workflows', 'pipelines', 'decisions'] as const).find((v) => v === view) ?? null;
  const pickRow = (id: CompanyRow) => (id === 'analytics' ? openAdmin() : id === 'activity' ? showInbox('needs') : showView(id));
  const createWorkspace = async () => {
    setMenu(null);
    const name = await promptDialog({ title: 'Create a workspace', message: 'A private space for your company. Only people you invite can join.', label: 'Workspace name', placeholder: 'Acme Inc', confirmLabel: 'Create', validate: (v) => (v.trim().length > 40 ? 'Use 40 characters or fewer.' : '') });
    if (name?.trim()) send({ t: 'createWorkspace', name: name.trim() });
  };
  const openAdmin = (tab?: AdminTab) => { setAdminStart(tab); setModal('admin'); setMenu(null); };
  const pick = (run: () => void) => () => { setMenu(null); run(); };
  // The ⋯ menu: the design's workspace items first (each opens the real screen for it), then the rest.
  const workspaceMenu = (
    <>
      {looksAfter && <button role="menuitem" onClick={() => openAdmin()}><Icon n="settings" size={15} /> Workspace settings</button>}
      <button role="menuitem" onClick={pick(() => setModal('spaces'))}><Icon n="sitemap" size={15} /> Space structure</button>
      {seesAdminTab(snap.myPermissions, 'members') && <button role="menuitem" onClick={() => openAdmin('members')}><Icon n="users" size={15} /> Manage members</button>}
      {seesAdminTab(snap.myPermissions, 'roles') && <button role="menuitem" onClick={() => openAdmin('roles')}><Icon n="shield" size={15} /> Permissions &amp; access</button>}
      <button role="menuitem" onClick={pick(() => setModal('profile'))}><Icon n="sliders" size={15} /> Preferences</button>
      <hr />
      <button role="menuitem" aria-haspopup="menu" onClick={() => setMenu('switcher')}><Icon n="external" size={15} /> Switch workspace<span className="sb-menu-go" aria-hidden><Icon n="chevronRight" size={12} /></span></button>
      <button role="menuitem" onClick={createWorkspace}><Icon n="plus" size={15} /> Create workspace</button>
      <hr />
      <button role="menuitem" onClick={pick(() => setModal('invite'))}><Icon n="userPlus" size={15} /> Invite people to {snap.workspace.name}</button>
      {may('manageChannels') && <button role="menuitem" onClick={pick(() => setModal('new'))}><Icon n="hash" size={15} /> Create a channel</button>}
      <button role="menuitem" onClick={pick(() => showView('drafts'))}><Icon n="clock" size={15} /> Drafts and scheduled{snap.scheduled.length ? ` (${snap.scheduled.length})` : ''}</button>
      <button role="menuitem" onClick={pick(addSection)}><Icon n="folder" size={15} /> New sidebar section</button>
      <button role="menuitem" onClick={pick(() => setModal('plan'))}><Icon n="gem" size={15} /> Plan</button>
      <button role="menuitem" onClick={pick(() => window.open(landingUrl('/help'), '_blank', 'noopener'))}><Icon n="globe" size={15} /> Help center</button>
      {may('manageWorkspace') && <button role="menuitem" onClick={pick(renameWorkspace)}><Icon n="pencil" size={15} /> Rename workspace</button>}
      <button role="menuitem" onClick={pick(goHome)}><Icon n="home" size={15} /> Back to Home</button>
      <hr />
      <button role="menuitem" className="danger" onClick={async () => { setMenu(null); if (await confirmDialog({ title: `Leave ${snap.workspace.name}?`, message: 'You can rejoin later if it is open or you have an invite.', confirmLabel: 'Leave', danger: true })) send({ t: 'leaveWorkspace' }); }}><Icon n="logout" size={15} /> Leave workspace</button>
      <button role="menuitem" className="danger" onClick={async () => { setMenu(null); if (await confirmDialog({ title: `Delete your account in ${snap.workspace.name}?`, message: 'Your messages stay but show "Deleted user", and your saved items, reminders and settings here are erased. This cannot be undone.', confirmLabel: 'Delete account', danger: true })) send({ t: 'deleteMyAccount' }); }}><Icon n="trash" size={15} /> Delete my account</button>
      <button role="menuitem" className="danger" onClick={leave}><Icon n="logout" size={15} /> Sign out</button>
    </>
  );

  // On a wide screen a channel has no top bar: its head carries history and Do Not Disturb instead (UI audit
  // S1), so those render in both places and CSS shows one. A collapsed sidebar is a rail there, with its own
  // expand button.
  const openSidebar = <button className="icon-btn side-toggle-top apple-only" aria-label="Open sidebar" title="Open sidebar (Ctrl+\)" onClick={() => setSideCollapsed(false)}><Icon n="panelLeft" /></button>;
  const historyNav = (
    <div className="history-nav">
      <button className="icon-btn" aria-label="Back" disabled={history.at === 0} onClick={() => setHistory((h) => ({ ...h, at: Math.max(0, h.at - 1) }))}><Icon n="back" /></button>
      <button className="icon-btn" aria-label="Forward" disabled={history.at >= history.stack.length - 1} onClick={() => setHistory((h) => ({ ...h, at: Math.min(h.stack.length - 1, h.at + 1) }))}><Icon n="chevronRight" /></button>
    </div>
  );
  const levelItems = ch && (
    <>
      <p className="menu-title">Notify me about…</p>
      {(['all', 'mentions', 'mute'] as ChannelLevel[]).map((l) => (
        <button key={l} role="menuitemradio" aria-checked={level === l} className={level === l ? 'checked' : ''} onClick={() => { levels.setLevel(ch.id, l); setMenu(null); }}>{level === l && <Icon n="check" size={14} />} {LEVEL_LABEL[l]}</button>
      ))}
    </>
  );
  const dndItems = (
    <>
      <p className="menu-title">{dnd.paused ? `Paused until ${untilLabel(dnd.until)}` : dnd.quiet ? 'Your quiet hours are on' : 'Pause notifications for…'}</p>
      {dndPresets().map((p) => (
        <button key={p.label} role="menuitem" onClick={() => { dnd.setUntil(p.until); setMenu(null); }}>{p.label}</button>
      ))}
      {dnd.paused && <button role="menuitem" className="danger" onClick={() => { dnd.setUntil(0); setMenu(null); }}>Resume notifications</button>}
      {alerts.permission === 'denied' && <p className="menu-note">Alerts are blocked in this browser. Allow them in site settings to get notified.</p>}
    </>
  );
  // A moon, not a bell: the channel head's bell is the channel's own notification level.
  const dndControl = (
    <div className="menu-anchor dnd-anchor">
      <button
        className={`icon-btn ${dnd.active ? 'lit' : ''}`}
        aria-label="Do not disturb"
        aria-expanded={menu === 'dnd'}
        title={dnd.paused ? `Notifications paused until ${untilLabel(dnd.until)}` : dnd.quiet ? 'Quiet hours are on' : 'Pause notifications'}
        onClick={() => toggleMenu('dnd')}
      >
        <Icon n="moon" />
      </button>
      {menu === 'dnd' && <div className="menu" role="menu">{dndItems}</div>}
    </div>
  );
  const mayArchive = !!ch && ch.kind !== 'dm' && ch.id !== 'general' && (may('manageWorkspace') || ch.createdBy === snap.me);
  const archiveChannel = async () => {
    if (await confirmDialog({ title: `Archive #${ch.name}?`, message: 'Everyone can still read and search it, but nobody can post. You can bring it back at any time.', confirmLabel: 'Archive' })) send({ t: 'archive', channelId: ch.id, on: true });
  };
  const channelShown = !!ch && (view === 'channel' || (view === 'page' && !place.page));

  return (
    <Ctx.Provider value={ctx}>
      <CallOverlay />
      <div
        className={`shell ${navOpen ? 'nav-open' : ''} ${panel ? 'has-panel' : ''} ${sideCollapsed ? 'side-collapsed' : ''} ${channelShown ? 'in-channel' : ''} ${readingBack && !navOpen && view === 'channel' ? 'reading-back' : ''}`}
        style={{ '--side': rail ? 'var(--sb-rail-w)' : `${sideW}px` } as CSSProperties}
        onClick={() => menu && setMenu(null)}
      >
        <header className="topbar">
          <button className="icon-btn nav-toggle" aria-label={navOpen ? 'Close menu' : 'Open menu'} aria-expanded={navOpen} onClick={navOpen ? closeNav : openNav}><Icon n="menu" /></button>
          {openSidebar}
          {historyNav}
          <nav className="crumbs apple-only" aria-label="Where you are">
            <span>{snap.workspace.name}</span><i aria-hidden>/</i>
            <span aria-current="page">{view === 'page' && (() => { const pn = snap.pages.find((x) => x.id === place.page); return pn ? `${pn.icon || (pn.kind === 'board' ? '🎨' : pn.kind === 'database' ? '🗂️' : '📄')} ` : ''; })()}{title}</span>
          </nav>
          <button className="omnibar" onClick={() => setModal('search')}>
            <span aria-hidden>⌕</span>
            <span className="grow">Search {snap.workspace.name}</span>
            <kbd>Ctrl K</kbd>
          </button>
          <div className="topbar-actions" onClick={(e) => e.stopPropagation()}>
            {dndControl}
          </div>
        </header>

      <div className="app">
        <aside ref={sideRef} className={`sidebar sb ${rail ? 'sb-rail' : ''}`} inert={phone && !navOpen} onKeyDown={phone ? trapTab : undefined} onClick={(e) => { e.stopPropagation(); if (menu && !(e.target as HTMLElement).closest('.menu-anchor')) setMenu(null); }} aria-label="Sidebar">
          <SidebarBrand rail={rail} phone={phone} onToggle={() => (phone ? closeNav() : setSideCollapsed((c) => !c))} />
          <WorkspaceSwitcher
            snap={snap}
            mine={workspaces.mine}
            rail={rail}
            open={menu === 'switcher' || menu === 'workspace' ? menu : null}
            onOpen={(m) => toggleMenu(m)}
            onSwitch={(id) => { setMenu(null); if (id !== snap.workspace.id) switchWorkspace(id); }}
            onCreate={createWorkspace}
            onManage={() => { setMenu(null); goHome(); }}
            moreItems={workspaceMenu}
          />
          <SidebarSearch rail={rail} onOpen={() => setModal('search')} />
          <SideScroll rail={rail} openRow={`${view} ${view === 'page' ? place.page : active}`}>
            <CompanyNav rows={company} active={activeRow} rail={rail} more={collapsed.more === false} onMore={() => setCollapsed((c) => ({ ...c, more: c.more === false }))} onPick={pickRow} />
            {rail ? (
              <RailSpaces spaces={snap.teamspaces} onNew={() => setModal('spaces')} onPick={() => setSideCollapsed(false)} />
            ) : (
            <PageTree nodes={snap.pages} favorites={snap.pageFavorites} teamspaces={snap.teamspaces} me={snap.me} admin={admin} current={view === 'page' ? place.page ?? null : null} send={send} onOpen={openPage} onCreate={createPage} onLibrary={() => showView('library')} onManageSpaces={() => setModal('spaces')} between={<>

            <div className="side-filter"><button type="button" aria-pressed={onlyUnread} onClick={() => setOnlyUnread((v) => !v)}>{onlyUnread ? 'Showing unread only' : 'Show unread only'}</button></div>
            {section('starred', 'Favorites')}
            {inSection('starred', starred).map((c) => sidebarItem(c, 'starred'))}
            {!closed('starred') && starred.length === 0 && <p className="muted small side-hint">Star a channel, or drag one here.</p>}

            {snap.sections.map((sec) => (
              <div key={sec.id}>
                {section(sec.id, sec.name, <button className="icon-btn section-add-btn" title="Remove section (its channels move back to Channels)" aria-label={`Remove section ${sec.name}`} onClick={() => removeSection(sec.id)}><Icon n="close" size={12} /></button>)}
                {inSection(sec.id, sec.channelIds.map((id) => snap.channels[id]).filter((c) => c && !c.archived && c.members.includes(snap.me) && !starredIds.has(c.id))).map((c) => sidebarItem(c, sec.id))}
                {!closed(sec.id) && sec.channelIds.length === 0 && <p className="muted small side-hint">Drag channels onto this name.</p>}
              </div>
            ))}
            {section('channels', 'Channels', may('manageChannels') ? <button className="icon-btn section-add-btn" title="New channel" aria-label="New channel" onClick={() => setModal('new')}><Icon n="plus" size={12} /></button> : undefined)}
            {inSection('channels', joined.filter((c) => !sectioned.has(c.id) && !starredIds.has(c.id))).map((c) => sidebarItem(c, 'channels'))}
            {!collapsed.channels && !onlyUnread && (
              <div className="menu-anchor">
                <button className="side-item add" onClick={() => toggleMenu('addChannel')}><span className="hash"><Icon n="plus" size={13} /></span><span className="label">Add channels</span></button>
                {menu === 'addChannel' && (
                  <div className="menu inline" role="menu">
                    {may('manageChannels') && <button role="menuitem" onClick={() => { setModal('new'); setMenu(null); }}>Create a new channel</button>}
                    <button role="menuitem" onClick={() => { setShowBrowse((b) => !b); setMenu(null); }}>{showBrowse ? 'Hide' : 'Browse'} channels{browse.length ? ` (${browse.length})` : ''}</button>
                  </div>
                )}
              </div>
            )}
            {!collapsed.channels && !onlyUnread && showBrowse && browse.map((c) => sidebarItem(c))}
            {!onlyUnread && archivedChannels.length > 0 && <>
              {section('archived', 'Archived')}
              {!closed('archived') && archivedChannels.map((c) => sidebarItem(c))}
            </>}

            {section('dms', 'Direct messages')}
            {inSection('dms', dms.filter((c) => !starredIds.has(c.id))).map((c) => sidebarItem(c, 'dms'))}
            {!collapsed.dms && !onlyUnread && people.filter((u) => !dms.some((d) => d.members.includes(u.id))).slice(0, 8).map((u) => (
              <button key={u.id} className="side-item" onClick={() => dmWith(u.id)}>
                <span className="hash"><Avatar user={u} size={18} online={snap.online.includes(u.id)} /></span>
                <span className="label">{personLabel(u, snap.users)}</span>
              </button>
            ))}
            {!collapsed.dms && <button className="side-item add" onClick={() => setModal('invite')}><span className="hash"><Icon n="plus" size={13} /></span><span className="label">Invite people</span></button>}

            {section('apps', 'Apps')}
            {!collapsed.apps && (
              <button className="side-item" onClick={() => dmWith('relaybot')}>
                <span className="hash"><Avatar user={snap.users.relaybot} size={18} /></span><span className="label">Relay Bot</span>
              </button>
            )}
            </>} />
            )}
          </SideScroll>
          <SidebarUser me={me} customRole={snap.roles.find((r) => !r.builtIn && r.id === me?.customRole)?.name} connected={connected} dndActive={dnd.active} rail={rail} onOpen={() => setModal('profile')} controls={<>
              <button
                className={`discord-ctrl-btn ${micMuted ? 'muted' : ''}`}
                title={micMuted ? 'Unmute microphone' : 'Mute microphone'}
                aria-label="Mute microphone"
                aria-pressed={micMuted}
                onClick={() => calls.setMuted(!micMuted)}
              >
                <Icon n={micMuted ? 'micOff' : 'mic'} size={18} />
              </button>
              <button
                className={`discord-ctrl-btn ${deafened ? 'muted' : ''}`}
                title={deafened ? 'Undeafen audio' : 'Deafen audio'}
                aria-label="Deafen audio"
                aria-pressed={deafened}
                onClick={() => calls.setDeafened(!deafened)}
              >
                <Icon n={deafened ? 'volumeX' : 'headphones'} size={18} />
              </button>
          </>} />
          <SideResize width={sideW} min={SIDE_MIN} max={SIDE_MAX} dragging={resizing} onStart={startResize} onWidth={(w) => setSideW(clampSide(w))} onReset={() => setSideW(SIDE_DEFAULT)} />
        </aside>
        <button className="nav-scrim" aria-label="Close menu" tabIndex={-1} onClick={closeNav} />

        <main className="main" inert={phone && navOpen}>
          <Backdrop bg={appearance.background} dim={appearance.dim} />
          {!connected && <div className="banner" role="status">Reconnecting…</div>}
          {error && <div className="banner error" role="alert"><span>{error}</span><button className="icon-btn" aria-label="Dismiss" onClick={clearError}><Icon n="close" size={14} /></button></div>}
          {view === 'page' && place.page ? (snap.pages.find((n) => n.id === place.page)?.kind === 'board'
            ? <WhiteboardView key={place.page} pageId={place.page} onOpen={openPage} />
            : <PageView key={place.page} pageId={place.page} onOpen={openPage} onGone={() => go({ view: 'channel' })} />)
            : view === 'home' ? <HomeView onOpen={openPage} onNew={(db) => createPage(null, null, db ? { db: true } : {})} onLibrary={() => showView('library')} onCalendar={() => showView('calendar')} onInbox={() => showInbox('needs')} onTasks={() => showView('tasks')} />
            : view === 'calendar' ? <CalendarApp onOpen={openPage} onPipelineItem={openPipelineItem} />
            : view === 'library' ? <LibraryView onOpen={openPage} />
            : view === 'workflows' ? <WorkflowsView />
            : view === 'tasks' ? <MyTasksView onOpenPage={openPage} />
            : view === 'decisions' ? <DecisionsView openDecision={decisionShown} onOpened={() => setDecisionShown(null)} />
            : view === 'pipelines' ? <PipelinesView openItem={pipelineItem} onOpened={() => setPipelineItem(null)} onOpenAdmin={openAdmin} />
            : view === 'threads' ? <ThreadsView />
            : view === 'activity' ? <InboxView onOpen={openPage} />
            : view === 'saved' ? <SavedView />
            : view === 'drafts' ? <DraftsView />
            : view === 'dms' ? <DmsView onNew={() => showView('directory')} />
            : view === 'directory' ? <DirectoryView onMessage={dmWith} />
            : view === 'huddles' ? <HuddlesView />
            : ch ? (
            <>
              <header className="channel-head">
                <div className="channel-head-top">
                  <div className="head-nav">{historyNav}</div>
                  <button className="icon-btn head-menu" aria-label="Show channels" onClick={() => setNavOpen(!navOpen)}><Icon n="menu" /></button>
                  <div className="channel-title">
                    <h2>
                      {ch.kind !== 'dm' && (
                        <button className={`star-btn ${starredIds.has(ch.id) ? 'on' : ''}`} aria-label={starredIds.has(ch.id) ? 'Unstar channel' : 'Star channel'} aria-pressed={starredIds.has(ch.id)} onClick={() => send({ t: 'star', channelId: ch.id })}><Icon n="star" fill={starredIds.has(ch.id)} size={15} /></button>
                      )}
                      <button className="title-btn" title={`${channelLabel(ch, snap.users, snap.me)}: details`} onClick={() => togglePanel('details')}>
                        {ch.kind !== 'dm' && <span className="channel-prefix">{ch.kind === 'private' ? <Icon n="lock" size={14} /> : '#'}</span>}
                        <span className="channel-name">{channelLabel(ch, snap.users, snap.me)}</span>
                      </button>
                    </h2>
                    {/* Cut to what fits; pressing it shows all of it in the details. */}
                    {ch.topic && <button className="topic" title={ch.topic} onClick={() => togglePanel('details')}>{ch.topic}</button>}
                  </div>
                  <nav className="channel-tabs" aria-label="Channel views" onClick={(e) => e.stopPropagation()}>
                    {([
                      { label: 'Messages', icon: 'message', on: !panel || panel.kind === 'thread' || panel.kind === 'details', run: () => setPanel(null) },
                      { label: 'Canvas', icon: 'file', on: panel?.kind === 'canvas', run: () => togglePanel('canvas') },
                      { label: 'List', icon: 'checkSquare', on: panel?.kind === 'list', run: () => togglePanel('list') },
                    ] as const).map((t) => (
                      <button key={t.label} className={t.on ? 'on' : ''} aria-current={t.on ? 'true' : undefined} title={t.label} onClick={t.run}><Icon n={t.icon} size={14} /> <span className="tab-label">{t.label}</span></button>
                    ))}
                    <button title="Recap: post a summary of this channel" onClick={() => send({ t: 'send', channelId: ch.id, text: '/summarize' })}><Icon n="sparkles" size={14} /> <span className="tab-label">Recap</span></button>
                  </nav>
                  <div className="head-actions" onClick={(e) => e.stopPropagation()}>
                    <button className="member-stack" title={`Members (${humans.length})`} aria-label={`Members: ${humans.length}`} onClick={() => togglePanel('details')}>
                      <span className="member-avatars">
                        {humans.slice(0, 3).map((id) => <Avatar key={id} user={snap.users[id]} size={20} />)}
                      </span>
                      <b className="member-count">{humans.length}</b>
                    </button>
                    <button className="icon-btn head-icon" title="Start a huddle" aria-label="Start a huddle" onClick={() => send({ t: 'huddle', channelId: ch.id, action: 'join' })}><Icon n="headphones" size={15} /></button>
                    <div className="menu-anchor head-bell">
                      <button className={`icon-btn head-icon ${level !== 'mentions' ? 'lit' : ''}`} title={`Notifications: ${LEVEL_LABEL[level]}`} aria-label="Channel notifications" aria-expanded={menu === 'bell'} onClick={() => toggleMenu('bell')}>{level === 'mute' ? <Icon n="bellOff" size={15} /> : <Icon n="bell" size={15} />}</button>
                      {menu === 'bell' && <div className="menu" role="menu">{levelItems}</div>}
                    </div>
                    {/* What a narrow head has no room for (stylesheet: Channel head) is in here as well. */}
                    <div className="menu-anchor">
                      <button className="icon-btn head-icon" title="More" aria-label="More channel actions" aria-haspopup="menu" aria-expanded={menu === 'channel'} onClick={() => toggleMenu('channel')}><Icon n="more" size={15} /></button>
                      {menu === 'channel' && (
                        <div className="menu" role="menu">
                          <button role="menuitem" onClick={pick(() => setPanel({ kind: 'details' }))}><Icon n="user" size={15} /> {ch.kind === 'dm' ? 'Conversation' : 'Channel'} details</button>
                          {ch.kind !== 'dm' && <button role="menuitem" onClick={pick(() => send({ t: 'star', channelId: ch.id }))}><Icon n="star" size={15} fill={starredIds.has(ch.id)} /> {starredIds.has(ch.id) ? 'Remove from Favorites' : 'Add to Favorites'}</button>}
                          {ch.kind !== 'dm' && <button role="menuitem" onClick={pick(() => setModal('invite'))}><Icon n="userPlus" size={15} /> Invite teammates</button>}
                          <button role="menuitem" onClick={pick(() => setModal('search'))}><Icon n="search" size={15} /> Search</button>
                          <button role="menuitem" onClick={pick(() => showView('workflows'))}><Icon n="zap" size={15} /> Add a workflow</button>
                          {mayArchive && !ch.archived && <button role="menuitem" onClick={pick(() => void archiveChannel())}><Icon n="archive" size={15} /> Archive channel</button>}
                          <div className="menu-narrow"><hr />{levelItems}</div>
                          <div className="menu-phone"><hr />{dndItems}</div>
                        </div>
                      )}
                    </div>
                    <span className="head-dnd">{dndControl}</span>
                  </div>
                </div>
              </header>
              <HuddleBar channelId={ch.id} />
              {newHere && <FirstSteps onStep={firstStep} />}
              {channelEmpty && !newHere && ch.kind !== 'dm' && (
                <div className="starter">
                  <div className="starter-head">
                    <h3>Welcome to #{ch.name}</h3>
                    <p className="muted">{ch.topic ? ch.topic.replace(/[.!?]?$/, '.') : 'This is the very beginning of the channel.'} Here are a few ways to get it going.</p>
                  </div>
                  <div className="starter-cards">
                    <button className="starter-card c1" onClick={() => setPanel({ kind: 'canvas' })}>
                      <strong>Write a canvas</strong><small>A shared doc for plans and notes</small>
                      <span className="starter-art" aria-hidden><i /><i /><i /></span>
                    </button>
                    <button className="starter-card c2" onClick={() => showView('workflows')}>
                      <strong>Start from a template</strong><small>Standups, triage, help desk and more</small>
                      <span className="starter-art" aria-hidden><i /><i /><i /></span>
                    </button>
                    <button className="starter-card c3" onClick={() => setModal('invite')}>
                      <strong>Invite teammates</strong><small>Bring your whole team in</small>
                      <span className="starter-art people" aria-hidden><i /><i /><i /></span>
                    </button>
                  </div>
                </div>
              )}
              {channelMessages.length === 0 && ch.kind === 'dm' ? (
                <div className="empty">
                  <div className="empty-mark" aria-hidden><Icon n="message" size={28} /></div>
                  <h3>This is the very beginning of your conversation</h3>
                  <p className="muted">Say hi, share a file, or try <code>/remind me stretch in 10m</code>.</p>
                </div>
              ) : (
                <MessageList messages={channelMessages} lastReadAtOpen={unreadAtOpen.lastRead} newestAtOpen={unreadAtOpen.newest} onOlder={snap.history[active] ? () => loadOlder(active) : undefined} onReadingBack={setReadingBack} jumpTo={jump} />
              )}
              <div className="typing">
                {typingNow.length > 0 && (
                  <span className="typing-note">
                    <i className="typing-dots" aria-hidden><b /><b /><b /></i>
                    {`${typingNow.join(', ')} ${typingNow.length > 1 ? 'are' : 'is'} typing`}
                  </span>
                )}
              </div>
              {ch.archived ? (
                <div className="join-bar">
                  <span><Icon n="archive" /> #{ch.name} is archived. You can read and search it, and nobody can post.</span>
                  {mayArchive && <button className="send-btn" onClick={() => send({ t: 'archive', channelId: ch.id, on: false })}>Bring it back</button>}
                </div>
              ) : (isMember || ch.kind === 'dm') && !canPost(ch, me) ? (
                <div className="join-bar">
                  <span><Icon n="megaphone" /> Only admins can post in #{ch.name}. You can still reply in threads.</span>
                </div>
              ) : isMember || ch.kind === 'dm' ? (
                <Composer
                  key={`${snap.workspace.id}/${ch.id}`}
                  channelId={ch.id}
                  placeholder={`Message ${ch.kind === 'dm' ? channelLabel(ch, snap.users, snap.me) : '#' + ch.name}`}
                  onSchedule={(text, done) => setModal({ schedule: text, done })}
                />
              ) : (
                <div className="join-bar">
                  <span>You're previewing #{ch.name}</span>
                  <button className="send-btn" onClick={() => send({ t: 'join', channelId: ch.id })}>Join channel</button>
                </div>
              )}
            </>
          ) : null}
          {alerts.permission === 'default' && !bannerHidden && (
            <div className="alert-banner" role="status">
              <span><Icon n="bell" /> Relay needs your permission to send notifications.</span>
              <button className="link-btn" onClick={() => void alerts.request().then(() => enablePush(send)).catch((err: Error) => toast(`Couldn’t turn on notifications: ${err.message}`, 'error'))}>Enable notifications</button>
              <button className="icon-btn" aria-label="Dismiss" onClick={() => { setBannerHidden(true); localStorage.setItem('relay.alertBanner', 'hidden'); }}>×</button>
            </div>
          )}
        </main>

        {panel?.kind === 'thread' && <ThreadPanel key={panel.id} parentId={panel.id} onClose={() => setPanel(null)} />}
        {/* Keyed by channel: going back or forward with a panel open must not carry one channel's text into the next. */}
        {panel?.kind === 'canvas' && ch && <CanvasPanel key={ch.id} channelId={ch.id} onClose={() => setPanel(null)} />}
        {panel?.kind === 'list' && ch && <ListPanel key={ch.id} channelId={ch.id} onClose={() => setPanel(null)} />}
        {panel?.kind === 'details' && ch && <DetailsPanel key={ch.id} channelId={ch.id} onClose={() => setPanel(null)} />}
      </div>

        {/* The first tab opens and closes the sidebar, where every other place is. */}
        <nav className="tabbar" aria-label="Main">
          <button className={navOpen ? 'on' : ''} aria-expanded={navOpen} onClick={navOpen ? closeNav : openNav}><Icon n="menu" size={20} /><span>Menu</span></button>
          {([{ id: 'dms', label: PLACE_NAME.dms, icon: 'message', badge: dmUnread }, { id: 'activity', label: PLACE_NAME.activity, icon: 'inbox', badge: totalUnread + pagesNew + threadsNew }, { id: 'saved', label: PLACE_NAME.saved, icon: 'bookmark', badge: 0 }] as const).map((row) => {
            const { id } = row;
            const on = !navOpen && (view === id || (id === 'activity' && view !== 'dms' && isInboxView(view)));
            return <button key={id} className={on ? 'on' : ''} aria-current={on ? 'page' : undefined} onClick={() => (id === 'activity' ? showInbox('needs') : showView(id))}><Icon n={row.icon} size={20} /><span>{row.label}</span>{row.badge > 0 && <b className="rail-badge" aria-label={`${row.badge} unread`}>{row.badge > 99 ? '99+' : row.badge}</b>}</button>;
          })}
          <button aria-haspopup="dialog" onClick={() => setModal('profile')}><Icon n="user" size={20} /><span>You</span></button>
        </nav>
      </div>

      {modal === 'search' && (
        <SearchPalette
          onClose={() => setModal(null)}
          onOpenPage={openPage}
          onCommand={runCommand}
          onPerson={dmWith}
          isAdmin={admin}
          here={view === 'channel' ? `ch:${ch?.id}` : view === 'page' ? `p:${place.page}` : ''}
          onPick={(cid, tid) => {
            openChannel(cid);
            if (tid) setPanel({ kind: 'thread', id: tid });
            setModal(null);
          }}
        />
      )}
      {modal === 'spaces' && <TeamspaceModal onClose={() => setModal(null)} />}
      {modal === 'new' && <NewChannelModal onCreate={() => { expected.current = { notAmong: new Set(Object.keys(snap.channels)) }; }} onClose={() => setModal(null)} />}
      {modal === 'profile' && (
        <UserSettings
          onClose={() => setModal(null)}
          appearance={appearance}
          onSignOut={leave}
          onGo={(to) => (to === 'admin' ? openAdmin() : to === 'members' || to === 'roles' ? openAdmin(to) : setModal(to))}
        />
      )}
      {modal === 'shortcuts' && <ShortcutsModal onClose={() => setModal(null)} />}
      {modal === 'plan' && <PlanModal onClose={() => setModal(null)} />}
      {modal === 'admin' && looksAfter && <AdminModal start={adminStart} onClose={() => { setModal(null); setAdminStart(undefined); }} />}
      {modal === 'invite' && <InviteModal snap={snap} send={send} onClose={() => setModal(null)} />}
      <TermsGate />
      {typeof modal === 'object' && modal && 'schedule' in modal && ch && (
        <SchedulePicker text={modal.schedule} channelId={ch.id} onScheduled={modal.done} onClose={() => setModal(null)} />
      )}
    </Ctx.Provider>
  );
}
