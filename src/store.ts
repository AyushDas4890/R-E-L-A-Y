import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { endPushOnSignOut } from './pushClient.ts';
import { isFor } from './callouts.ts';
import { notePeeked } from './peeked.ts';
import { usePrefs } from './notify.ts';
import { currentSession, SESSION_EVENT, signOutHere } from './auth.ts';
import { dropWorkspaceLink, readWorkspaceLink, subjectOf } from './session.ts';
import { TAB, outbox } from './outbox.ts';
import { homeScreen, shell, useGate, warmViews } from './loads.ts';
import { eraseDrafts, forgetUnsent, sendParked, takeDrafts } from './unsent.ts';
import { pictures } from './pictures.ts';
import type { Analytics, ClientEvent, ConnectionsState, HomeItem, PersonHit, ServerEvent, Snapshot, WorkspaceSummary } from './types.ts';
import { MAX_WIRE_BYTES } from './types.ts';
import { toast } from './dialogs.ts';
import type { PipelineNewsKind, PipelineState } from './pipelines.ts';
import { sentBackOf } from './pipelineView.ts';

interface State {
  snap: Snapshot | null;
  typing: Record<string, Record<string, number>>;
  error: string | null;
  authError: { message: string; code: 'auth-required' | 'invite-required' | 'no-workspace' | 'removed' | 'left' | 'domain' | 'unverified' | 'owner-pending' } | null;
  analytics: Analytics | null;
  workspaces: { mine: WorkspaceSummary[]; discover: WorkspaceSummary[] };
  // On the person's own Home, outside every workspace. Home items arrive from the server and follow them everywhere.
  atHome: boolean;
  home: { items: HomeItem[]; name: string };
  // Goes up when the same workspace is loaded again (after a dropped connection), so open pages reload too.
  epoch: number;
  // Connections are the person's own, across workspaces, so they live beside the snapshot, not in it.
  connections: ConnectionsState | null;
  found: { q: string; people: PersonHit[] } | null;
}

const EMPTY: State = { snap: null, typing: {}, error: null, authError: null, analytics: null, workspaces: { mine: [], discover: [] }, atHome: false, home: { items: [], name: '' }, epoch: 0, connections: null, found: null };

type Action = { ev: ServerEvent } | { clearError: true } | { expireTyping: number } | { atHome: boolean } | { forget: true } | { notSent: true };

function reduce(state: State, action: Action): State {
  if ('clearError' in action) return { ...state, error: null };
  // Someone signed out or a different person signed in: nothing of the last one may stay on screen.
  if ('forget' in action) return EMPTY;
  if ('notSent' in action) return { ...state, error: 'You’re offline, so that wasn’t saved. Try again once Relay reconnects.' };
  // Going Home drops the open workspace; going into one waits for its snapshot.
  if ('atHome' in action) return action.atHome ? { ...state, atHome: true, snap: null, authError: null } : { ...state, atHome: false };
  if ('expireTyping' in action) {
    const typing: State['typing'] = {};
    for (const [ch, users] of Object.entries(state.typing)) {
      const live = Object.fromEntries(Object.entries(users).filter(([, ts]) => ts > action.expireTyping));
      if (Object.keys(live).length) typing[ch] = live;
    }
    return { ...state, typing };
  }
  const ev = action.ev;
  // An older server sends no `history`: then the snapshot already holds everything.
  if (ev.t === 'home') return { ...state, home: { items: ev.items, name: ev.name } };
  if (ev.t === 'init') return { ...state, atHome: false, epoch: state.snap?.workspace.id === ev.snapshot.workspace.id ? state.epoch + 1 : state.epoch, snap: { ...ev.snapshot, history: ev.snapshot.history ?? {}, pages: ev.snapshot.pages ?? [], pageFavorites: ev.snapshot.pageFavorites ?? [], teamspaces: ev.snapshot.teamspaces ?? [], inbox: ev.snapshot.inbox ?? [], roles: ev.snapshot.roles ?? [], myPermissions: ev.snapshot.myPermissions ?? [], pipelines: ev.snapshot.pipelines ?? { pipelines: [], items: [], waiting: 0 } }, authError: null };
  // Auth/invite rejections block the session, so they are kept apart from transient errors.
  // Leaving a workspace lands on Home. The message is shown as a notice there.
  if (ev.t === 'error' && ev.code === 'left') return { ...state, atHome: true, snap: null, authError: null, error: ev.message };
  if (ev.t === 'error') return ev.code ? { ...state, authError: { message: ev.message, code: ev.code } } : { ...state, error: ev.message };
  if (ev.t === 'analytics') return { ...state, analytics: ev.data };
  if (ev.t === 'workspaces') return { ...state, workspaces: { mine: ev.mine, discover: ev.discover } };
  if (ev.t === 'connections') return { ...state, connections: ev.state };
  if (ev.t === 'peopleResults') return { ...state, found: { q: ev.q, people: ev.people } };
  const snap = state.snap;
  if (!snap) return state;
  switch (ev.t) {
    case 'user':
      return { ...state, snap: { ...snap, users: { ...snap.users, [ev.user.id]: ev.user } } };
    case 'presence':
      return { ...state, snap: { ...snap, online: ev.online } };
    case 'channel':
      return { ...state, snap: { ...snap, channels: { ...snap.channels, [ev.channel.id]: ev.channel } } };
    case 'message': {
      const exists = snap.messages.some((m) => m.id === ev.message.id);
      const messages = exists
        ? snap.messages.map((m) => (m.id === ev.message.id ? ev.message : m))
        // One that was deleted and brought back goes where it was, not to the end.
        : (snap.messages.at(-1)?.ts ?? 0) <= ev.message.ts ? [...snap.messages, ev.message] : [...snap.messages, ev.message].sort((a, b) => a.ts - b.ts);
      // What they were typing has arrived.
      const { [ev.message.userId]: done, ...others } = state.typing[ev.message.channelId] ?? {};
      const typing = exists || done === undefined ? state.typing : { ...state.typing, [ev.message.channelId]: others };
      return { ...state, typing, snap: { ...snap, messages } };
    }
    case 'messageDeleted':
      return {
        ...state,
        snap: { ...snap, messages: snap.messages.filter((m) => m.id !== ev.id && m.threadId !== ev.id) },
      };
    case 'canvas':
      return { ...state, snap: { ...snap, canvases: { ...snap.canvases, [ev.channelId]: ev.content } } };
    case 'workflows':
      return { ...state, snap: { ...snap, workflows: ev.list } };
    case 'scheduled':
      return { ...state, snap: { ...snap, scheduled: ev.list } };
    case 'huddles':
      return { ...state, snap: { ...snap, huddles: ev.huddles } };
    case 'saved':
      return { ...state, snap: { ...snap, saved: ev.saved } };
    case 'lists':
      return { ...state, snap: { ...snap, lists: { ...snap.lists, [ev.channelId]: ev.items } } };
    case 'sections':
      return { ...state, snap: { ...snap, sections: ev.sections } };
    case 'groups':
      return { ...state, snap: { ...snap, groups: ev.groups } };
    case 'settings':
      return { ...state, snap: { ...snap, settings: ev.settings } };
    case 'termsAccepted':
      return { ...state, snap: { ...snap, termsAccepted: ev.version } };
    case 'workspace':
      return { ...state, snap: { ...snap, workspace: ev.workspace } };
    case 'starred':
      return { ...state, snap: { ...snap, starred: ev.list } };
    case 'prefs':
      return { ...state, snap: { ...snap, prefs: ev.prefs } };
    case 'history': {
      const have = new Set(snap.messages.map((m) => m.id));
      const older = ev.messages.filter((m) => !have.has(m.id));
      // Older pages go in front, and the sort is stable, so messages sharing a millisecond keep their order.
      const messages = older.length ? [...older, ...snap.messages].sort((a, b) => a.ts - b.ts) : snap.messages;
      const history = { ...snap.history };
      if (ev.cursor) history[ev.channelId] = ev.cursor;
      else delete history[ev.channelId];
      return { ...state, snap: { ...snap, messages, history, votes: { ...snap.votes, ...ev.votes } } };
    }
    case 'messageAt': {
      // Newer copies win: what came with this answer may be older than an edit that overtook it.
      const have = new Set(snap.messages.map((m) => m.id));
      const messages = [...ev.messages.filter((m) => !have.has(m.id)), ...snap.messages].sort((a, b) => a.ts - b.ts);
      const history = { ...snap.history };
      const now = history[ev.channelId];
      // This tab may have scrolled further up already.
      if (now && !ev.cursor) delete history[ev.channelId];
      else if (now && ev.cursor && ev.cursor.ts < now.ts) history[ev.channelId] = ev.cursor;
      return { ...state, snap: { ...snap, messages, history, votes: { ...snap.votes, ...ev.votes } } };
    }
    case 'thread': {
      // One thread, apart from what the channel has loaded, so where older messages continue doesn't change.
      const have = new Set(snap.messages.map((m) => m.id));
      const messages = [...ev.messages.filter((m) => !have.has(m.id)), ...snap.messages].sort((a, b) => a.ts - b.ts);
      return { ...state, snap: { ...snap, messages, votes: { ...snap.votes, ...ev.votes } } };
    }
    case 'voted':
      return { ...state, snap: { ...snap, votes: { ...snap.votes, [ev.id]: ev.options } } };
    case 'emoji':
      return { ...state, snap: { ...snap, emoji: ev.emoji } };
    case 'admin':
      return { ...state, snap: { ...snap, admin: ev.admin } };
    case 'roles':
      return { ...state, snap: { ...snap, roles: ev.roles, myPermissions: ev.myPermissions } };
    case 'pipelines':
      return { ...state, snap: { ...snap, pipelines: { pipelines: ev.pipelines, items: ev.items, waiting: ev.waiting } } };
    case 'decisions':
      return { ...state, snap: { ...snap, decisions: ev.decisions } };
    case 'pageNodes': {
      const byId = new Map(snap.pages.map((n) => [n.id, n]));
      for (const id of ev.gone) byId.delete(id);
      for (const n of ev.nodes) byId.set(n.id, n);
      return { ...state, snap: { ...snap, pages: [...byId.values()] } };
    }
    case 'pageFavorites':
      return { ...state, snap: { ...snap, pageFavorites: ev.list } };
    case 'teamspaces':
      return { ...state, snap: { ...snap, teamspaces: ev.list } };
    case 'inbox':
      return { ...state, snap: { ...snap, inbox: ev.items } };
    case 'typing':
      return {
        ...state,
        typing: {
          ...state.typing,
          [ev.channelId]: { ...state.typing[ev.channelId], [ev.userId]: Date.now() + 3500 },
        },
      };
    default:
      return state;
  }
}

// Events about the page that is open (its text, its settings, who else is in it). They belong to the
// editor's own copy of the page, so they go to listeners; the tree and favorites go through the reducer.
const PAGE_DOC_EVENTS = new Set<string>(['messagePeek', 'threads', 'pageBody', 'pageMeta', 'blockOps', 'blockConflict', 'pagePresence', 'pageRevoked', 'pageCreated', 'dbData', 'dbDelta', 'comments', 'suggestions', 'pageAccess', 'pageHistory', 'searchResults', 'messageResults', 'boardData', 'boardDelta', 'boardCursor', 'boardSession', 'boardHere', 'boardFollowers', 'boardView', 'boardSummon', 'boardHistory', 'boardTasks', 'boardAi', 'calendarFeed', 'calendarChanged', 'pageUploaded', 'linkPreview', 'myTasks', 'groupDMOpened', 'calendarLink', 'slackImported']);

// A tab that somebody is looking at all the time gets a fresh copy of the workspace after this long at the latest.
const FRESH_COPY_MS = 4 * 60 * 60_000;

// Sent on their own by the page or repeated anyway, so losing one while offline needs no message.
const QUIET = new Set<string>(['openMessage', 'openThread', 'peekMessage', 'threads', 'threadRead', 'typing', 'markRead', 'pagePresence', 'pageGet', 'pageClose', 'dbGet', 'dbClose', 'history', 'rtc', 'huddle', 'importPrefs', 'calendarFeed', 'myTasks', 'search', 'blockOps', 'boardGet', 'boardClose', 'boardCursor', 'boardFollow', 'boardView', 'messageSearch']);

function downloadJson(data: unknown): void {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `relay-export-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

function readWorkspace(): string | undefined {
  try {
    return localStorage.getItem('relay.workspace') ?? undefined;
  } catch {
    return undefined;
  }
}

function saveWorkspace(id: string): void {
  try {
    localStorage.setItem('relay.workspace', id);
  } catch {
    /* private mode: reopen the default workspace next time */
  }
}

// The email last signed in with, so the sign-in page can offer "Continue as …" next time.
const remember = (email?: string | null) => { if (email) try { localStorage.setItem('relay.lastEmail', email); } catch { /* storage blocked */ } };

export interface Session {
  token: string;
  invite: string;
}

// What this browser remembers about where the person has been. Looks (theme, density) stay.
function forgetPlaces(): void {
  try {
    for (const key of Object.keys(localStorage)) {
      if (['relay.recent', 'relay.workspace', 'relay.pageOpen', 'relay.lastRead', 'relay.dndUntil'].includes(key) || /^relay\.(prefs|levels|prefsMigrated)\./.test(key)) localStorage.removeItem(key);
    }
  } catch { /* storage blocked: nothing was kept */ }
}

// Tracks the Better Auth session of this browser: its token is what the WebSocket signs in with. `ready` turns
// true once the first check is done (or after a few seconds, so a slow server never leaves the page on the splash).
// Signing in or out anywhere in this tab sends SESSION_EVENT (src/auth.ts), and coming back to the tab checks
// again, so a session ended elsewhere shows the sign-in page.
export function useAuthToken(): { token: string | null; ready: boolean; signOut: () => Promise<void> } {
  const [token, setToken] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let live = true;
    const check = () => currentSession()
      .then((s) => {
        if (!live) return;
        remember(s?.email);
        setToken(s?.token ?? null);
      })
      .catch((err) => console.warn('session check failed', err))
      .finally(() => { if (live) setReady(true); });
    const giveUp = setTimeout(() => setReady(true), 4000);
    void check().finally(() => clearTimeout(giveUp));
    // Someone who was in a workspace here is most likely still signed in, and someone filling in the form is about
    // to be: get the workspace's code ready meanwhile.
    const ahead = () => { void shell.load(); };
    if (readWorkspace()) ahead();
    window.addEventListener('input', ahead, { once: true });
    const onVisible = () => { if (document.visibilityState === 'visible') void check(); };
    window.addEventListener(SESSION_EVENT, check);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      live = false;
      clearTimeout(giveUp);
      window.removeEventListener('input', ahead);
      window.removeEventListener(SESSION_EVENT, check);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  const signOut = useCallback(async () => {
    await endPushOnSignOut();
    await signOutHere();
    eraseDrafts();
    forgetPlaces();
    setToken(null);
  }, []);

  return { token, ready, signOut };
}

// The toast for a pipeline update, with the item's title. `state` is the newest pipelines push, which the
// server sends before the news, so it already shows the change. A sent-back toast names the stage that sent it
// back; a ready toast names the finished item it needed, when this person can see it.
export function pipelineNewsText(ev: { kind: PipelineNewsKind; itemId: string; title: string; stage: string }, state: PipelineState | null): string {
  const title = `“${ev.title}”`;
  const item = state?.items.find((i) => i.id === ev.itemId);
  const p = item && state?.pipelines.find((x) => x.id === item.pipelineId);
  switch (ev.kind) {
    case 'handoff': return `${title} is waiting for ${ev.stage} to accept.`;
    case 'returned': {
      const back = item && p ? sentBackOf(item, p) : null;
      return back && back.stageName !== 'the next stage' ? `${back.stageName} sent ${title} back.` : `${title} was sent back to ${ev.stage}.`;
    }
    case 'finished': return `${title} is done.`;
    case 'ready': {
      const finishedAt = (id: string) => state?.items.find((i) => i.id === id && i.state === 'done');
      const done = (item?.waitsOn ?? []).map(finishedAt).filter((i) => !!i).sort((x, y) => y!.updatedAt - x!.updatedAt)[0];
      return done ? `“${done.title}” is done, so ${title} can go ahead.` : `${title} can go ahead: everything it needed first is done.`;
    }
  }
}

export function useRelay(session: Session | null, opts: { openPipelineItem?: (itemId: string) => void } = {}) {
  const [state, dispatch] = useReducer(reduce, EMPTY);
  // A toast's "Open" goes through the newest opener App gave, and its text reads the newest pipelines push
  // (kept here as it arrives, ahead of React's render).
  const openPipelineItem = useRef(opts.openPipelineItem);
  openPipelineItem.current = opts.openPipelineItem;
  const pipelines = useRef<PipelineState | null>(null);
  const incoming = useRef<ConnectionsState['incoming']>([]);
  const typing = useRef(state.typing);
  typing.current = state.typing;
  const [connected, setConnected] = useState(false);
  // In a workspace, so what is sent now arrives. (`connected` is true a moment earlier, before sign-in is done.)
  const [online, setOnline] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);
  // Huddle signaling isn't app state, so it goes to listeners instead of the reducer.
  const listeners = useRef(new Set<(ev: ServerEvent) => void>());
  // The workspace to open on (re)connect. Every sign-in opens the organisation workspace; an invite
  // link still wins, because the server checks the invite before this. lastWorkspace only marks the
  // "last used" tile on the home screen.
  const lastWorkspace = useRef(readWorkspace());
  // No workspace named: the server picks the person's first one, or says they have none and they start on Home.
  const target = useRef<string | undefined>(readWorkspaceLink(sessionStorage));
  // The workspace this tab is in, as the server last said.
  const place = useRef<string | null>(null);
  // Since when this tab has known that its links to files are getting old. They work for nearly 6 hours more.
  const agingSince = useRef(0);
  const sessionRef = useRef(session);
  sessionRef.current = session;

  // The invite that already let this person in. Sent again on a reconnect, it would take them out of whatever
  // workspace they have moved to since.
  const spentInvite = useRef('');
  const authenticate = (ws: WebSocket, asked?: string) => {
    const s = sessionRef.current;
    const invite = asked && asked !== spentInvite.current ? asked : undefined;
    if (s && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ t: 'auth', token: s.token, invite, workspace: target.current, tab: TAB } satisfies ClientEvent));
  };

  // The connection belongs to a person, not to one token: a renewed token must not drop it.
  const who = session ? subjectOf(session.token) : null;
  const lastWho = useRef(who);
  useEffect(() => {
    if (lastWho.current !== who) {
      if (lastWho.current !== null) {
        dispatch({ forget: true });
        forgetUnsent();
        outbox.clear();
        // No workspace named: the server picks the next person's own. (Asking for Relay HQ locks out everyone without an invite.)
        target.current = undefined;
        spentInvite.current = '';
      }
      lastWho.current = who;
    }
    if (!session) return;
    let closed = false;
    let retry = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const connect = () => {
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      // Set VITE_WS_URL when the UI is hosted apart from the server (e.g. UI on Vercel). `npm run build && npm start`
      // takes the live address from .env.production along, but a build opened on localhost belongs to the server there.
      const local = import.meta.env.PROD && ['localhost', '127.0.0.1'].includes(location.hostname);
      const ws = new WebSocket((!local && import.meta.env.VITE_WS_URL) || `${proto}://${location.host}/ws`);
      wsRef.current = ws;
      ws.onopen = () => {
        retry = 0;
        outbox.opened();
        setConnected(true);
        const s = sessionRef.current;
        if (!s) return;
        authenticate(ws, s.invite);
      };
      ws.onmessage = (e) => {
        let ev: ServerEvent;
        try {
          ev = JSON.parse(e.data as string) as ServerEvent;
        } catch {
          return;
        }
        if (!ev || typeof ev !== 'object') return;
        notePeeked(ev);
        // A plain refusal also goes to listeners, so a modal (the pipeline drawer) can show it inside itself.
        if (ev.t === 'error' && !ev.code) listeners.current.forEach((fn) => fn(ev));
        // Once its messages are in (the reducer's part, below), App goes there.
        if (ev.t === 'messageAt') setTimeout(() => listeners.current.forEach((fn) => fn(ev)), 0);
        if (ev.t === 'ack') outbox.heard(ev.n);
        else if (ev.t === 'rtc' || ev.t === 'huddleCall' || ev.t === 'huddleModerated' || PAGE_DOC_EVENTS.has(ev.t)) listeners.current.forEach((fn) => fn(ev));
        else if (ev.t === 'export') downloadJson(ev.data);
        else if (ev.t === 'imageKey') {
          if (pictures.setKey(ev.key)) agingSince.current ||= Date.now();
        }
        else if (ev.t === 'connectionNews') {
          // The server sends the request itself just before this news of it.
          const request = ev.kind === 'request' ? incoming.current.find((r) => r.person.id === ev.person.id) : undefined;
          if (request) toast(`${ev.person.name} (@${ev.person.handle}) wants to connect. All requests are on Home, under Connections.`, 'info', 15_000, { label: 'Accept', onClick: () => send({ t: 'connectAnswer', id: request.id, accept: true }) });
          else toast(ev.kind === 'request' ? `${ev.person.name} (@${ev.person.handle}) wants to connect. See Connections on Home.` : `${ev.person.name} accepted your request. You can message each other now.`);
        } else if (ev.t === 'pipelineNews') {
          const itemId = ev.itemId;
          toast(pipelineNewsText(ev, pipelines.current), 'info', 8000, { label: 'Open', onClick: () => openPipelineItem.current?.(itemId) });
        } else if (ev.t === 'error' && ev.code === 'no-workspace') {
          // Not in any workspace (yet): Home, where they can start a company workspace or join one.
          target.current = 'home';
          dispatch({ atHome: true });
          authenticate(ws);
        } else if (ev.t === 'error' && ev.code === 'left') {
          // This person left the workspace they were in: forget it, so a reconnect opens Home, not that workspace.
          target.current = 'home';
          dispatch({ ev });
        } else if (ev.t === 'workspaceCreated') {
          target.current = ev.id;
          authenticate(ws);
        } else {
          if (ev.t === 'init') {
            agingSince.current = 0;
            target.current = ev.snapshot.workspace.id;
            spentInvite.current = sessionRef.current?.invite ?? '';
            saveWorkspace(ev.snapshot.workspace.id);
            dropWorkspaceLink(sessionStorage);
            setOnline(true);
          }
          if (ev.t === 'init' || ev.t === 'home') {
            const here = ev.t === 'init' ? ev.snapshot.workspace.id : null;
            if (ev.t === 'init') takeDrafts(ev.snapshot.me);
            if (here) place.current = here;
            for (const again of outbox.again(here)) ws.send(JSON.stringify(again));
            if (here) sendParked((parked) => ws.send(JSON.stringify(outbox.pack(parked, here))));
          }
          if (ev.t === 'connections') incoming.current = ev.state.incoming;
          if (ev.t === 'init') pipelines.current = ev.snapshot.pipelines ?? null;
          else if (ev.t === 'pipelines') pipelines.current = ev;
          dispatch({ ev });
        }
      };
      ws.onclose = () => {
        // A socket this effect has already replaced says nothing about the new one.
        if (wsRef.current !== ws) return;
        setConnected(false);
        setOnline(false);
        if (closed) return;
        retry += 1;
        timer = setTimeout(connect, Math.min(1000 * 2 ** retry, 10_000));
      };
    };
    connect();
    // Coming back to the tab or back online: retry now instead of waiting out the backoff.
    const retryNow = () => {
      if (closed || document.visibilityState === 'hidden') return;
      const state = wsRef.current?.readyState;
      if (state === WebSocket.OPEN || state === WebSocket.CONNECTING) return;
      clearTimeout(timer);
      retry = 0;
      connect();
    };
    // The browser knows the network is gone long before the socket does. Stop sending into the void at once.
    const dropped = () => {
      setConnected(false);
      setOnline(false);
      wsRef.current?.close();
    };
    // What was lost on the way waits in this tab only: let the browser ask before closing it.
    const warn = (e: BeforeUnloadEvent) => { if (outbox.size && wsRef.current?.readyState !== WebSocket.OPEN) e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    window.addEventListener('offline', dropped);
    window.addEventListener('online', retryNow);
    document.addEventListener('visibilitychange', retryNow);
    const sweep = setInterval(() => {
      const now = Date.now();
      // Only when a note is due to go: every dispatch draws the whole app again.
      if (Object.values(typing.current).some((users) => Object.values(users).some((until) => until <= now))) dispatch({ expireTyping: now });
      // Older messages that were loaded go away with this, so rather while nobody is looking.
      const since = agingSince.current;
      if (since && place.current && wsRef.current?.readyState === WebSocket.OPEN && (document.hidden || Date.now() - since > FRESH_COPY_MS)) {
        agingSince.current = 0;
        wsRef.current.send(JSON.stringify({ t: 'refresh' } satisfies ClientEvent));
      }
    }, 1000);
    return () => {
      closed = true;
      setConnected(false);
      setOnline(false);
      window.removeEventListener('beforeunload', warn);
      window.removeEventListener('offline', dropped);
      window.removeEventListener('online', retryNow);
      document.removeEventListener('visibilitychange', retryNow);
      clearTimeout(timer);
      clearInterval(sweep);
      wsRef.current?.close();
    };
  }, [who, session?.invite]);

  // Turned away with the old token (it ran out, or the email was not confirmed yet): try the new one. Otherwise
  // the server only needs to know that the sign-in goes on; it closes the connection when the old token ends.
  const refused = !!state.authError;
  const token = session?.token;
  useEffect(() => {
    const ws = wsRef.current;
    if (ws && refused) authenticate(ws);
    else if (ws?.readyState === WebSocket.OPEN && token) ws.send(JSON.stringify({ t: 'renew', token } satisfies ClientEvent));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const send = useCallback((ev: ClientEvent) => {
    const ws = wsRef.current;
    if (ws?.readyState === WebSocket.OPEN) {
      // The server cuts the connection over this, and the change would be sent again after every reconnect.
      if (JSON.stringify(ev).length > MAX_WIRE_BYTES - 1024) return void toast('That is too big to send. Try a smaller file.', 'error');
      return ws.send(JSON.stringify(outbox.pack(ev, place.current)));
    }
    console.warn('socket not open, dropped', ev.t);
    if (!QUIET.has(ev.t)) dispatch({ notSent: true });
  }, []);

  const clearError = useCallback(() => dispatch({ clearError: true }), []);

  const listen = useCallback((fn: (ev: ServerEvent) => void) => {
    listeners.current.add(fn);
    return () => void listeners.current.delete(fn);
  }, []);

  // Switching re-authenticates on the open socket; the server moves it to the other workspace.
  const switchWorkspace = useCallback((id: string) => {
    target.current = id;
    dispatch({ atHome: false });
    if (wsRef.current) authenticate(wsRef.current);
  }, []);
  // An invite code pasted on Home. The open connection carries it, so the same code works again after leaving.
  const joinWith = useCallback((code: string) => {
    spentInvite.current = '';
    dispatch({ clearError: true });
    if (wsRef.current?.readyState === WebSocket.OPEN) authenticate(wsRef.current, code);
    else dispatch({ notSent: true });
  }, []);
  const goHome = useCallback(() => {
    target.current = 'home';
    dispatch({ atHome: true });
    if (wsRef.current) authenticate(wsRef.current);
  }, []);

  // The code for a screen is downloaded beside the connection. If the connection wins, the loading screen stays.
  const atHome = useGate(homeScreen, state.atHome) && state.atHome;
  const signedIn = !!session;
  useEffect(() => { if (signedIn) void shell.load(); }, [signedIn]);
  const snap = useGate(shell, !!state.snap) ? state.snap : null;
  const inside = !!snap;
  useEffect(() => (inside ? warmViews() : undefined), [inside]);

  return { snap, typing: state.typing, error: state.error, authError: state.authError, analytics: state.analytics, workspaces: state.workspaces, atHome, home: state.home, connections: state.connections, found: state.found, lastWorkspace: lastWorkspace.current, connected, online, epoch: state.epoch, send, listen, clearError, switchWorkspace, joinWith, goHome };
}

// Read state lives on the server, so it follows the person to every device. The server stamps the
// time (message times are server time too) and echoes the new prefs to all of their tabs.
export function useLastRead(snap: Snapshot | null, send: (ev: ClientEvent) => void) {
  const lastRead = usePrefs(snap).lastRead;
  const sent = useRef<Record<string, number>>({});
  const markRead = useCallback((channelId: string) => {
    if (!snap) return;
    let latest = 0;
    for (const m of snap.messages) if (m.channelId === channelId && m.ts > latest) latest = m.ts;
    // Nothing newer than what the server already has (or than we just reported): stay quiet.
    if ((lastRead[channelId] ?? 0) >= latest || (sent.current[channelId] ?? 0) >= latest) return;
    sent.current[channelId] = latest;
    send({ t: 'markRead', channelId });
  }, [snap?.messages, lastRead, send]);
  // After "mark as unread" the next visit has to say it again.
  const forget = useCallback((channelId: string) => { delete sent.current[channelId]; }, []);
  return { lastRead, markRead, forget };
}

// Asks for the next page above what a channel has loaded. A cursor is only asked for once, so a
// scroll event firing repeatedly doesn't send the same request again; the answer moves the cursor.
export function useOlderHistory(snap: Snapshot | null, send: (ev: ClientEvent) => void, connected: boolean) {
  const asked = useRef<Record<string, string>>({});
  useEffect(() => {
    asked.current = {};
  }, [connected, snap?.workspace.id]);
  return useCallback((channelId: string) => {
    const before = snap?.history[channelId];
    if (!before) return;
    const key = `${before.ts}:${before.id}`;
    if (asked.current[channelId] === key) return;
    asked.current[channelId] = key;
    send({ t: 'history', channelId, before });
  }, [snap?.history, send]);
}

export function useUnread(snap: Snapshot | null, lastRead: Record<string, number>) {
  return useMemo(() => {
    const out: Record<string, { count: number; mentions: number }> = {};
    if (!snap) return out;
    for (const m of snap.messages) {
      if (m.userId === snap.me || (m.threadId && !m.inChannel) || m.system) continue;
      const seen = lastRead[m.channelId] ?? 0;
      if (m.ts <= seen) continue;
      const entry = (out[m.channelId] ??= { count: 0, mentions: 0 });
      entry.count += 1;
      if (isFor(m, snap.channels[m.channelId], snap.me, snap.groups)) entry.mentions += 1;
    }
    return out;
  }, [snap?.messages, snap?.groups, snap?.me, lastRead]);
}
