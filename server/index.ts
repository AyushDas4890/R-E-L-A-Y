import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import type {
  AdminData,
  AuditEntry,
  Channel,
  ClientEvent,
  ConnectionsState,
  Flag,
  HomeItem,
  HuddleState,
  Invite,
  ListItem,
  Message,
  Scheduled,
  Section,
  ServerEvent,
  Settings,
  Snapshot,
  User,
  UserGroup,
  UserPrefs,
  Workflow,
  WorkspaceSummary,
} from '../src/types.ts';
import { MAX_HUDDLE, MAX_WIRE_BYTES, UNDO_MS } from '../src/types.ts';
import { teammates } from '../src/connect.ts';
import { isQuiet } from '../src/quiet.ts';
import { parseSearch, searchFilter } from '../src/searchQuery.ts';
import { createSlackImport } from './slackImport.ts';
import {
  barred,
  canPost,
  gistOf,
  computeAnalytics,
  BOT_HELP,
  botReply,
  dailyRecap,
  explainTerm,
  fillWorkflow,
  keywordHit,
  huddleNote,
  huddleWorthNoting,
  INVITE_MS,
  isAdmin,
  pruneRetention,
  scheduleDue,
  summarizeText,
  workflowReply,
} from '../src/premium.ts';
import { parseSlash } from './slash.ts';
import { createStore, savesDone } from './store.ts';
import { createMessageSync } from './messageSync.ts';
import { addItem, cleanHome, moveItem, removeItem, updateItem } from './home.ts';
import { createClient } from '@supabase/supabase-js';
import { legacyIds, type Identity } from './auth.ts';
import { createAuthStore, emptyAuthDoc, type AuthDoc } from './authStore.ts';
import { CLIENT_IP_HEADER, createRelayAuth } from './betterAuth.ts';
import { createChat } from './chatRuntime.ts';
import { CALL_OUT, callOutIn, plainCallOuts } from '../src/callouts.ts';
import { customName, type CustomEmoji } from '../src/customEmoji.ts';
import type { Votes } from '../src/polls.ts';
import { generateCode, inviteLabel, validateInvite } from './invites.ts';
import { decideSignup, normalizeDomains, type SignupVerdict } from './signup.ts';
import { cleanPicture, cleanUpload, createFiles } from './files.ts';
import { cleanProfile } from '../src/profile.ts';
import { createPipelines } from './pipelineRuntime.ts';
import { cleanItems, cleanPipelines, type Pipeline, type WorkItem } from '../src/pipelines.ts';
import { cleanDecisions, type Decision } from '../src/decisions.ts';
import { SEARCH_LIMITS } from '../src/findWork.ts';
import { createDecisions } from './decisionRuntime.ts';
import { firstUrl, openOutside, unfurl } from './unfurl.ts';
import { createLinks } from './links.ts';
import { boardAiFromEnv } from './boardAi.ts';
import { servePicture } from './pictures.ts';
import { isCursor, olderMessages, recentMessages } from './history.ts';
import { consoleProvider, createMailer, type EmailProvider } from './mailer.ts';
import { digest, digestLine, enqueue, mayEmail, recipients, takeDue, type Outbox } from './notifications.ts';
import { applyListPatch, assignVerdict, can, isBuiltInRole, mergeWorkflows, removeVerdict, roleDeleteVerdict, roleSaveVerdict, transferVerdict, userView } from './access.ts';
import { cleanPermissions, cleanRoles, withNewPermission, permissionsOf, roleAllowed, roleIdOf, withoutRole, type Permission, type RoleDef } from '../src/roles.ts';
import { answer, cleanPeople, connectExistingDMs, connectionsFor, emptyPeople, GROUP_DM_MAX, hitOf, mayDM, mayGroupDM, remove as removeConnection, request as requestConnection, search as searchPeople, setBlock, withdraw, type PeopleDoc } from './connections.ts';
import { handleProblem, normalizeHandle, suggestHandle } from './handles.ts';
import { factsFor, onboardingSteps } from './onboarding.ts';
import { cleanPrefs, mergeImport, visiblePrefs, withDnd, withEmail, withLevel, withQuiet, withRead } from './prefs.ts';
import { createPageRuntime } from './pageRuntime.ts';
import { FORM_AUTHOR } from './dbRuntime.ts';
import { buildExport } from './exportData.ts';
import { NOT_FOUND_HTML, publishHeaders, renderPublished } from './publish.ts';
import { toICS } from './ics.ts';
import { addSub, cleanSub, createPusher, mayPush, noKeys, pushPayload, withPushKeys, type PushSub } from './push.ts';
import { MAX_FORM_BODY, formBusyHtml, formClosedHtml, formHeaders, parseAnswers, renderForm, renderThanks } from './publicForm.ts';
import { createPageStore, type PagesIndex, type PageStore } from './pageStore.ts';
import { isTrashed } from './pages.ts';
import { callerOf, costOf, createBucket, createLimiter, createTally, pathOf, table } from './guards.ts';
import { appPolicy, builtFile, supabaseSources } from './headers.ts';
import { RENEW_MS, createIce, type Grant } from './ice.ts';
import { canStillEdit } from '../src/editWindow.ts';
import { channelSlug } from '../src/channelName.ts';

const PORT = Number(process.env.PORT ?? 8787);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(root, 'data');
const dataFile = path.join(dataDir, 'db.json');
const distDir = path.join(root, 'dist');
const ice = createIce(process.env);
const pusher = createPusher(await withPushKeys(process.env, createStore(noKeys, path.join(dataDir, 'push-keys.json'), 'push-keys')));
if (ice.fixed.length) console.warn('TURN_USERNAME / TURN_CREDENTIAL: everyone who was ever in a huddle knows this relay password. Set TURN_SECRET, or use Cloudflare, so that each person gets one that ends.');
// Says in the log whether the settings work, before anyone needs them in a call.
if (ice.personal) void ice.issue().then((grant) => {
  console.log(grant ? 'huddle relay: ready' : 'huddle relay: NOT working. Check CLOUDFLARE_TURN_KEY_ID and CLOUDFLARE_TURN_API_TOKEN.');
  grant?.end();
});
// How often one person can make the server ask the relay service for a password.
const relayLimit = createLimiter(20, 60_000);

const BOT_ID = 'relaybot';
// Stands in for the author of messages whose account was deleted.
const DELETED_ID = 'deleted-user';
const COLORS = ['#7c5cff', '#ff6b8b', '#18b6a0', '#f5a524', '#3b9cff', '#e0577d', '#5fb760', '#c06cf0'];
const MAX_TEXT = 8000;
const MAX_CHANNELS = 2000;
const MAX_SAVED = 2000;
const MAX_OPEN_FLAGS = 50;
// The longest a change waits for the workspace document to be written.
const MAX_UNSAVED_MS = 2000;
const MAX_SCHEDULE_MS = 5 * 366 * 86_400_000;

interface DB {
  users: Record<string, User>;
  channels: Record<string, Channel>;
  messages: Message[];
  canvases: Record<string, string>;
  workflows: Workflow[];
  scheduled: Scheduled[];
  saved: Record<string, string[]>;
  lists: Record<string, ListItem[]>;
  sections: Record<string, Section[]>;
  groups: UserGroup[];
  settings: Settings;
  termsAccepted: Record<string, number>;
  flags: Flag[];
  audit: AuditEntry[];
  legalHolds: string[];
  preserved: Message[];
  invites: Invite[];
  starred: Record<string, string[]>;
  prefs: Record<string, UserPrefs>;
  // Each person's browsers that take push notifications in this workspace (server/push.ts).
  pushSubs: Record<string, PushSub[]>;
  removed: string[];
  // Built-in and custom roles (src/roles.ts). Filled by normalize().
  roles: RoleDef[];
  // Pipelines and the work moving through them (docs/specs/2026-12-pipelines.md). Filled by normalize().
  pipelines: Pipeline[];
  workItems: WorkItem[];
  // What conversations agreed on, with owners and due dates (src/decisions.ts). Filled by normalize().
  decisions: Decision[];
  // Who voted for what, by message id. Kept apart because messages go to everyone (src/polls.ts).
  votes: Record<string, Votes>;
  emoji: CustomEmoji[];
  // closedAt: when Relay HQ stopped letting anyone in (docs/specs/2026-12-teams-connections-roles.md, section 1).
  meta: { name: string; color: string; createdAt: number; createdBy?: string; closedAt?: number; threadsAt?: number; mentionAll?: boolean };
}

const DEFAULT_SETTINGS: Settings = { retentionDays: 0, terms: '', termsVersion: 0, barriers: [], allowedDomains: [], defaultRole: 'member', defaultChannels: ['general', 'random'], orgName: '' };
const MAX_AUDIT = 1000;

const WORKSPACE_COLORS = ['#f5a400', '#7c5cff', '#18b6a0', '#e0577d', '#3b9cff', '#5fb760', '#c06cf0', '#ff7a45'];

// A fresh workspace. New ones start invite-only; the original Relay HQ stays open.
function seed(name = 'Relay HQ', createdBy?: string, inviteOnly = false): DB {
  const now = Date.now();
  const mk = (id: string, name: string, topic: string): Channel => ({
    id,
    name,
    topic,
    kind: 'public',
    members: [BOT_ID],
    createdAt: now,
  });
  const channels = [
    mk('general', 'general', 'Company-wide announcements and chatter'),
    mk('random', 'random', 'Memes, music, and everything off-topic'),
    mk('announcements', 'announcements', 'Read-only vibes: big news goes here'),
    mk('engineering', 'engineering', 'Ship it. Break it. Fix it.'),
    mk('design', 'design', 'Pixels, prototypes, and polish'),
  ];
  const db: DB = {
    pushSubs: {},
    users: {
      [BOT_ID]: {
        id: BOT_ID,
        name: 'Relay Bot',
        color: '#7c5cff',
        title: 'Workflow automation',
        status: { emoji: '', text: 'Always on' },
        bot: true,
      },
    },
    channels: Object.fromEntries(channels.map((c) => [c.id, c])),
    messages: [],
    canvases: {
      general: '# Team handbook\n\nWelcome to Relay. Edit this canvas — it is shared with everyone in the channel.\n\n- Be kind\n- Ship small\n- Write things down',
    },
    workflows: [
      {
        id: 'wf-welcome',
        name: 'Welcome new members',
        enabled: true,
        trigger: { type: 'join', channelId: 'general' },
        reply: WELCOME_REPLY,
      },
      {
        id: 'wf-help',
        name: 'Answer "help"',
        enabled: true,
        trigger: { type: 'keyword', keyword: '!help', channelId: 'any' },
        reply: BOT_HELP,
      },
    ],
    scheduled: [],
    saved: {},
    lists: {},
    sections: {},
    groups: [],
    settings: { ...DEFAULT_SETTINGS, inviteOnly },
    termsAccepted: {},
    flags: [],
    audit: [],
    legalHolds: [],
    preserved: [],
    invites: [],
    starred: {},
    prefs: {},
    removed: [],
    roles: cleanRoles(undefined),
    pipelines: [],
    workItems: [],
    decisions: [],
    votes: {},
    emoji: [],
    meta: { name, color: WORKSPACE_COLORS[Math.floor(Math.random() * WORKSPACE_COLORS.length)], createdAt: now, createdBy },
  };
  db.messages.push({
    id: randomUUID(),
    channelId: 'general',
    userId: BOT_ID,
    text: `Welcome to **${name}** — every premium feature is unlocked. Say \`!help\` to see what I can do.`,
    ts: now,
    reactions: {},
  });
  return db;
}

const files = createFiles();
// Where browsers reach this server. Render says so by itself.
const ownAddress = process.env.RELAY_PUBLIC_URL?.trim() || process.env.RENDER_EXTERNAL_URL || (process.env.NODE_ENV === 'production' ? undefined : `http://localhost:${PORT}`);
const linkWindow = Number(process.env.RELAY_LINK_WINDOW_MS) || undefined;
const links = createLinks({ secret: process.env.SUPABASE_SERVICE_ROLE_KEY || randomUUID(), supabaseUrl: process.env.SUPABASE_URL, address: ownAddress, windowMs: linkWindow });
if (process.env.SUPABASE_URL && !ownAddress) console.warn('RELAY_PUBLIC_URL is not set: uploads are handed out under their storage address, so the storage bucket has to stay public.');
void files.exposed().then((yes) => {
  if (yes && ownAddress) console.warn('uploads: the relay-files bucket is PUBLIC. Make it private in Supabase (Storage, relay-files, Edit bucket); Relay no longer needs it public.');
}, () => undefined);
// What a page says about itself may not name a stored file.
const preview = async (url: string) => links.foreign(await unfurl(url));
// One for all workspaces: its daily limit is the whole server's.
const boardAi = boardAiFromEnv();
// Email is off unless RELAY_EMAIL_PROVIDER names a provider. RELAY_APP_URL is the UI's public address, for links.
const mail = createMailer();
const appUrl = process.env.RELAY_APP_URL?.trim().replace(/\/+$/, '') || undefined;

// Service client for data and files (relay_state, relay_messages, storage). Null without the Supabase env, in
// which case everything is kept in files under DATA_DIR. Sign-in never goes through Supabase (server/betterAuth.ts).
const authAdmin =
  process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY
    ? createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })
    : null;

// The seeded welcome names who joined; before, every join posted the same unnamed text (UI audit D1).
const WELCOME_REPLY = 'Welcome, {user}! Try `/remind me stretch in 10m`, open a canvas, or press ⌘K to search.';
const OLD_WELCOME_REPLY = 'Welcome aboard. Try `/remind me stretch in 10m`, open a canvas, or press ⌘K to search.';
// Joins this close together share one welcome while it is still the newest message in the channel.
const WELCOME_BATCH_MS = 10 * 60_000;

function normalize(stored: Partial<DB> & Pick<DB, 'users' | 'channels' | 'messages'>): DB {
  // Databases written before newer features lack some fields; fill defaults.
  const db: DB = {
    pushSubs: {},
    canvases: {},
    workflows: [],
    scheduled: [],
    saved: {},
    lists: {},
    sections: {},
    groups: [],
    termsAccepted: {},
    flags: [],
    audit: [],
    legalHolds: [],
    preserved: [],
    invites: [],
    starred: {},
    prefs: {},
    removed: [],
    votes: {},
    emoji: [],
    ...stored,
    meta: { name: 'Relay HQ', color: '#f5a400', createdAt: 0, ...stored.meta },
    settings: { ...DEFAULT_SETTINGS, ...stored.settings },
    roles: cleanRoles(stored.roles),
    pipelines: cleanPipelines(stored.pipelines),
    workItems: [],
    decisions: cleanDecisions(stored.decisions),
  };
  db.workItems = cleanItems(stored.workItems, db.pipelines);
  // Threads from before they were tracked count as read, and roles saved before "Call everyone" existed get it once.
  db.meta.threadsAt ??= Date.now();
  if (!db.meta.mentionAll) {
    db.roles = withNewPermission(db.roles, 'mentionAll');
    db.meta.mentionAll = true;
  }
  // A workspace that still has the old default welcome gets the named one; edited welcomes stay as written.
  for (const wf of db.workflows) if (wf.id === 'wf-welcome' && wf.reply === OLD_WELCOME_REPLY) wf.reply = WELCOME_REPLY;
  // Everything looked up with an id that came from a client.
  db.users = table(db.users);
  db.channels = table(db.channels);
  db.canvases = table(db.canvases);
  db.saved = table(db.saved);
  db.lists = table(db.lists);
  db.sections = table(db.sections);
  db.termsAccepted = table(db.termsAccepted);
  db.starred = table(db.starred);
  db.prefs = table(db.prefs);
  db.pushSubs = table(db.pushSubs);
  db.votes = table(db.votes);
  return db;
}

function send(ws: WebSocket, ev: ServerEvent): void {
  // Home holds addresses people typed, never files of ours.
  if (ws.readyState === WebSocket.OPEN) ws.send(ev.t === 'home' ? JSON.stringify(ev) : links.out(JSON.stringify(ev)));
}

// Sign-in: Better Auth only (docs/specs/2026-12-better-auth.md). Its users and sessions are one document beside
// the workspaces. Without an email provider, dev prints sign-in links to the log; production sends nothing.
const production = process.env.NODE_ENV === 'production';
const authStore = await createAuthStore(createStore<AuthDoc>(emptyAuthDoc, path.join(dataDir, 'auth.json'), 'better-auth'));
// Old id per email, filled once the workspaces are loaded (below), so people from the old sign-in keep their accounts.
let legacyByEmail = new Map<string, string>();
const relayAuth = createRelayAuth({ env: process.env, store: authStore, mail: mail ?? (production ? null : consoleProvider()), legacy: () => legacyByEmail, reserved: new Set([BOT_ID, DELETED_ID, FORM_AUTHOR]) });
if (!relayAuth.on) console.error('BETTER_AUTH_SECRET is not set: sign-in is off. Set it to a long random value.');
if (production && !mail) console.warn('No email provider (RELAY_EMAIL_PROVIDER): new email sign-ups cannot be verified. Provider sign-in still works.');
console.log(`Auth: Better Auth${relayAuth.providers.length ? ` with ${relayAuth.providers.join(', ')}` : ', email and password only'}.`);

// Everything below lives once per workspace: its data, its connected sockets and its timers.
// What the runtime needs from outside it: email, and whether a person is connected to any workspace.
interface Outside {
  mail: EmailProvider | null;
  isOnline: (userId: string) => boolean;
  appUrl?: string;
  // Pages live beside the workspace document, not inside it (see server/pageStore.ts).
  pageStore: PageStore;
  pageIndex: PagesIndex;
}

function createRuntime(id: string, db: DB, save: (db: DB) => Promise<void>, onEvict: (ws: WebSocket) => void, outside: Outside) {
  const timers: NodeJS.Timeout[] = [];
  const workspaceInfo = () => ({ id, name: db.meta.name, plan: 'Enterprise Grid · all premium unlocked', color: db.meta.color });

  // Moves files saved inline before Storage existed out of the state row, one message at a time.
  async function migrateInlineFiles(): Promise<void> {
    let moved = 0;
    for (const m of db.messages) {
      if (!m.files?.some((f) => f.dataUrl)) continue;
      m.files = await Promise.all(m.files.map((f) => files.offload(f)));
      moved += 1;
    }
    if (moved) {
      console.log(`moved files from ${moved} messages to storage`);
      persist();
    }
  }
  void migrateInlineFiles().catch((err) => console.error('file migration failed:', err instanceof Error ? err.message : err));

  let saveTimer: NodeJS.Timeout | undefined;
  let stopped = false;
  let dirty = false;
  let dirtySince = 0;
  function persist(): void {
    if (!dirty) dirtySince = Date.now();
    dirty = true;
    clearTimeout(saveTimer);
    // Once things are quiet for a moment, but a workspace that never is gets saved too.
    saveTimer = setTimeout(() => void flush(), Math.max(0, Math.min(250, dirtySince + MAX_UNSAVED_MS - Date.now())));
  }
  // Writes any pending change now. Called by the debounce above and on shutdown, so a redeploy
  // doesn't drop the last quarter-second of messages.
  async function flush(): Promise<void> {
    clearTimeout(saveTimer);
    await pages.flush();
    if (!dirty) return;
    dirty = false;
    await save(db).catch((err) => {
      dirty = true;
      console.error('persist failed:', err instanceof Error ? err.message : err);
      dirtySince = Date.now();
      clearTimeout(saveTimer);
      if (!stopped) saveTimer = setTimeout(() => void flush(), 5000);
    });
  }

  const clients = new Map<WebSocket, string>();
  // The tabs in each huddle (channel id -> socket -> peer id). Each tab is one peer in the
  // WebRTC mesh; the huddle's participants are the users behind those tabs.
  const calls = new Map<string, Map<WebSocket, string>>();

  function broadcast(ev: ServerEvent, filter?: (userId: string) => boolean): void {
    const payload = links.out(JSON.stringify(ev));
    for (const [ws, uid] of clients) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      if (filter && !filter(uid)) continue;
      ws.send(payload);
    }
  }

  const pages = createPageRuntime({
    store: outside.pageStore,
    index: outside.pageIndex,
    clients: () => clients,
    workspaceId: id,
    offload: (f) => files.offload(f),
    unfurl: preview,
    ai: boardAi,
    barred: (a, b) => barred(a, b, db.groups, db.settings.barriers),
    groupMembers: (gid) => db.groups.find((g) => g.id === gid)?.members ?? [],
    who: (userId) => {
      const u = db.users[userId];
      return u ? { id: u.id, role: u.role, inactive: u.inactive, bot: u.bot, groups: db.groups.filter((g) => g.members.includes(userId)).map((g) => g.id), roleId: roleIdOf(u, db.roles), perms: [...permissionsOf(u, db.roles)] } : undefined;
    },
    people: () => Object.fromEntries(Object.values(db.users).filter((u) => !u.inactive && !u.bot).map((u) => [u.id, u.name])),
    send,
    audit: (actor, action, detail) => audit(actor, action, detail),
    roleExists: (roleId) => db.roles.some((r) => r.id === roleId),
  });

  const pipelines = createPipelines({
    db,
    onSpace: (spaceId, userId) => pages.onSpace(spaceId, userId),
    spacesFor: (userId) => pages.teamspacesFor(userId).map((s) => s.id),
    online: () => onlineIds(),
    sendToUser: (userId, ev) => sendToUser(userId, ev),
    offload: (f) => files.offload(f),
    persist: () => persist(),
    audit: (actor, action, detail) => audit(actor, action, detail),
    email: (to, subject, text) => {
      const address = db.users[to]?.email;
      if (!mail || !address) return;
      mail.send({ to: address, subject, text: `${text}${appUrl ? `\n\nOpen Relay: ${appUrl}/` : ''}` }).catch((err) => console.error('email failed:', err instanceof Error ? err.message : err));
    },
    // A removed channel just means nowhere to post; the setting stays until someone changes it. An updates
    // channel is never a DM (channelOk), but the reply under a message an item was made from can be in one.
    post: (channelId, text, itemId, threadId) => {
      const ch = Object.hasOwn(db.channels, channelId) ? db.channels[channelId] : undefined;
      if (ch && !ch.archived) postMessage(ch.id, BOT_ID, text, { pipelineItem: itemId, ...(threadId ? { threadId } : {}) });
    },
    messageFor: (messageId, userId) => {
      const m = db.messages.find((x) => x.id === messageId);
      const ch = m && Object.hasOwn(db.channels, m.channelId) ? db.channels[m.channelId] : undefined;
      return m && ch && canSee(ch, userId) ? { channelId: ch.id, text: m.text, threadId: m.threadId ?? m.id, mayReply: mayPost(ch, userId) } : null;
    },
    dm: (userId, text, itemId) => {
      if (!db.users[userId] || db.users[userId].inactive) return;
      postMessage(openDM(userId, BOT_ID).id, BOT_ID, text, { pipelineItem: itemId });
    },
    channelOk: (channelId, userId) => {
      const ch = Object.hasOwn(db.channels, channelId) ? db.channels[channelId] : undefined;
      return !!ch && ch.kind !== 'dm' && canSee(ch, userId);
    },
  });

  const decisions = createDecisions({
    db,
    canSeeChannel: (channelId, userId) => {
      const ch = Object.hasOwn(db.channels, channelId) ? db.channels[channelId] : undefined;
      return !!ch && canSee(ch, userId);
    },
    mayPost: (channelId, userId) => {
      const ch = Object.hasOwn(db.channels, channelId) ? db.channels[channelId] : undefined;
      return !!ch && canSee(ch, userId) && mayPost(ch, userId);
    },
    messageFor: (messageId, userId) => {
      const m = db.messages.find((x) => x.id === messageId);
      const ch = m && Object.hasOwn(db.channels, m.channelId) ? db.channels[m.channelId] : undefined;
      return m && ch && canSee(ch, userId) ? { channelId: ch.id, text: m.text, threadId: m.threadId ?? m.id } : null;
    },
    itemFor: (itemId, userId) => {
      const item = pipelines.stateFor(userId).items.find((i) => i.id === itemId);
      return item ? { title: item.title, done: item.state === 'done' } : null;
    },
    isAdmin: (userId) => isAdmin(db.users[userId]),
    online: () => onlineIds(),
    sendToUser: (userId, ev) => sendToUser(userId, ev),
    post: (channelId, text, decisionId, threadId) => {
      const ch = Object.hasOwn(db.channels, channelId) ? db.channels[channelId] : undefined;
      if (ch && !ch.archived) postMessage(ch.id, BOT_ID, text, { decision: decisionId, ...(threadId ? { threadId } : {}) });
    },
    dm: (userId, text, decisionId) => {
      if (!db.users[userId] || db.users[userId].inactive) return;
      postMessage(openDM(userId, BOT_ID).id, BOT_ID, text, { decision: decisionId });
    },
    persist: () => persist(),
  });

  const chat = createChat({
    db,
    canSee: (ch, userId) => canSee(ch, userId),
    mayPost: (ch, userId) => mayPost(ch, userId),
    allowed: (userId, perm) => allowed(userId, perm),
    post: (channelId, userId, text, extra) => {
      const ch = db.channels[channelId];
      if (ch && ensureMember(ch, userId)) broadcastChannel(ch, { t: 'channel', channel: ch });
      return postMessage(channelId, userId, text, extra);
    },
    system: (channelId, text) => { postMessage(channelId, BOT_ID, text, { system: true }); },
    threadIn: (channelId, threadId) => threadIn(channelId, threadId),
    toChannel: (ch, ev) => broadcastChannel(ch, ev),
    toUser: (userId, ev) => sendToUser(userId, ev),
    toAll: (ev) => broadcast(ev),
    setPrefs: (userId, next) => setPrefs(userId, next),
    offload: (f) => files.offload(f),
    leaveCalls: (channelId) => { for (const uid of new Set([...(calls.get(channelId)?.keys() ?? [])].map((ws) => clients.get(ws)!))) leaveHuddle(uid, channelId); },
    audit: (actor, action, detail) => audit(actor, action, detail),
    preserve: (m) => preserve(m),
    persist: () => persist(),
  });

  function canSee(ch: Channel, userId: string): boolean {
    // A channel limited to some roles is closed to everyone else, members included (spec section 4).
    if (ch.kind !== 'dm' && !roleAllowed(ch.roles, db.users[userId], db.roles)) return false;
    if (db.users[userId]?.role === 'guest') return ch.members.includes(userId);
    return ch.kind === 'public' || ch.members.includes(userId);
  }

  // Every permission check in this workspace (src/roles.ts, server/access.ts).
  const allowed = (userId: string, perm: Permission): boolean => can(db.users[userId], db.roles, perm);
  // The admin console's data goes to anyone who looks after some part of the workspace.
  const ADMIN_PERMS: Permission[] = ['manageWorkspace', 'manageRoles', 'inviteMembers', 'removeMembers'];
  const seesAdmin = (userId: string): boolean => isAdmin(db.users[userId]) || ADMIN_PERMS.some((p) => allowed(userId, p));
  const deny = (ws: WebSocket, what: string) => send(ws, { t: 'error', message: `Your role in ${db.meta.name} can’t ${what}.` });

  // The DM rule (server/connections.ts): a connection, "DM members", no barrier. Yourself and the bot always.
  function dmVerdict(userId: string, other: string) {
    return mayDM(people, userId, other, { teammates: teammates(db.users[userId], db.users[other], db.channels), bot: BOT_ID, canDM: allowed(userId, 'dmMembers'), barred: barred(userId, other, db.groups, db.settings.barriers) });
  }

  // Each part goes only to who looks after it, like the console's tabs (src/adminTabs.ts): a report quotes a
  // message that may be from a private channel, and an invite code is a way in.
  function adminData(userId: string): AdminData {
    const manages = allowed(userId, 'manageWorkspace');
    return {
      flags: manages ? db.flags : [],
      audit: manages || allowed(userId, 'manageRoles') ? db.audit.slice(-200) : [],
      legalHolds: manages ? db.legalHolds : [],
      preservedCount: manages ? db.preserved.length : 0,
      invites: allowed(userId, 'inviteMembers') ? db.invites : [],
      removed: db.removed,
      ownerEmailSet: !!process.env.RELAY_OWNER_EMAIL,
    };
  }

  function broadcastAdmin(): void {
    for (const [ws, uid] of clients) if (seesAdmin(uid)) send(ws, { t: 'admin', admin: adminData(uid) });
  }

  function audit(actor: string, action: string, detail: string): void {
    db.audit.push({ ts: Date.now(), actor, action, detail });
    if (db.audit.length > MAX_AUDIT) db.audit = db.audit.slice(-MAX_AUDIT);
    broadcastAdmin();
  }

  function preserve(m: Message): void {
    if (!db.legalHolds.includes(m.userId)) return;
    db.preserved.push({ ...m, reactions: { ...m.reactions } });
    broadcastAdmin();
  }

  function resendInit(userId: string): void {
    for (const [ws, uid] of clients) if (uid === userId) send(ws, { t: 'init', snapshot: snapshotFor(userId) });
  }

  // A role's permissions changed: every open tab gets fresh rights, and pages follow.
  function rolesChanged(): void {
    for (const uid of onlineIds()) {
      resendInit(uid);
      pages.resync(uid);
    }
    broadcastAdmin();
    persist();
  }

  // Each person gets the user record as they may see it (email only for admins and the user).
  function broadcastUser(user: User): void {
    for (const [ws, uid] of clients) send(ws, { t: 'user', user: userView(user, db.users[uid]) });
  }

  function broadcastChannel(ch: Channel, ev: ServerEvent): void {
    broadcast(ev, (uid) => canSee(ch, uid));
  }

  function onlineIds(): string[] {
    return [...new Set(clients.values())];
  }

  // Who is in which call, for the channels this person can see. A call in a DM or a private channel is
  // nobody else's business.
  function huddleList(userId: string): HuddleState[] {
    return [...calls.entries()]
      .filter(([channelId, call]) => call.size > 0 && !!db.channels[channelId] && canSee(db.channels[channelId], userId))
      .map(([channelId, call]) => ({ channelId, participants: [...new Set([...call.keys()].map((ws) => clients.get(ws)!))] }));
  }

  function broadcastHuddles(): void {
    for (const [ws, uid] of clients) send(ws, { t: 'huddles', huddles: huddleList(uid) });
  }

  // A workflow's text belongs to its channel, so only people who can see that channel get it, plus whoever
  // made it and the admins who look after all of them.
  function seesWorkflow(wf: Workflow, userId: string): boolean {
    if (isAdmin(db.users[userId]) || wf.createdBy === userId || (wf.trigger.type === 'keyword' && wf.trigger.channelId === 'any')) return true;
    const ch = db.channels[wf.trigger.channelId];
    return !!ch && canSee(ch, userId);
  }
  function broadcastWorkflows(): void {
    for (const [ws, uid] of clients) send(ws, { t: 'workflows', list: db.workflows.filter((w) => seesWorkflow(w, uid)) });
  }

  // The bot posts a member's workflow only where that member could post themselves, checked every time it
  // runs: "any channel" must not reach other people's DMs, and rights change after publishing. Workflows by
  // admins, and the built-in ones nobody owns, go everywhere.
  function workflowMayPost(wf: Workflow, ch: Channel | undefined): boolean {
    if (!ch || ch.archived) return false;
    if (!wf.createdBy) return true;
    const maker = db.users[wf.createdBy];
    if (isAdmin(maker)) return true;
    if (!maker || maker.inactive) return ch.kind === 'public' && ch.postingPolicy !== 'admins';
    return mayPost(ch, maker.id);
  }

  function prefsFor(userId: string): UserPrefs {
    return visiblePrefs(cleanPrefs(db.prefs[userId]), (cid) => !!db.channels[cid] && canSee(db.channels[cid], userId));
  }

  // Every open tab of a person, so a change on one device shows on the others at once.
  function sendToUser(userId: string, ev: ServerEvent): void {
    for (const [ws, uid] of clients) if (uid === userId) send(ws, ev);
  }

  function setPrefs(userId: string, next: UserPrefs): void {
    db.prefs[userId] = next;
    sendToUser(userId, { t: 'prefs', prefs: prefsFor(userId) });
    persist();
  }

  function snapshotFor(userId: string): Snapshot {
    const visibleChannels = Object.fromEntries(
      Object.entries(db.channels).filter(([, ch]) => canSee(ch, userId)),
    );
    const recent = recentMessages(db.messages, new Set(Object.keys(visibleChannels)), new Set(db.saved[userId] ?? []));
    return {
      me: userId,
      workspace: workspaceInfo(),
      users: Object.fromEntries(Object.entries(db.users).map(([id, u]) => [id, userView(u, db.users[userId])])),
      online: onlineIds(),
      channels: visibleChannels,
      messages: recent.messages,
      history: recent.history,
      canvases: Object.fromEntries(Object.entries(db.canvases).filter(([cid]) => visibleChannels[cid])),
      workflows: db.workflows.filter((w) => seesWorkflow(w, userId)),
      scheduled: db.scheduled.filter((s) => s.userId === userId),
      huddles: huddleList(userId),
      saved: db.saved[userId] ?? [],
      lists: Object.fromEntries(Object.entries(db.lists).filter(([cid]) => visibleChannels[cid])),
      sections: db.sections[userId] ?? [],
      starred: db.starred[userId] ?? [],
      groups: db.groups,
      settings: db.settings,
      termsAccepted: db.termsAccepted[userId] ?? 0,
      prefs: prefsFor(userId),
      admin: seesAdmin(userId) ? adminData(userId) : undefined,
      pages: pages.nodesFor(userId),
      pageFavorites: pages.favoritesFor(userId),
      teamspaces: pages.teamspacesFor(userId),
      inbox: pages.inboxFor(userId),
      roles: db.roles,
      myPermissions: [...permissionsOf(db.users[userId], db.roles)],
      pipelines: pipelines.stateFor(userId),
      decisions: decisions.stateFor(userId),
      threadsSince: chat.since(),
      emoji: db.emoji,
      votes: chat.votesFor(recent.messages, userId),
    };
  }

  // What Relay Bot may quote in a channel when this person asks: only what everyone who can read the answer can
  // already open. Otherwise asking in #general would copy a private channel into it.
  function quotable(ch: Channel, userId: string): Message[] {
    const readers = [userId, ...Object.values(db.users).filter((u) => !u.bot && !u.inactive && canSee(ch, u.id)).map((u) => u.id)];
    const open = new Set(Object.values(db.channels).filter((from) => readers.every((uid) => canSee(from, uid))).map((from) => from.id));
    return db.messages.filter((m) => open.has(m.channelId));
  }

  // @channel and @here work in a channel's own messages, for people whose role may call everyone. Anywhere else, and
  // whenever the bot repeats someone's words, they are only words.
  function callOut(ch: Channel, userId: string, text: string, inThread: boolean): Pick<Message, 'text' | 'here'> {
    if (!CALL_OUT.test(text)) return { text };
    CALL_OUT.lastIndex = 0;
    if (userId === BOT_ID || ch.kind === 'dm' || inThread || !allowed(userId, 'mentionAll')) return { text: plainCallOuts(text) };
    if (!text.includes('<!here>')) return { text };
    const online = new Set(onlineIds());
    return { text, here: ch.members.filter((u) => u !== userId && online.has(u)) };
  }

  function postMessage(
    channelId: string,
    userId: string,
    text: string,
    extra: Partial<Message> = {},
  ): Message | null {
    const ch = db.channels[channelId];
    if (!ch) return null;
    const message: Message = {
      id: randomUUID(),
      channelId,
      userId,
      ...callOut(ch, userId, text.slice(0, MAX_TEXT), !!extra.threadId),
      ts: Date.now(),
      reactions: {},
      ...extra,
    };
    db.messages.push(message);
    broadcastChannel(ch, { t: 'message', message });
    persist();
    runWorkflows(message);
    queueEmails(message, ch);
    sendPushes(message, ch);
    return message;
  }

  // Relay Bot answering one person in place: a line in the conversation that only their open tabs get. It is not kept,
  // so it is gone after a reload.
  function whisper(userId: string, channelId: string, text: string, threadId?: string): void {
    sendToUser(userId, { t: 'message', message: { id: randomUUID(), channelId, userId: BOT_ID, text, ts: Date.now(), reactions: {}, system: true, onlyYou: true, ...(threadId ? { threadId } : {}) } });
  }

  // Someone with no Relay tab open hears about a mention or a DM on their phone or desktop straight away.
  function sendPushes(m: Message, ch: Channel): void {
    if (!pusher.on) return;
    const now = Date.now();
    for (const uid of recipients(m, ch, db.users, db.groups, canSee)) {
      const subs = db.pushSubs[uid];
      if (!subs?.length || outside.isOnline(uid) || !mayPush(db.users[uid], cleanPrefs(db.prefs[uid]), ch.id, now)) continue;
      const payload = pushPayload(m, ch, db.users, id);
      for (const sub of subs) {
        void pusher.send(sub, payload).then((alive) => {
          if (alive) return;
          db.pushSubs[uid] = (db.pushSubs[uid] ?? []).filter((s) => s.endpoint !== sub.endpoint);
          persist();
        });
      }
    }
  }

  // People who are away hear about mentions and DMs by email, in one batch a couple of minutes later.
  const outbox: Outbox = new Map();
  const lastEmailed = new Map<string, number>();

  function queueEmails(m: Message, ch: Channel): void {
    if (!outside.mail) return;
    const now = Date.now();
    for (const uid of recipients(m, ch, db.users, db.groups, canSee)) {
      if (outside.isOnline(uid) || !mayEmail(db.users[uid], cleanPrefs(db.prefs[uid]), ch.id, now)) continue;
      enqueue(outbox, uid, { channelId: ch.id, messageId: m.id, ts: m.ts }, now);
    }
  }

  function sendDueEmails(): void {
    const mail = outside.mail;
    if (!mail) return;
    const now = Date.now();
    for (const [uid, items] of takeDue(outbox, lastEmailed, now)) {
      const user = db.users[uid];
      const prefs = cleanPrefs(db.prefs[uid]);
      // Things may have changed during the wait: they came back, read it, or the message is gone.
      if (outside.isOnline(uid) || !user?.email) continue;
      // Quiet hours only put it off: in the morning they should still hear about it.
      if (isQuiet(prefs.quiet, now)) {
        outbox.set(uid, { dueAt: now + 5 * 60_000, items });
        continue;
      }
      const lines = items.flatMap((p) => {
        const m = db.messages.find((x) => x.id === p.messageId);
        const ch = db.channels[p.channelId];
        if (!m || !ch || !canSee(ch, uid) || !mayEmail(user, prefs, ch.id, now) || m.ts <= (prefs.lastRead[ch.id] ?? 0)) return [];
        return [digestLine(m, ch, db.users)];
      });
      if (lines.length === 0) continue;
      lastEmailed.set(uid, now);
      const link = outside.appUrl ? `${outside.appUrl}/?ws=${encodeURIComponent(id)}` : undefined;
      mail.send({ to: user.email, ...digest(lines, db.meta.name, link) }).catch((err) => console.error('email failed:', err instanceof Error ? err.message : err));
    }
  }

  function runWorkflows(message: Message): void {
    if (message.userId === BOT_ID) return;
    for (const wf of db.workflows) {
      if (!wf.enabled || wf.trigger.type !== 'keyword') continue;
      const { keyword, channelId } = wf.trigger;
      if (channelId !== 'any' && channelId !== message.channelId) continue;
      if (!keywordHit(message.text, keyword) || !workflowMayPost(wf, db.channels[message.channelId])) continue;
      const vars = { userId: message.userId, channel: db.channels[message.channelId]?.name };
      postMessage(message.channelId, BOT_ID, fillWorkflow(workflowReply(wf, message.text), vars), { threadId: message.threadId ?? message.id });
    }
  }

  // The welcome each join workflow last posted per channel, and whom it greets.
  const welcomes = new Map<string, { messageId: string; userIds: string[]; at: number }>();

  function runJoinWorkflows(channelId: string, userId?: string): void {
    const ch = db.channels[channelId];
    for (const wf of db.workflows) {
      if (!wf.enabled || wf.trigger.type !== 'join' || wf.trigger.channelId !== channelId || !workflowMayPost(wf, ch)) continue;
      const key = `${wf.id} ${channelId}`;
      const last = welcomes.get(key);
      const newest = db.messages.findLast((m) => m.channelId === channelId && !m.threadId);
      // Someone joining right after another, with nothing said in between, is added to the same welcome.
      if (ch && userId && last && newest?.id === last.messageId && Date.now() - last.at < WELCOME_BATCH_MS) {
        if (!last.userIds.includes(userId)) last.userIds.push(userId);
        newest.text = fillWorkflow(wf.reply, { userIds: last.userIds, channel: ch.name });
        broadcastChannel(ch, { t: 'message', message: newest });
        persist();
        continue;
      }
      const posted = postMessage(channelId, BOT_ID, fillWorkflow(wf.reply, { userId, channel: ch?.name }));
      if (posted && userId) welcomes.set(key, { messageId: posted.id, userIds: [userId], at: posted.ts });
    }
  }

  function summarize(channelId: string, threadId?: string): string {
    const msgs = db.messages.filter(
      (m) => m.channelId === channelId && !m.system && m.userId !== BOT_ID && (threadId ? m.threadId === threadId || m.id === threadId : !m.threadId),
    );
    if (msgs.length === 0) return 'Nothing to summarize yet.';
    const people = [...new Set(msgs.map((m) => db.users[m.userId]?.name ?? 'someone'))];
    const last = msgs.slice(-3).map((m) => `• ${db.users[m.userId]?.name ?? 'someone'}: ${gistOf(m, db.users).slice(0, 90) || 'shared a file'}`);
    const links = msgs.filter((m) => /https?:\/\//.test(m.text)).length;
    return `**Recap** — ${msgs.length} ${msgs.length === 1 ? 'message' : 'messages'} from ${people.join(', ')}${links ? `, ${links} with links` : ''}.\n${last.join('\n')}`;
  }

  // Fetches a preview for the first link and pushes the updated message. Failures just mean no card.
  async function addPreview(m: Message): Promise<void> {
    const url = firstUrl(m.text);
    if (!url) return;
    const found = await preview(url).catch(() => null);
    const ch = db.channels[m.channelId];
    if (!found || !ch || !db.messages.includes(m)) return;
    m.preview = found;
    broadcastChannel(ch, { t: 'message', message: m });
    persist();
  }

  // Returns true when the user was added (so callers can announce it).
  // Adds a newcomer to the configured default channels, skipping any that were deleted or made
  // private since the setting was saved.
  function joinDefaultChannels(userId: string): void {
    for (const id of db.settings.defaultChannels) {
      const ch = db.channels[id];
      if (ch && ch.kind === 'public' && !ch.archived && ensureMember(ch, userId)) broadcastChannel(ch, { t: 'channel', channel: ch });
    }
  }

  function setTopic(ch: Channel, userId: string, text: string): void {
    const topic = text.trim().slice(0, 250);
    if (topic === ch.topic) return;
    ch.topic = topic;
    broadcastChannel(ch, { t: 'channel', channel: ch });
    postMessage(ch.id, BOT_ID, topic ? `<@${userId}> set the topic to: ${topic}` : `<@${userId}> cleared the topic.`, { system: true });
  }

  function ensureMember(ch: Channel, userId: string): boolean {
    if (ch.members.includes(userId)) return false;
    ch.members.push(userId);
    return true;
  }

  // A reply's thread must be a top-level message in the same channel; anything else posts top-level.
  function threadIn(channelId: string, threadId: unknown): string | undefined {
    if (typeof threadId !== 'string') return undefined;
    const parent = db.messages.find((m) => m.id === threadId);
    return parent && parent.channelId === channelId && !parent.threadId ? parent.id : undefined;
  }

  // Can this user answer in this thread of a channel where only admins post?
  const mayReply = (ch: Channel, userId: string, threadId: string | undefined): boolean => !!threadId && ch.kind !== 'dm' && !ch.archived && !db.users[userId]?.inactive;

  // Can this user put a message in this channel right now (visibility, posting policy, barriers)?
  function mayPost(ch: Channel, userId: string): boolean {
    if (!canSee(ch, userId) || !canPost(ch, db.users[userId])) return false;
    if (isGroupDM(ch)) return groupVerdict(ch, userId).ok;
    const other = ch.kind === 'dm' ? ch.members.find((u) => u !== userId) : undefined;
    return !(other && (db.users[other]?.inactive || !dmVerdict(userId, other).ok));
  }

  // A group DM: a DM with three or more people (server/connections.ts mayGroupDM).
  const isGroupDM = (ch: Channel) => ch.kind === 'dm' && ch.members.length > 2;
  function groupVerdict(ch: Channel, userId: string, creating = false) {
    return mayGroupDM(people, userId, ch.members.filter((u) => u !== DELETED_ID && !db.users[u]?.inactive), {
      creating, teammates: (a, b) => teammates(db.users[a], db.users[b], db.channels), canDM: allowed(userId, 'dmMembers'), barred: (a, b) => barred(a, b, db.groups, db.settings.barriers),
    });
  }

  // Workflows arrive from the client as-is. Keep only well-formed ones, and only let a publisher
  // point a workflow at a channel they could post in themselves (or leave an existing one as it was),
  // so the bot can't be used to write into private or admins-only channels.
  function cleanWorkflow(raw: unknown, userId: string): Workflow | null {
    if (!raw || typeof raw !== 'object') return null;
    const w = raw as Partial<Workflow>;
    const t = w.trigger as Partial<Record<string, unknown>> | undefined;
    if (!t || typeof t.channelId !== 'string') return null;
    const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
    let trigger: Workflow['trigger'];
    if (t.type === 'keyword') {
      const keyword = str(t.keyword, 100).trim();
      if (!keyword) return null;
      trigger = { type: 'keyword', keyword, channelId: t.channelId };
    } else if (t.type === 'join') {
      trigger = { type: 'join', channelId: t.channelId };
    } else if (t.type === 'schedule') {
      const time = str(t.time, 5);
      if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(time)) return null;
      const tz = typeof t.tzOffset === 'number' && Number.isFinite(t.tzOffset) && Math.abs(t.tzOffset) <= 840 ? Math.round(t.tzOffset) : undefined;
      trigger = { type: 'schedule', channelId: t.channelId, time, weekdaysOnly: !!t.weekdaysOnly, ...(tz === undefined ? {} : { tzOffset: tz }) };
    } else return null;
    const id = str(w.id, 64) || randomUUID();
    const prev = db.workflows.find((p) => p.id === id);
    const target = db.channels[trigger.channelId];
    const allowed =
      (trigger.type === 'keyword' && trigger.channelId === 'any') ||
      prev?.trigger.channelId === trigger.channelId ||
      (!!target && mayPost(target, userId));
    if (!allowed) return null;
    const reply = str(w.reply, 4000);
    if (!reply.trim()) return null;
    const branch = w.branch && typeof w.branch.contains === 'string' && w.branch.contains.trim() && str(w.branch.reply, 4000).trim()
      ? { contains: w.branch.contains.slice(0, 100), reply: str(w.branch.reply, 4000) }
      : undefined;
    return { id, name: str(w.name, 80) || 'Workflow', enabled: !!w.enabled, trigger, reply, branch };
  }

  function dmId(a: string, b: string): string {
    return `dm-${[a, b].sort().join('-')}`;
  }

    // Admit (or refuse) one signed-in connection into this workspace.
    function join(ws: WebSocket, identity: Identity, invite?: string): 'ok' | Extract<SignupVerdict, { ok: false }>['reason'] {
      const { userId, name, email, avatarUrl } = identity;
      if (db.removed.includes(userId)) return 'removed';
      let user = db.users[userId];
      const isMember = !!user && !user.inactive;
      const hasOwner = Object.values(db.users).some((u) => u.role === 'owner' && !u.inactive);
      const validInvite = validateInvite(invite, db.invites);
      // A workspace someone made but hasn't entered yet keeps its owner seat for them.
      const reservedForOther = id !== HQ && !!db.meta.createdBy && db.meta.createdBy !== userId;
      let role: 'owner' | 'member' | 'guest';
      if (id !== HQ && !hasOwner && !reservedForOther) role = 'owner';
      else {
        // The workspace's own sign-up policy (Admin, Invites): allowed domains, invites, the role for new people.
        const verdict = decideSignup({
          email,
          emailVerified: identity.emailVerified,
          isMember,
          removed: false, // already refused above
          // Once HQ is closed, being the first one in no longer makes you its owner: nobody is sent here any more,
          // so whoever asked for it by name would take it. RELAY_OWNER_EMAIL still can.
          hasOwner: id !== HQ || hasOwner || (!!db.meta.closedAt && !!db.settings.inviteOnly),
          ownerEmail: id === HQ ? process.env.RELAY_OWNER_EMAIL : undefined,
          allowedDomains: db.settings.allowedDomains,
          inviteOnly: !!db.settings.inviteOnly,
          validInvite,
          defaultRole: db.settings.defaultRole,
        });
        if (!verdict.ok) return verdict.reason;
        role = verdict.role;
      }

      if (!user) {
        user = {
          id: userId,
          name,
          color: COLORS[Object.keys(db.users).length % COLORS.length],
          title: '',
          status: { emoji: '', text: '' },
          role,
          email: email ?? undefined,
          avatarUrl,
        };
        db.users[userId] = user;
        joinDefaultChannels(userId);
        // What they wrote in an imported Slack export is theirs from now on.
        const ghosts = new Set(Object.keys(db.users));
        const claimed = slack.claim(userId, email);
        for (const cid of claimed) broadcastChannel(db.channels[cid], { t: 'channel', channel: db.channels[cid] });
        if (ghosts.size !== Object.keys(db.users).length) for (const uid of onlineIds()) resendInit(uid);
      } else {
        // Coming back after leaving: the invite rules above already ran, so this is a fresh start.
        if (user.inactive) {
          user.inactive = false;
          joinDefaultChannels(userId);
        }
        // Follow the account's name only while the person still uses it here: a name set in Settings stays.
        if (!user.name || user.name === identity.formerName) user.name = name;
        user.avatarUrl = avatarUrl ?? user.avatarUrl;
        user.email = email ?? user.email;
        if (role === 'owner') user.role = 'owner';
        // The owner holds every permission; a custom role would only confuse what their badge says.
        if (user.role === 'owner') delete user.customRole;
        user.role ??= 'member';
      }

      // The handle is the person's own, from the people document, the same in every workspace.
      const handle = people.profiles[userId]?.handle;
      if (handle) user.handle = handle;
      clients.set(ws, userId);
      send(ws, { t: 'init', snapshot: snapshotFor(userId) });
      broadcastUser(user);
      broadcast({ t: 'presence', online: onlineIds() });
      if (!isMember) runJoinWorkflows('general', userId);
      persist();
      return 'ok';
    }

  function soleOwner(userId: string): boolean {
    const owners = Object.values(db.users).filter((u) => u.role === 'owner' && !u.inactive);
    return owners.length === 1 && owners[0].id === userId;
  }

  // Disconnects every tab of a person at once and tells them why.
  function evict(userId: string, code: 'no-workspace' | 'removed' | 'left', message: string): void {
    for (const [ws, uid] of [...clients]) {
      if (uid !== userId) continue;
      send(ws, { t: 'error', message, code });
      leave(ws);
      onEvict(ws);
    }
  }

  // Takes a person out of the workspace (they stay as a name on old messages). DMs are kept:
  // the other side's history is theirs too.
  function retire(userId: string, code: 'no-workspace' | 'removed' | 'left', message: string): void {
    const user = db.users[userId];
    user.inactive = true;
    if (user.role === 'owner' || user.role === 'admin') user.role = 'member';
    db.scheduled = db.scheduled.filter((s) => s.userId !== userId);
    evict(userId, code, message);
    for (const ch of Object.values(db.channels)) {
      if (ch.kind === 'dm' || !ch.members.includes(userId)) continue;
      ch.members = ch.members.filter((u) => u !== userId);
      broadcastChannel(ch, { t: 'channel', channel: ch });
    }
    broadcastUser(user);
    persist();
  }

  // A DM's id is made from the two people in it. When one of them is erased the conversation moves to an id of
  // its own, so the same two people can start afresh if that person ever comes back.
  function archiveDM(ch: Channel): void {
    const from = ch.id;
    const to = `dm-${randomUUID()}`;
    delete db.channels[from];
    ch.id = to;
    ch.name = to;
    db.channels[to] = ch;
    for (const m of db.messages) if (m.channelId === from) m.channelId = to;
    for (const f of db.flags) if (f.channelId === from) f.channelId = to;
    for (const map of [db.canvases, db.lists] as Record<string, unknown>[]) {
      if (!(from in map)) continue;
      map[to] = map[from];
      delete map[from];
    }
    for (const [uid, list] of Object.entries(db.starred)) db.starred[uid] = list.map((c) => (c === from ? to : c));
    for (const list of Object.values(db.sections)) for (const sec of list) sec.channelIds = sec.channelIds.map((c) => (c === from ? to : c));
  }

  // Erases a person's data. Their messages stay in the conversation, credited to "Deleted user".
  function forget(userId: string): void {
    db.users[DELETED_ID] ??= { id: DELETED_ID, name: 'Deleted user', color: '#8a8f98', title: '', status: { emoji: '', text: '' }, role: 'member', inactive: true };
    for (const m of db.messages) {
      if (m.userId === userId) m.userId = DELETED_ID;
      for (const [emoji, who] of Object.entries(m.reactions)) {
        m.reactions[emoji] = who.filter((u) => u !== userId);
        if (m.reactions[emoji].length === 0) delete m.reactions[emoji];
      }
    }
    for (const f of db.flags) if (f.by === userId) f.by = DELETED_ID;
    for (const [id, kept] of bin) if (kept.messages.some((m) => m.userId === userId)) bin.delete(id);
    // Not "nobody": a workflow without an owner counts as built in and may post anywhere.
    for (const w of db.workflows) if (w.createdBy === userId) w.createdBy = DELETED_ID;
    for (const g of db.groups) g.members = g.members.filter((u) => u !== userId);
    for (const ch of Object.values(db.channels)) {
      if (!ch.members.includes(userId)) continue;
      ch.members = ch.kind === 'dm' ? [...new Set(ch.members.map((u) => (u === userId ? DELETED_ID : u)))] : ch.members.filter((u) => u !== userId);
      if (ch.kind === 'dm' && ch.members.length <= 2) archiveDM(ch);
    }
    db.scheduled = db.scheduled.filter((s) => s.userId !== userId);
    delete db.users[userId];
    delete db.prefs[userId];
    delete db.saved[userId];
    delete db.sections[userId];
    delete db.starred[userId];
    delete db.termsAccepted[userId];
    pages.forget(userId, DELETED_ID);
    chat.forget(userId, DELETED_ID);
  }

  async function handle(ws: WebSocket, ev: ClientEvent): Promise<void> {
    const userId = clients.get(ws);
    if (!userId) {
      send(ws, { t: 'error', message: 'Sign in to continue.', code: 'auth-required' });
      return;
    }

    const closed = chat.frozen(ev, userId);
    if (closed) return send(ws, { t: 'error', message: closed });
    const asked = await chat.handle(userId, ev);
    if (typeof asked === 'string') return send(ws, { t: 'error', message: asked });
    if (asked) return;
    if (await pages.handle(ws, userId, ev)) {
      // Teamspaces are pipeline teams: joining or leaving one changes which pipelines someone sees.
      if (ev.t === 'teamspace') pipelines.pushAll();
      return;
    }
    if (ev.t === 'pipeline') {
      const problem = await pipelines.handle(userId, ev);
      if (problem) send(ws, { t: 'error', message: problem });
      // A decision tracked by an item that just finished is done too.
      else if (decisions.syncItems((id) => db.workItems.some((i) => i.id === id && i.state === 'done'), userId)) persist();
      return;
    }
    if (ev.t === 'decision') {
      const problem = decisions.handle(userId, ev);
      if (problem) send(ws, { t: 'error', message: problem });
      return;
    }

    switch (ev.t) {
      case 'send': {
        const ch = db.channels[ev.channelId];
        if (!ch || !canSee(ch, userId) || typeof ev.text !== 'string') return;
        const threadId = threadIn(ch.id, ev.threadId);
        // In an admins-only channel everyone else can still answer in threads.
        const poster = canPost(ch, db.users[userId]);
        if (!poster && !mayReply(ch, userId, threadId)) {
          send(ws, { t: 'error', message: ch.archived ? `#${ch.name} is archived, so nobody can post in it.` : `Only admins can post in #${ch.name}` });
          return;
        }
        const other = ch.kind === 'dm' && !isGroupDM(ch) ? ch.members.find((u) => u !== userId) : undefined;
        const dm = isGroupDM(ch) ? groupVerdict(ch, userId) : other ? dmVerdict(userId, other) : { ok: true as const };
        if (!dm.ok) {
          send(ws, { t: 'error', message: dm.message });
          return;
        }
        if (other && db.users[other]?.inactive) {
          send(ws, { t: 'error', message: 'This person is no longer in the workspace.' });
          return;
        }
        // Posting in a public channel joins it; tell everyone so member lists stay right.
        if (ensureMember(ch, userId)) broadcastChannel(ch, { t: 'channel', channel: ch });
        const slash = parseSlash(ev.text);
        // `/me` and `/shrug` only change the text; the rest of the message goes the usual way, below.
        const text = slash?.kind === 'say' ? slash.text : ev.text;
        if (slash && slash.kind !== 'say') {
          if (!poster && (slash.kind === 'topic' || slash.kind === 'huddle')) {
            send(ws, { t: 'error', message: `Only admins can do that in #${ch.name}.` });
            return;
          }
          if (slash.kind === 'remind') {
            if (db.scheduled.filter((s) => s.userId === userId).length >= 100) {
              send(ws, { t: 'error', message: 'You can have up to 100 reminders and scheduled messages.' });
              return;
            }
            const target = slash.channel ? Object.values(db.channels).find((c) => c.kind !== 'dm' && c.name.toLowerCase() === slash.channel && canSee(c, userId) && canPost(c, db.users[userId])) : undefined;
            if (slash.channel && !target) {
              whisper(userId, ch.id, `I can't find a channel called #${slash.channel} that you can post in.`, threadId);
              return;
            }
            const at = Date.now() + slash.inMs;
            const sched: Scheduled = {
              id: randomUUID(),
              channelId: target ? target.id : dmId(userId, BOT_ID),
              userId,
              text: target ? slash.text : `Reminder: ${slash.text}`,
              at,
            };
            if (!target) openDM(userId, BOT_ID);
            db.scheduled.push(sched);
            sendScheduled(userId);
            persist();
            // What someone wants to remember is their own business, so only they get the answer.
            whisper(userId, ch.id, target ? `Done. I'll post "${slash.text}" in #${target.name} in ${slash.label}.` : `Got it. I'll remind you to "${slash.text}" in ${slash.label}.`, threadId);
          } else if (slash.kind === 'topic') {
            setTopic(ch, userId, slash.text);
          } else if (slash.kind === 'huddle') {
            joinHuddle(ws, ch.id);
          } else if (slash.kind === 'summarize') {
            postMessage(ch.id, BOT_ID, summarize(ch.id, threadId), { threadId: threadId });
          } else if (slash.kind === 'recap') {
            const dm = openDM(userId, BOT_ID);
            const visible = db.messages.filter((m) => db.channels[m.channelId] && canSee(db.channels[m.channelId], userId));
            postMessage(dm.id, BOT_ID, dailyRecap(visible, db.channels, db.users, Date.now() - 86_400_000, BOT_ID));
          } else if (slash.kind === 'explain') {
            postMessage(ch.id, BOT_ID, explainTerm(slash.term, quotable(ch, userId), db.users), { system: true, threadId: threadId });
          } else {
            whisper(userId, ch.id, slash.text, threadId);
          }
          return;
        }
        const offered = Array.isArray(ev.files) ? ev.files.slice(0, 5) : [];
        if (offered.length && !allowed(userId, 'uploadFiles')) {
          deny(ws, 'upload files');
          return;
        }
        const uploads = offered.map(cleanUpload).filter((f) => f !== null);
        // Say so when a file is dropped, instead of sending the message without it (or not at all) in silence.
        if (uploads.length < offered.length) send(ws, { t: 'error', message: `${offered.length - uploads.length === 1 ? 'A file' : 'Some files'} couldn't be attached: each must be under 10 MB.` });
        if (!text.trim() && !uploads.length) return;
        const stored = uploads.length ? await Promise.all(uploads.map((f) => files.offload(f))) : undefined;
        const posted = postMessage(ev.channelId, userId, text, { threadId: threadId, files: stored, ...(threadId && poster && ev.alsoChannel === true ? { inChannel: true } : {}) });
        if (posted) void addPreview(posted);
        // Talking to Relay Bot (its DM, or an @mention) gets an answer.
        if (posted && (ch.id === dmId(userId, BOT_ID) || ev.text.includes(`<@${BOT_ID}>`))) {
          const visible = quotable(ch, userId).filter((m) => m.userId !== BOT_ID && m.id !== posted.id);
          postMessage(ch.id, BOT_ID, botReply(ev.text, visible, db.users, BOT_ID), { threadId: threadId ?? (ch.kind === 'dm' ? undefined : posted.id) });
        }
        return;
      }
      case 'edit': {
        const m = db.messages.find((x) => x.id === ev.id);
        const home = m && db.channels[m.channelId];
        if (!m || !home || m.userId !== userId || typeof ev.text !== 'string') return;
        if (!canStillEdit(m, Date.now())) {
          send(ws, { t: 'error', message: 'The 15-minute editing window for this message has closed.' });
          return;
        }
        if (!mayPost(home, userId) && !(canSee(home, userId) && mayReply(home, userId, m.threadId))) {
          send(ws, { t: 'error', message: `You can't edit messages in ${home.kind === 'dm' ? 'this conversation' : `#${home.name}`} right now.` });
          return;
        }
        preserve(m);
        // An edit can't call everyone after the fact.
        const edited = ev.text.slice(0, MAX_TEXT);
        m.text = callOutIn(edited) === callOutIn(m.text) ? edited : plainCallOuts(edited);
        m.edited = true;
        m.editedAt = Date.now();
        if (m.preview && firstUrl(m.text) !== m.preview.url) delete m.preview;
        const ch = db.channels[m.channelId];
        if (ch) broadcastChannel(ch, { t: 'message', message: m });
        persist();
        if (!m.preview) void addPreview(m);
        return;
      }
      case 'delete': {
        const idx = db.messages.findIndex((x) => x.id === ev.id);
        const m = db.messages[idx];
        if (!m) return;
        const from = db.channels[m.channelId];
        if (m.userId !== userId && !(allowed(userId, 'deleteMessages') && from && canSee(from, userId))) return;
        const gone = db.messages.filter((x) => x.id === ev.id || x.threadId === ev.id);
        gone.forEach(preserve);
        keepForUndo(userId, m.id, gone);
        db.messages = db.messages.filter((x) => !gone.includes(x));
        chat.removed(gone);
        if (m.userId !== userId) audit(userId, 'message.delete', `Removed a message by ${db.users[m.userId]?.name ?? m.userId}`);
        const ch = db.channels[m.channelId];
        if (ch) broadcastChannel(ch, { t: 'messageDeleted', id: m.id });
        persist();
        return;
      }
      case 'undelete': {
        const kept = typeof ev.id === 'string' ? bin.get(ev.id) : undefined;
        const home = kept && db.channels[kept.messages[0].channelId];
        if (!kept || kept.by !== userId || !home || !canSee(home, userId) || home.archived) {
          send(ws, { t: 'error', message: 'It is too late to bring that message back.' });
          return;
        }
        clearTimeout(kept.timer);
        bin.delete(ev.id);
        // A reply whose thread was deleted in between has nowhere to go back to.
        const back = kept.messages.filter((m) => !m.threadId || db.messages.some((x) => x.id === m.threadId) || kept.messages.some((x) => x.id === m.threadId));
        db.messages = [...db.messages, ...back].sort((a, b) => a.ts - b.ts);
        for (const [mid, votes] of Object.entries(kept.votes)) db.votes[mid] = votes;
        for (const [mid, forwarded] of Object.entries(kept.forwards)) {
          const copy = db.messages.find((x) => x.id === mid);
          if (!copy) continue;
          copy.forwarded = forwarded;
          const ch = db.channels[copy.channelId];
          if (ch) broadcastChannel(ch, { t: 'message', message: copy });
        }
        for (const message of back) broadcastChannel(home, { t: 'message', message });
        if (kept.messages[0].userId !== userId) audit(userId, 'message.restore', `Brought back a message by ${db.users[kept.messages[0].userId]?.name ?? kept.messages[0].userId}`);
        persist();
        return;
      }
      case 'react': {
        const m = db.messages.find((x) => x.id === ev.id);
        if (!m || !db.channels[m.channelId] || !canSee(db.channels[m.channelId], userId)) return;
        if (typeof ev.emoji !== 'string' || !ev.emoji) return;
        const own = customName(ev.emoji);
        // One's own reaction can still be taken back after an emoji was removed.
        if (own ? !db.emoji.some((e) => e.name === own) && !Object.hasOwn(m.reactions, ev.emoji) : ev.emoji.length > 16) return;
        // An own key or nothing: "constructor" is not a reaction.
        const list = Object.hasOwn(m.reactions, ev.emoji) ? m.reactions[ev.emoji] : [];
        if (ev.emoji in Object.prototype || (!list.length && Object.keys(m.reactions).length >= 50)) return;
        m.reactions[ev.emoji] = list.includes(userId) ? list.filter((u) => u !== userId) : [...list, userId];
        if (m.reactions[ev.emoji].length === 0) delete m.reactions[ev.emoji];
        const ch = db.channels[m.channelId];
        if (ch) broadcastChannel(ch, { t: 'message', message: m });
        persist();
        return;
      }
      case 'pin': {
        const m = db.messages.find((x) => x.id === ev.id);
        const home = m && db.channels[m.channelId];
        if (!m || !home || !canSee(home, userId)) return;
        if (!home.members.includes(userId)) {
          send(ws, { t: 'error', message: `Join #${home.name} to pin messages.` });
          return;
        }
        m.pinned = !m.pinned;
        const ch = db.channels[m.channelId];
        if (ch) broadcastChannel(ch, { t: 'message', message: m });
        persist();
        return;
      }
      case 'save': {
        const list = db.saved[userId] ?? [];
        if (!list.includes(ev.id)) {
          const m = db.messages.find((x) => x.id === ev.id);
          if (!m || !db.channels[m.channelId] || !canSee(db.channels[m.channelId], userId)) return;
        }
        db.saved[userId] = list.includes(ev.id) ? list.filter((i) => i !== ev.id) : [...list, ev.id].slice(-MAX_SAVED);
        sendToUser(userId, { t: 'saved', saved: db.saved[userId] });
        persist();
        return;
      }
      case 'createChannel': {
        if (typeof ev.name !== 'string' || typeof ev.topic !== 'string') return;
        if (!allowed(userId, 'manageChannels')) {
          deny(ws, 'create channels');
          return;
        }
        if (Object.values(db.channels).filter((c) => c.kind !== 'dm').length >= MAX_CHANNELS) {
          send(ws, { t: 'error', message: `A workspace can have up to ${MAX_CHANNELS} channels.` });
          return;
        }
        const name = channelSlug(ev.name);
        if (!name) {
          send(ws, { t: 'error', message: 'Channel name required' });
          return;
        }
        if (Object.values(db.channels).some((c) => c.name === name && c.kind !== 'dm')) {
          send(ws, { t: 'error', message: `#${name} already exists` });
          return;
        }
        const ch: Channel = {
          id: randomUUID(),
          name,
          topic: ev.topic.slice(0, 200),
          kind: ev.kind === 'private' ? 'private' : 'public',
          members: [userId],
          createdAt: Date.now(),
          createdBy: userId,
        };
        db.channels[ch.id] = ch;
        broadcastChannel(ch, { t: 'channel', channel: ch });
        audit(userId, 'channel.create', `${ch.kind} #${ch.name}`);
        persist();
        return;
      }
      case 'join': {
        const ch = db.channels[ev.channelId];
        if (!ch || ch.kind !== 'public' || !canSee(ch, userId)) return;
        if (!ensureMember(ch, userId)) return;
        broadcastChannel(ch, { t: 'channel', channel: ch });
        decisions.pushAll();
        postMessage(ch.id, BOT_ID, `<@${userId}> joined the channel.`, { system: true });
        runJoinWorkflows(ch.id, userId);
        persist();
        return;
      }
      case 'leave': {
        const ch = db.channels[ev.channelId];
        if (!ch || ch.kind === 'dm' || !ch.members.includes(userId)) return;
        ch.members = ch.members.filter((u) => u !== userId);
        broadcastChannel(ch, { t: 'channel', channel: ch });
        // Someone leaving a private channel can no longer see it, so the broadcast above skips
        // them; resend their snapshot so it drops out of their sidebar.
        if (!canSee(ch, userId)) {
          leaveHuddle(userId, ch.id);
          resendInit(userId);
        }
        persist();
        return;
      }
      case 'pushSubscribe': {
        const sub = cleanSub(ev.sub, Date.now());
        if (!sub) return;
        // One browser, one person: whoever subscribed it before here no longer gets its notifications.
        for (const [uid, subs] of Object.entries(db.pushSubs)) if (uid !== userId && subs.some((s) => s.endpoint === sub.endpoint)) db.pushSubs[uid] = subs.filter((s) => s.endpoint !== sub.endpoint);
        db.pushSubs[userId] = addSub(db.pushSubs[userId] ?? [], sub);
        persist();
        return;
      }
      case 'pushUnsubscribe': {
        if (typeof ev.endpoint !== 'string') return;
        db.pushSubs[userId] = (db.pushSubs[userId] ?? []).filter((s) => s.endpoint !== ev.endpoint);
        persist();
        return;
      }
      case 'openGroupDM': {
        // A new conversation every time: adding someone to a group starts a fresh one, so they never see what
        // was said before they joined.
        if (!Array.isArray(ev.userIds) || ev.userIds.length > GROUP_DM_MAX) return;
        const members = [...new Set([userId, ...ev.userIds.filter((u): u is string => typeof u === 'string' && Object.hasOwn(db.users, u) && !db.users[u].inactive && !db.users[u].bot)])];
        const ch: Channel = { id: `dm-g-${randomUUID()}`, name: '', topic: '', kind: 'dm', members, createdAt: Date.now() };
        const verdict = groupVerdict(ch, userId, true);
        if (!verdict.ok) {
          send(ws, { t: 'error', message: verdict.message });
          return;
        }
        // The same people again: open the group they already have rather than a second one.
        const same = (c: Channel) => c.kind === 'dm' && c.id.startsWith('dm-g-') && c.members.length === members.length && members.every((u) => c.members.includes(u));
        const existing = Object.values(db.channels).find(same);
        if (existing) {
          send(ws, { t: 'channel', channel: existing });
          send(ws, { t: 'groupDMOpened', channelId: existing.id });
          return;
        }
        ch.name = ch.id;
        db.channels[ch.id] = ch;
        persist();
        broadcastChannel(ch, { t: 'channel', channel: ch });
        send(ws, { t: 'groupDMOpened', channelId: ch.id });
        return;
      }
      case 'openDM': {
        if (typeof ev.userId !== 'string' || !Object.hasOwn(db.users, ev.userId) || db.users[ev.userId].inactive) return;
        const verdict = dmVerdict(userId, ev.userId);
        if (!verdict.ok) {
          send(ws, { t: 'error', message: verdict.message });
          return;
        }
        openDM(userId, ev.userId);
        return;
      }
      case 'typing': {
        const ch = db.channels[ev.channelId];
        if (!ch || !canSee(ch, userId)) return;
        broadcast({ t: 'typing', channelId: ch.id, userId }, (uid) => uid !== userId && canSee(ch, uid));
        return;
      }
      case 'profile': {
        const user = db.users[userId];
        if (typeof ev.name === 'string') user.name = ev.name.trim().slice(0, 40) || user.name;
        if (typeof ev.title === 'string') user.title = ev.title.slice(0, 80);
        if (ev.status && typeof ev.status.emoji === 'string' && typeof ev.status.text === 'string') {
          const { until } = ev.status;
          const ends = typeof until === 'number' && until > Date.now() && until < Date.now() + 366 * 86_400_000 && !!(ev.status.emoji || ev.status.text.trim());
          user.status = { emoji: ev.status.emoji.slice(0, 8), text: ev.status.text.slice(0, 80), ...(ends ? { until } : {}) };
        }
        Object.assign(user, cleanProfile(ev));
        broadcastUser(user);
        persist();
        return;
      }
      case 'profilePicture': {
        const kind = ev.kind === 'cover' || ev.kind === 'photo' ? ev.kind : null;
        if (!kind) return;
        let url = '';
        if (ev.file) {
          if (!allowed(userId, 'uploadFiles')) return deny(ws, 'upload files');
          const upload = cleanPicture(ev.file, kind);
          if (!upload) {
            send(ws, { t: 'error', message: 'That picture can’t be used. Choose a JPG, PNG or WebP under 3 MB.' });
            return;
          }
          const stored = await files.offload(upload);
          url = stored.url ?? stored.dataUrl ?? '';
        }
        // They may have left while the picture was being stored.
        const user = db.users[userId];
        if (!user || user.inactive) return;
        if (kind === 'cover') user.cover = url;
        else if (url) user.photo = { url };
        else delete user.photo;
        broadcastUser(user);
        persist();
        return;
      }
      case 'canvas': {
        const ch = db.channels[ev.channelId];
        if (!ch || !canSee(ch, userId) || typeof ev.content !== 'string') return;
        if (!ch.members.includes(userId)) {
          send(ws, { t: 'error', message: `Join #${ch.name} to edit its canvas.` });
          return;
        }
        db.canvases[ch.id] = ev.content.slice(0, 100_000);
        broadcastChannel(ch, { t: 'canvas', channelId: ch.id, content: db.canvases[ch.id] });
        persist();
        return;
      }
      case 'workflows': {
        if (db.users[userId]?.role === 'guest' || !Array.isArray(ev.list)) return;
        const merged = mergeWorkflows(db.workflows, ev.list.slice(0, 50).map((w) => cleanWorkflow(w, userId)).filter((w) => w !== null), { id: userId, admin: isAdmin(db.users[userId]) }, 50, (w) => seesWorkflow(w, userId));
        db.workflows = merged.list;
        broadcastWorkflows();
        if (merged.rejected) send(ws, { t: 'error', message: 'Workflows published by other people were left unchanged. Only their creator or an admin can edit them.' });
        audit(userId, 'workflows.publish', `${db.workflows.length} workflows${merged.overrode ? `, changed ${merged.overrode} by other people` : ''}`);
        persist();
        return;
      }
      case 'schedule': {
        const ch = db.channels[ev.channelId];
        if (!ch || typeof ev.text !== 'string' || !ev.text.trim() || typeof ev.at !== 'number' || ev.at < Date.now() || ev.at > Date.now() + MAX_SCHEDULE_MS) return;
        if (!mayPost(ch, userId)) {
          send(ws, { t: 'error', message: `You can't post in ${ch.kind === 'dm' ? 'this conversation' : `#${ch.name}`}.` });
          return;
        }
        if (db.scheduled.filter((s) => s.userId === userId).length >= 100) {
          send(ws, { t: 'error', message: 'You can have up to 100 scheduled messages.' });
          return;
        }
        db.scheduled.push({ id: randomUUID(), channelId: ch.id, userId, text: ev.text.slice(0, MAX_TEXT), at: ev.at });
        sendScheduled(userId);
        persist();
        return;
      }
      case 'unschedule': {
        db.scheduled = db.scheduled.filter((s) => !(s.id === ev.id && s.userId === userId));
        sendScheduled(userId);
        persist();
        return;
      }
      case 'huddle': {
        const ch = db.channels[ev.channelId];
        if (!ch || !canSee(ch, userId)) return;
        const other = ch.kind === 'dm' && !isGroupDM(ch) ? ch.members.find((u) => u !== userId) : undefined;
        const dmCall = ev.action !== 'join' ? { ok: true as const } : isGroupDM(ch) ? groupVerdict(ch, userId) : other ? dmVerdict(userId, other) : { ok: true as const };
        if (!dmCall.ok) {
          send(ws, { t: 'error', message: dmCall.message });
          return;
        }
        if (ev.action === 'join') joinHuddle(ws, ch.id);
        else leaveHuddle(userId, ch.id);
        return;
      }
      case 'huddleModerate': {
        const call = calls.get(ev.channelId);
        const ch = db.channels[ev.channelId];
        if (!call || !ch || !canSee(ch, userId) || typeof ev.userId !== 'string' || ev.userId === userId) return;
        if (!allowed(userId, 'moderateHuddles')) {
          send(ws, { t: 'error', message: 'Only people who can moderate huddles can do that.' });
          return;
        }
        const targets = [...call.keys()].filter((other) => clients.get(other) === ev.userId);
        if (!targets.length || (ev.action !== 'mute' && ev.action !== 'disconnect')) return;
        const byName = db.users[userId]?.name ?? 'An admin';
        for (const other of targets) send(other, { t: 'huddleModerated', channelId: ch.id, action: ev.action, byName });
        if (ev.action === 'disconnect') leaveHuddle(ev.userId, ch.id);
        audit(userId, `huddle.${ev.action}`, `${ev.action === 'mute' ? 'Muted' : 'Disconnected'} ${db.users[ev.userId]?.name ?? ev.userId} in a huddle`);
        return;
      }
      case 'rtc': {
        if (!ev.signal || !['description', 'candidate', 'state'].includes(ev.signal.kind) || JSON.stringify(ev.signal).length > 100_000) return;
        // Signals only travel between two tabs in the same huddle of this workspace.
        for (const call of calls.values()) {
          const from = call.get(ws);
          if (!from) continue;
          for (const [peer, id] of call) if (id === ev.to && peer !== ws) send(peer, { t: 'rtc', from, signal: ev.signal });
          return;
        }
        return;
      }
      case 'listItem': {
        const ch = db.channels[ev.channelId];
        if (!ch || !canSee(ch, userId)) return;
        if (!ch.members.includes(userId)) {
          send(ws, { t: 'error', message: `Join #${ch.name} to edit its list.` });
          return;
        }
        const next = applyListPatch(db.lists[ch.id] ?? [], ev, (id) => !!db.users[id] && ch.members.includes(id));
        if (!next) return;
        db.lists[ch.id] = next;
        broadcastChannel(ch, { t: 'lists', channelId: ch.id, items: next });
        persist();
        return;
      }
      case 'sections': {
        if (!Array.isArray(ev.sections)) return;
        db.sections[userId] = ev.sections.slice(0, 30).map((sec) => ({
          id: String(sec.id || randomUUID()).slice(0, 64),
          name: String(sec.name).slice(0, 40) || 'Section',
          channelIds: (Array.isArray(sec.channelIds) ? sec.channelIds : []).filter((cid) => db.channels[cid] && canSee(db.channels[cid], userId)).slice(0, 500),
        }));
        sendToUser(userId, { t: 'sections', sections: db.sections[userId] });
        persist();
        return;
      }
      case 'groups': {
        if (!allowed(userId, 'manageWorkspace') || !Array.isArray(ev.groups)) return;
        db.groups = ev.groups.slice(0, 100).map((g) => ({
          id: String(g.id || randomUUID()).slice(0, 64),
          handle: String(g.handle ?? '').toLowerCase().replace(/[^a-z0-9-_]/g, '').slice(0, 30) || 'group',
          name: String(g.name).slice(0, 60),
          members: [...new Set((Array.isArray(g.members) ? g.members : []).filter((u) => typeof u === 'string' && !!db.users[u]))],
        }));
        broadcast({ t: 'groups', groups: db.groups });
        // Pages can be shared with a group, so who sees which pages just changed. Groups are pipeline teams too.
        for (const uid of onlineIds()) pages.resync(uid);
        pipelines.pushAll();
        audit(userId, 'groups.update', `${db.groups.length} user groups`);
        persist();
        return;
      }
      case 'flag': {
        const m = db.messages.find((x) => x.id === ev.id);
        if (!m || !db.channels[m.channelId] || !canSee(db.channels[m.channelId], userId) || typeof ev.reason !== 'string') return;
        if (db.flags.some((f) => f.messageId === m.id && f.by === userId)) return;
        // A cap per person, so nobody can use up the shared one and stop others from reporting.
        if (db.flags.length >= 1000 || db.flags.filter((f) => f.by === userId).length >= MAX_OPEN_FLAGS) {
          send(ws, { t: 'error', message: 'There are too many open reports. Ask an admin to review them.' });
          return;
        }
        db.flags.push({
          id: randomUUID(),
          messageId: m.id,
          channelId: m.channelId,
          by: userId,
          reason: ev.reason.slice(0, 200),
          ts: Date.now(),
          excerpt: (m.text || gistOf(m, db.users)).slice(0, 200),
        });
        audit(userId, 'message.flag', ev.reason.slice(0, 80));
        persist();
        return;
      }
      case 'resolveFlag': {
        if (!allowed(userId, 'manageWorkspace')) return;
        const flag = db.flags.find((f) => f.id === ev.id);
        if (!flag) return;
        db.flags = db.flags.filter((f) => f.id !== ev.id);
        if (ev.removeMessage) {
          const m = db.messages.find((x) => x.id === flag.messageId);
          if (m) {
            const gone = db.messages.filter((x) => x.id === m.id || x.threadId === m.id);
            gone.forEach(preserve);
            db.messages = db.messages.filter((x) => !gone.includes(x));
            chat.removed(gone);
            const ch = db.channels[m.channelId];
            if (ch) broadcastChannel(ch, { t: 'messageDeleted', id: m.id });
          }
        }
        audit(userId, 'flag.resolve', ev.removeMessage ? 'Removed flagged message' : 'Dismissed flag');
        persist();
        return;
      }
      case 'role':
      case 'assignRole': {
        // `role` is the older event for the built-in roles; both go through the same rules (server/access.ts).
        const roleId = ev.t === 'role' ? ev.role : ev.roleId;
        const target = typeof ev.userId === 'string' && Object.hasOwn(db.users, ev.userId) ? db.users[ev.userId] : undefined;
        // An id nobody has (or a JavaScript internal like __proto__) gets no answer at all.
        if (typeof roleId !== 'string' || !target) return;
        const verdict = assignVerdict(db.users[userId], target, db.roles, roleId);
        if (!verdict.ok || !target) {
          if (!verdict.ok) send(ws, { t: 'error', message: verdict.message });
          return;
        }
        if (isBuiltInRole(roleId)) {
          target.role = roleId as User['role'];
          delete target.customRole;
        } else {
          // A custom role sits on a base tier; guests stay guests, anyone else becomes a member underneath.
          if (target.role === 'admin') target.role = 'member';
          target.customRole = roleId;
        }
        broadcastUser(target);
        audit(userId, 'role.assign', `${target.name} → ${db.roles.find((r) => r.id === roleId)?.name ?? roleId}`);
        resendInit(target.id);
        pages.resync(target.id);
        persist();
        return;
      }
      case 'roleSave': {
        const r = ev.role;
        if (!r || typeof r !== 'object' || typeof r.id !== 'string') return;
        const id = r.id === 'new' ? `role-${randomUUID().slice(0, 8)}` : r.id;
        const prev = db.roles.find((x) => x.id === id);
        if (r.id !== 'new' && !prev) return;
        const verdict = roleSaveVerdict(db.users[userId], db.roles, { id, permissions: r.permissions });
        if (!verdict.ok) {
          send(ws, { t: 'error', message: verdict.message });
          return;
        }
        const next = cleanRoles([...db.roles.filter((x) => x.id !== id), { ...prev, id, name: typeof r.name === 'string' ? r.name : prev?.name, color: r.color, permissions: cleanPermissions(r.permissions) }]);
        if (!next.some((x) => x.id === id)) {
          send(ws, { t: 'error', message: 'Give the role a name.' });
          return;
        }
        // Keep the order people arranged: a changed role stays where it was, a new one goes last.
        db.roles = prev ? db.roles.map((x) => next.find((y) => y.id === x.id)!) : next;
        audit(userId, prev ? 'role.update' : 'role.create', `${next.find((x) => x.id === id)!.name}: ${cleanPermissions(r.permissions).join(', ') || 'no permissions'}`);
        rolesChanged();
        return;
      }
      case 'roleDelete': {
        const verdict = roleDeleteVerdict(db.users[userId], db.roles, ev.id);
        if (!verdict.ok) {
          send(ws, { t: 'error', message: verdict.message });
          return;
        }
        const gone = db.roles.find((r) => r.id === ev.id)!;
        db.roles = db.roles.filter((r) => r.id !== ev.id);
        // Its holders fall back to their base role; channels and spaces stop naming it (and never open up because of it).
        for (const u of Object.values(db.users)) if (u.customRole === ev.id) delete u.customRole;
        for (const ch of Object.values(db.channels)) if (ch.roles?.includes(ev.id)) ch.roles = withoutRole(ch.roles, ev.id);
        pages.dropRole(ev.id);
        audit(userId, 'role.delete', gone.name);
        rolesChanged();
        return;
      }
      case 'transferOwnership': {
        const actor = db.users[userId];
        const target = typeof ev.userId === 'string' && Object.hasOwn(db.users, ev.userId) ? db.users[ev.userId] : undefined;
        const verdict = transferVerdict(actor, target);
        if (!verdict.ok || !target) {
          if (!verdict.ok) send(ws, { t: 'error', message: verdict.message });
          return;
        }
        target.role = 'owner';
        delete target.customRole;
        actor.role = 'admin';
        broadcastUser(target);
        broadcastUser(actor);
        audit(userId, 'owner.transfer', `${actor.name} → ${target.name}`);
        for (const uid of [userId, target.id]) {
          resendInit(uid);
          pages.resync(uid);
        }
        persist();
        return;
      }
      case 'channelRoles': {
        const ch = db.channels[ev.channelId];
        if (!ch || ch.kind === 'dm' || !Array.isArray(ev.roles)) return;
        if (!allowed(userId, 'manageWorkspace')) {
          deny(ws, 'limit who sees a channel');
          return;
        }
        const list = [...new Set(ev.roles.filter((r): r is string => typeof r === 'string' && db.roles.some((x) => x.id === r)))];
        if (list.length) ch.roles = list;
        else delete ch.roles;
        audit(userId, 'channel.roles', `#${ch.name}: ${list.length ? list.map((r) => db.roles.find((x) => x.id === r)!.name).join(', ') : 'everyone'}`);
        // Who sees it just changed, so everyone gets a fresh view; anyone shut out leaves its huddle.
        for (const uid of onlineIds()) {
          if (!canSee(ch, uid)) leaveHuddle(uid, ch.id);
          resendInit(uid);
        }
        persist();
        return;
      }
      case 'channelEdit': {
        const ch = db.channels[ev.channelId];
        if (!ch || ch.kind === 'dm' || !canSee(ch, userId)) return;
        if (typeof ev.name === 'string') {
          if (!allowed(userId, 'manageWorkspace') && ch.createdBy !== userId) {
            send(ws, { t: 'error', message: 'Only the person who made this channel, or an admin, can rename it.' });
            return;
          }
          const name = channelSlug(ev.name);
          if (!name || name === ch.name) return;
          if (Object.values(db.channels).some((c) => c.kind !== 'dm' && c.name === name)) {
            send(ws, { t: 'error', message: `#${name} already exists` });
            return;
          }
          const was = ch.name;
          ch.name = name;
          broadcastChannel(ch, { t: 'channel', channel: ch });
          postMessage(ch.id, BOT_ID, `<@${userId}> renamed this channel from #${was} to #${name}.`, { system: true });
          audit(userId, 'channel.rename', `#${was} → #${name}`);
        }
        if (typeof ev.topic === 'string') {
          if (!ch.members.includes(userId) || !mayPost(ch, userId)) {
            send(ws, { t: 'error', message: `You can't change the topic of #${ch.name}.` });
            return;
          }
          setTopic(ch, userId, ev.topic);
        }
        persist();
        return;
      }
      case 'channelPolicy': {
        const ch = db.channels[ev.channelId];
        if (!ch || ch.kind === 'dm' || !allowed(userId, 'manageWorkspace')) return;
        ch.postingPolicy = ev.postingPolicy === 'admins' ? 'admins' : 'everyone';
        broadcastChannel(ch, { t: 'channel', channel: ch });
        audit(userId, 'channel.policy', `#${ch.name}: ${ch.postingPolicy} can post`);
        persist();
        return;
      }
      case 'addMember': {
        const ch = db.channels[ev.channelId];
        if (!ch || ch.kind === 'dm' || !db.users[ev.userId] || db.users[ev.userId].inactive || !ch.members.includes(userId)) return;
        if (db.users[userId]?.role === 'guest') {
          send(ws, { t: 'error', message: 'Guests can’t add people to channels.' });
          return;
        }
        if (ch.members.includes(ev.userId)) return;
        if (db.users[ev.userId].role === 'guest' && !isAdmin(db.users[userId])) {
          send(ws, { t: 'error', message: 'Only admins can add guests to channels.' });
          return;
        }
        ensureMember(ch, ev.userId);
        broadcastChannel(ch, { t: 'channel', channel: ch });
        resendInit(ev.userId);
        postMessage(ch.id, BOT_ID, `<@${userId}> added <@${ev.userId}>.`, { system: true });
        runJoinWorkflows(ch.id, ev.userId);
        audit(userId, 'channel.addMember', `${db.users[ev.userId].name} → #${ch.name}`);
        return;
      }
      case 'settings': {
        if (!allowed(userId, 'manageWorkspace')) return;
        // Partial updates: the invite switch and the policies form each send only their own fields.
        const next = { ...db.settings, ...ev.settings };
        const terms = (next.terms ?? '').slice(0, 20_000);
        db.settings = {
          inviteOnly: !!next.inviteOnly,
          retentionDays: Math.max(0, Math.min(3650, Math.floor(next.retentionDays) || 0)),
          terms,
          termsVersion: terms !== db.settings.terms ? db.settings.termsVersion + 1 : db.settings.termsVersion,
          barriers: (Array.isArray(next.barriers) ? next.barriers : []).filter((p) => Array.isArray(p) && p.length === 2).slice(0, 200).filter(([a, b]) => a !== b && db.groups.some((g) => g.id === a) && db.groups.some((g) => g.id === b)),
          allowedDomains: normalizeDomains(next.allowedDomains),
          defaultRole: next.defaultRole === 'guest' ? 'guest' : 'member',
          defaultChannels: [...new Set((Array.isArray(next.defaultChannels) ? next.defaultChannels : []).filter((c): c is string => typeof c === 'string' && db.channels[c]?.kind === 'public'))].slice(0, 20),
          orgName: (typeof next.orgName === 'string' ? next.orgName : '').trim().slice(0, 60),
        };
        broadcast({ t: 'settings', settings: db.settings });
        audit(userId, 'settings.update', `${db.settings.inviteOnly ? 'invite-only' : 'open sign-up'}, retention ${db.settings.retentionDays || '∞'}d, ${db.settings.barriers.length} barriers, terms v${db.settings.termsVersion}, ${db.settings.allowedDomains.length} domains`);
        applyRetention();
        persist();
        return;
      }
      case 'legalHold': {
        if (!allowed(userId, 'manageWorkspace') || !db.users[ev.userId]) return;
        db.legalHolds = ev.on ? [...new Set([...db.legalHolds, ev.userId])] : db.legalHolds.filter((u) => u !== ev.userId);
        audit(userId, ev.on ? 'legalHold.place' : 'legalHold.release', db.users[ev.userId].name);
        persist();
        return;
      }
      case 'inviteCreate': {
        if (!allowed(userId, 'inviteMembers')) return;
        const inv = { code: generateCode(), createdBy: userId, createdAt: Date.now(), expiresAt: Date.now() + INVITE_MS, revoked: false };
        db.invites.push(inv);
        audit(userId, 'invite.create', inviteLabel(inv.code));
        persist();
        return;
      }
      case 'inviteRevoke': {
        if (!allowed(userId, 'inviteMembers')) return;
        const inv = db.invites.find((i) => i.code === ev.code);
        if (!inv) return;
        inv.revoked = true;
        audit(userId, 'invite.revoke', inviteLabel(inv.code));
        persist();
        return;
      }
      case 'renameWorkspace': {
        if (!allowed(userId, 'manageWorkspace')) return;
        const name = typeof ev.name === 'string' ? ev.name.trim().slice(0, 40) : '';
        if (!name) return;
        db.meta.name = name;
        broadcast({ t: 'workspace', workspace: workspaceInfo() });
        audit(userId, 'workspace.rename', name);
        persist();
        return;
      }
      case 'star': {
        const mine = db.starred[userId] ?? [];
        const ch = db.channels[ev.channelId];
        if (!mine.includes(ev.channelId) && (!ch || !canSee(ch, userId))) return;
        db.starred[userId] = mine.includes(ev.channelId) ? mine.filter((c) => c !== ev.channelId) : [...mine, ev.channelId].slice(-500);
        for (const [cws, uid] of clients) if (uid === userId) send(cws, { t: 'starred', list: db.starred[userId] });
        persist();
        return;
      }
      case 'acceptTerms': {
        db.termsAccepted[userId] = db.settings.termsVersion;
        send(ws, { t: 'termsAccepted', version: db.settings.termsVersion });
        persist();
        return;
      }
      case 'leaveWorkspace': {
        if (soleOwner(userId)) {
          send(ws, { t: 'error', message: 'Make someone else an owner before you leave.' });
          return;
        }
        audit(userId, 'member.leave', db.users[userId].name);
        // 'left' (not 'no-workspace') so the client returns to Home instead of the workspace picker.
        retire(userId, 'left', `You left ${db.meta.name}.`);
        return;
      }
      case 'removeMember': {
        const actor = db.users[userId];
        const target = typeof ev.userId === 'string' ? db.users[ev.userId] : undefined;
        const verdict = removeVerdict(actor, target, allowed(userId, 'removeMembers'));
        if (verdict === 'owner-only') send(ws, { t: 'error', message: 'Only an owner can remove admins or owners.' });
        if (verdict !== 'ok' || !target) return;
        if (!db.removed.includes(target.id)) db.removed.push(target.id);
        audit(userId, 'member.remove', target.name);
        retire(target.id, 'removed', `You were removed from ${db.meta.name}.`);
        return;
      }
      case 'restoreMember': {
        if (!allowed(userId, 'inviteMembers') || typeof ev.userId !== 'string' || !db.removed.includes(ev.userId)) return;
        db.removed = db.removed.filter((u) => u !== ev.userId);
        audit(userId, 'member.restore', db.users[ev.userId]?.name ?? ev.userId);
        persist();
        return;
      }
      case 'deleteMyAccount': {
        if (db.legalHolds.includes(userId)) {
          send(ws, { t: 'error', message: 'Your account is under a legal hold and can’t be deleted right now. Ask an admin.' });
          return;
        }
        if (soleOwner(userId)) {
          send(ws, { t: 'error', message: 'Make someone else an owner before you delete your account.' });
          return;
        }
        audit(userId, 'account.delete', db.users[userId].name);
        // Erase first: evicting sends the person their workspace list, which must no longer include this one.
        forget(userId);
        evict(userId, 'no-workspace', `Your account in ${db.meta.name} was deleted.`);
        // Messages, channels and the user list changed under everyone, so refresh them.
        for (const uid of onlineIds()) resendInit(uid);
        broadcastAdmin();
        persist();
        return;
      }
      case 'messageSearch': {
        // Every message this person can see, not just the newest page each channel sends: text and file names.
        if (typeof ev.q !== 'string') return;
        const q = ev.q.trim().slice(0, SEARCH_LIMITS.maxQuery);
        if (q.length < SEARCH_LIMITS.minQuery) return;
        const tz = typeof ev.tz === 'number' && Math.abs(ev.tz) <= 840 ? ev.tz : 0;
        const matches = searchFilter(parseSearch(q, Date.now(), tz), db.users, db.channels, userId);
        const hits: Message[] = [];
        const seen = new Map<string, boolean>();
        for (let i = db.messages.length - 1; i >= 0 && hits.length < SEARCH_LIMITS.messages; i -= 1) {
          const m = db.messages[i];
          if (!seen.has(m.channelId)) {
            const ch = Object.hasOwn(db.channels, m.channelId) ? db.channels[m.channelId] : undefined;
            seen.set(m.channelId, !!ch && canSee(ch, userId));
          }
          if (seen.get(m.channelId) && matches(m)) hits.push(m);
        }
        send(ws, { t: 'messageResults', q: ev.q, hits });
        return;
      }
      case 'history': {
        const ch = db.channels[ev.channelId];
        if (!ch || !canSee(ch, userId) || !isCursor(ev.before)) return;
        const page = olderMessages(db.messages, ch.id, ev.before);
        send(ws, { t: 'history', channelId: ch.id, ...page, votes: chat.votesFor(page.messages, userId) });
        return;
      }
      case 'markRead': {
        const ch = db.channels[ev.channelId];
        if (!ch || !canSee(ch, userId)) return;
        setPrefs(userId, withRead(cleanPrefs(db.prefs[userId]), ch.id, Date.now()));
        return;
      }
      case 'setLevel': {
        const ch = db.channels[ev.channelId];
        if (!ch || !canSee(ch, userId)) return;
        const next = withLevel(cleanPrefs(db.prefs[userId]), ch.id, ev.level);
        if (next) setPrefs(userId, next);
        return;
      }
      case 'setDnd': {
        const next = withDnd(cleanPrefs(db.prefs[userId]), ev.until, Date.now());
        if (next) setPrefs(userId, next);
        return;
      }
      case 'setQuiet': {
        const next = withQuiet(cleanPrefs(db.prefs[userId]), ev.quiet);
        if (next) setPrefs(userId, next);
        return;
      }
      case 'setEmail': {
        const next = withEmail(cleanPrefs(db.prefs[userId]), ev.on);
        if (next) setPrefs(userId, next);
        return;
      }
      case 'importPrefs': {
        const isChannel = (cid: string) => !!db.channels[cid] && canSee(db.channels[cid], userId);
        setPrefs(userId, mergeImport(cleanPrefs(db.prefs[userId]), ev, isChannel, Date.now()));
        return;
      }
      case 'fileSummary': {
        const m = db.messages.find((x) => x.id === ev.id);
        const file = m?.files?.[ev.index];
        if (!m || !file || !db.channels[m.channelId] || !canSee(db.channels[m.channelId], userId)) return;
        const isText = /^text\/|json|xml|csv|markdown|javascript/.test(file.type) || /\.(md|txt|csv|json|log|ts|js|py)$/i.test(file.name);
        if (!isText) {
          send(ws, { t: 'error', message: `Can't summarize ${file.name}: only text files are supported.` });
          return;
        }
        const text = (await files.read(file)).subarray(0, 1_000_000).toString('utf8');
        postMessage(m.channelId, BOT_ID, `**Summary of ${file.name}**\n${summarizeText(text)}`, { threadId: m.threadId ?? m.id });
        return;
      }
      case 'refresh': {
        send(ws, { t: 'init', snapshot: snapshotFor(userId) });
        return;
      }
      case 'slackImport': {
        const answer = (a: { added?: number; error?: string }) => send(ws, { t: 'slackImported', op: ev.op, ...a });
        if (!allowed(userId, 'manageWorkspace')) return answer({ error: 'Only people who manage this workspace can import.' });
        if (ev.op === 'start') {
          const r = slack.start(userId, ev.people, ev.channels, Date.now());
          return answer(typeof r === 'string' ? { error: r } : { added: r.channels });
        }
        if (ev.op === 'messages') {
          const r = slack.add(userId, ev.channel, ev.messages, Date.now());
          persist();
          return answer(typeof r === 'string' ? { error: r } : { added: r });
        }
        if (ev.op === 'finish') endImport(userId);
        return answer({});
      }
      case 'analytics': {
        if (!allowed(userId, 'viewAnalytics')) return;
        audit(userId, 'analytics.view', 'Workspace analytics');
        send(ws, { t: 'analytics', data: computeAnalytics(db.messages, db.channels, db.users, Date.now()) });
        return;
      }
      case 'export': {
        if (!allowed(userId, 'manageWorkspace')) return;
        audit(userId, 'data.export', 'Full workspace export');
        // Chat, plus pages, databases, whiteboards, pipelines and decisions (server/exportData.ts).
        void pages.exportFor(userId).then(({ index, bodies }) => send(ws, { t: 'export', data: buildExport(db, index, bodies, new Date()) }));
        return;
      }
    }
  }

  // Deleted messages wait here for a moment in case it was a mistake, with what went with them. Only in memory: a
  // restart makes the deletion final.
  const bin = new Map<string, { by: string; messages: Message[]; votes: Record<string, Votes>; forwards: Record<string, NonNullable<Message['forwarded']>>; timer: NodeJS.Timeout }>();
  function keepForUndo(by: string, messageId: string, gone: Message[]): void {
    const ids = new Set(gone.map((m) => m.id));
    const forwards: Record<string, NonNullable<Message['forwarded']>> = {};
    for (const m of db.messages) if (m.forwarded && (ids.has(m.forwarded.id) || (m.forwarded.note && ids.has(m.forwarded.note.id)))) forwards[m.id] = structuredClone(m.forwarded);
    const timer = setTimeout(() => bin.delete(messageId), UNDO_MS);
    timer.unref();
    bin.set(messageId, { by, messages: [gone.find((m) => m.id === messageId)!, ...gone.filter((m) => m.id !== messageId)], votes: Object.fromEntries(gone.flatMap((m) => (db.votes[m.id] ? [[m.id, db.votes[m.id]]] : []))), forwards, timer });
  }

  const slack = createSlackImport({ db, color: (n) => COLORS[n % COLORS.length], maxChannels: MAX_CHANNELS, canSee });
  // Also when the tab that was importing goes away half-way: what came in is put in order and shown.
  function endImport(userId: string): void {
    const done = slack.finish(userId, Date.now());
    if (!done) return;
    audit(userId, 'data.import', `Slack export into ${done.channels.length} ${done.channels.length === 1 ? 'channel' : 'channels'}`);
    for (const uid of onlineIds()) resendInit(uid);
    persist();
  }

  // Statuses with an end clear themselves.
  timers.push(setInterval(() => {
    const now = Date.now();
    for (const u of Object.values(db.users)) {
      if (!u.status.until || u.status.until > now) continue;
      u.status = { emoji: '', text: '' };
      broadcastUser(u);
      persist();
    }
  }, 15_000));

  function applyRetention(): void {
    const { kept, removed } = pruneRetention(db.messages, db.settings.retentionDays, db.legalHolds, Date.now());
    if (removed === 0) return;
    const keptIds = new Set(kept.map((m) => m.id));
    const gone = db.messages.filter((m) => !keptIds.has(m.id));
    db.messages = kept;
    chat.removed(gone);
    for (const m of gone) {
      const ch = db.channels[m.channelId];
      if (ch) broadcastChannel(ch, { t: 'messageDeleted', id: m.id });
    }
    audit('system', 'retention.prune', `Deleted ${removed} messages older than ${db.settings.retentionDays} days`);
    persist();
  }

  const huddleSessions = new Map<string, { startedAt: number; everyone: Set<string> }>();

  // Tells every tab in a huddle who its peers are, so each can connect to the others.
  function syncCall(channelId: string): void {
    const call = calls.get(channelId);
    if (!call) return;
    for (const [ws, self] of call) {
      const peers = [...call].filter(([other]) => other !== ws).map(([other, id]) => ({ id, userId: clients.get(other)! }));
      send(ws, { t: 'huddleCall', channelId, self, peers, ice: [...ice.fixed, ...(relays.get(ws)?.at(-1)?.servers ?? [])] });
    }
  }

  // The relay passwords of the tabs in a huddle, the newest last. They end when the tab leaves.
  const relays = new Map<WebSocket, Grant[]>();
  async function giveRelay(ws: WebSocket, channelId: string): Promise<void> {
    const self = calls.get(channelId)?.get(ws);
    const userId = clients.get(ws);
    if (!ice.personal || !self || userId === undefined || !relayLimit(userId)) return;
    const grant = await ice.issue();
    if (!grant) return;
    // It may have left, or left and come back, while the relay service was thinking.
    if (calls.get(channelId)?.get(ws) !== self) return grant.end();
    relays.set(ws, [...(relays.get(ws) ?? []), grant]);
  }
  function endRelay(ws: WebSocket): void {
    for (const grant of relays.get(ws) ?? []) grant.end();
    relays.delete(ws);
  }
  // Long calls, and calls that started while the relay service was away.
  timers.push(setInterval(() => {
    for (const [channelId, call] of calls) {
      for (const ws of call.keys()) {
        const newest = relays.get(ws)?.at(-1);
        if (!newest || Date.now() - newest.at > RENEW_MS) void giveRelay(ws, channelId).then(() => { if (relays.get(ws)?.at(-1) !== newest) syncCall(channelId); });
      }
    }
  }, 60_000));

  // Takes one tab out of whatever huddle it is in. Returns that huddle's channel id.
  function dropFromCall(ws: WebSocket): string | undefined {
    for (const [channelId, call] of calls) {
      if (!call.delete(ws)) continue;
      endRelay(ws);
      if (ws.readyState === WebSocket.OPEN) send(ws, { t: 'huddleCall', channelId: null, self: '', peers: [] });
      if (call.size === 0) {
        calls.delete(channelId);
        endHuddle(channelId);
      }
      return channelId;
    }
    return undefined;
  }

  // A tab is in one huddle at a time, and a user is in a huddle from one tab: joining from
  // another tab moves them there, so nobody ends up connected to (and hearing) themselves.
  function joinHuddle(ws: WebSocket, channelId: string): void {
    const userId = clients.get(ws)!;
    const current = calls.get(channelId);
    if (current?.has(ws)) {
      syncCall(channelId);
      return;
    }
    const ownTabs = [...(current?.keys() ?? [])].filter((other) => clients.get(other) === userId);
    if (current && current.size - ownTabs.length >= MAX_HUDDLE) {
      send(ws, { t: 'error', message: `This huddle is full. Up to ${MAX_HUDDLE} people can join one.` });
      return;
    }
    // Moving tabs keeps the huddle going, so this skips dropFromCall's end-of-huddle handling.
    for (const other of ownTabs) {
      current!.delete(other);
      endRelay(other);
      send(other, { t: 'huddleCall', channelId: null, self: '', peers: [] });
    }
    const left = dropFromCall(ws);
    const call = calls.get(channelId) ?? new Map<WebSocket, string>();
    call.set(ws, randomUUID());
    calls.set(channelId, call);
    const session = huddleSessions.get(channelId) ?? { startedAt: Date.now(), everyone: new Set<string>() };
    session.everyone.add(userId);
    huddleSessions.set(channelId, session);
    if (left) syncCall(left);
    broadcastHuddles();
    if (!ice.personal) return syncCall(channelId);
    // With its password from the start a tab connects in one go. A slow relay service may not hold up the call,
    // though: the password then follows.
    let told = false;
    const tellAll = () => { told = true; syncCall(channelId); };
    const late = setTimeout(tellAll, 1500);
    void giveRelay(ws, channelId).finally(() => {
      clearTimeout(late);
      if (!told || relays.has(ws)) tellAll();
    });
  }

  // Leaving from any tab takes all of that user's tabs out of the huddle.
  function leaveHuddle(userId: string, channelId: string): void {
    const call = calls.get(channelId);
    if (!call) return;
    for (const ws of [...call.keys()]) if (clients.get(ws) === userId) dropFromCall(ws);
    syncCall(channelId);
    broadcastHuddles();
  }

  function endHuddle(channelId: string): void {
    const session = huddleSessions.get(channelId);
    huddleSessions.delete(channelId);
    if (!session || !db.channels[channelId]) return;
    const now = Date.now();
    if (!huddleWorthNoting(channelId, session.startedAt, now, db.messages, BOT_ID)) return;
    postMessage(channelId, BOT_ID, huddleNote(channelId, session.startedAt, now, [...session.everyone], db.messages, db.users), { system: true });
  }

  function openDM(a: string, b: string): Channel {
    const id = dmId(a, b);
    let ch = db.channels[id];
    if (!ch) {
      ch = { id, name: id, topic: '', kind: 'dm', members: [...new Set([a, b])], createdAt: Date.now() };
      db.channels[id] = ch;
      persist();
    }
    broadcastChannel(ch, { t: 'channel', channel: ch });
    return ch;
  }

  function sendScheduled(userId: string): void {
    const list = db.scheduled.filter((s) => s.userId === userId);
    for (const [ws, uid] of clients) if (uid === userId) send(ws, { t: 'scheduled', list });
  }

  timers.push(setInterval(() => {
    const due = db.scheduled.filter((s) => s.at <= Date.now());
    if (due.length === 0) return;
    db.scheduled = db.scheduled.filter((s) => s.at > Date.now());
    for (const s of due) {
      const asBot = s.channelId === dmId(s.userId, BOT_ID);
      const ch = db.channels[s.channelId];
      // Rights can change between scheduling and sending (removed from a channel, made read-only). The text goes back
      // to its writer, who would otherwise think it was sent.
      if (!asBot && (!ch || !db.users[s.userId] || !mayPost(ch, s.userId))) {
        if (db.users[s.userId] && !db.users[s.userId].inactive) {
          const where = ch && ch.kind !== 'dm' && canSee(ch, s.userId) ? `#${ch.name}` : 'a conversation you can’t post in any more';
          postMessage(openDM(s.userId, BOT_ID).id, BOT_ID, `I couldn’t post your scheduled message in ${where}. Here is what it said:\n${s.text}`);
        }
        sendScheduled(s.userId);
        continue;
      }
      const posted = postMessage(s.channelId, asBot ? BOT_ID : s.userId, s.text);
      if (posted && !asBot) void addPreview(posted);
      sendScheduled(s.userId);
    }
    persist();
  }, 1000));

  // Scheduled workflows: post the reply once per day when the clock reaches the trigger time.
  const scheduleFired = new Map<string, string>();
  timers.push(setInterval(() => {
    const now = new Date();
    for (const wf of db.workflows) {
      if (!wf.enabled || wf.trigger.type !== 'schedule') continue;
      const key = scheduleDue(wf.trigger, now);
      if (!key || scheduleFired.get(wf.id) === key || !workflowMayPost(wf, db.channels[wf.trigger.channelId])) continue;
      scheduleFired.set(wf.id, key);
      postMessage(wf.trigger.channelId, BOT_ID, fillWorkflow(wf.reply, { channel: db.channels[wf.trigger.channelId]?.name }));
    }
  }, 20_000));

  timers.push(setInterval(applyRetention, 60 * 60_000));
  timers.push(setInterval(sendDueEmails, 30_000));
  // A sleeping host may not stay up for a whole interval, so the first check is soon after start.
  const remindPipelines = () => {
    const today = new Date().toISOString().slice(0, 10);
    // Both run every time: `||` would skip escalating whenever a reminder went out.
    const reminded = pipelines.remindDue(today);
    const escalated = pipelines.escalate(today);
    const decided = decisions.remindDue(today);
    if (reminded || escalated || decided) persist();
  };
  timers.push(setTimeout(remindPipelines, 30_000), setInterval(remindPipelines, 10 * 60_000));

  function leave(ws: WebSocket): void {
    if (!clients.has(ws)) return;
    // Drop the tab from its huddle while its user id is still known, then forget the socket.
    const left = dropFromCall(ws);
    const gone = clients.get(ws)!;
    pages.drop(ws);
    clients.delete(ws);
    if (!onlineIds().includes(gone)) endImport(gone);
    if (left) {
      syncCall(left);
      broadcastHuddles();
    }
    broadcast({ t: 'presence', online: onlineIds() });
  }

  function summary(): WorkspaceSummary {
    return { id, name: db.meta.name, color: db.meta.color, members: Object.values(db.users).filter((u) => !u.bot && !u.inactive).length, inviteOnly: !!db.settings.inviteOnly };
  }

  function stop(): void {
    stopped = true;
    pages.stop();
    for (const t of timers) clearInterval(t);
  }

  const isPublished = (token: string): boolean => pages.isPublished(token);
  // A published page as HTML for anyone with the link, or null.
  async function renderPublic(token: string): Promise<string | null> {
    const found = await pages.published(token);
    if (!found) return null;
    const idx = outside.pageIndex.pages;
    return renderPublished(found.page, { blocks: found.blocks, db: found.db }, {
      siteName: db.meta.name,
      file: links.file,
      picture: links.image,
      linkFor: (pid) => { const p = Object.hasOwn(idx, pid) ? idx[pid] : undefined; return p?.publish && !isTrashed(idx, p) ? `/p/${p.publish.token}` : null; },
      titleFor: (pid) => { const p = Object.hasOwn(idx, pid) ? idx[pid] : undefined; return p && p.trashedAt === undefined && (p.parentId === found.page.id || p.publish) ? p.title : null; },
    });
  }

  // A person's handle changed in the people document: their record here follows.
  function setHandle(userId: string, handle: string): void {
    const user = Object.hasOwn(db.users, userId) ? db.users[userId] : undefined;
    if (!user || user.handle === handle) return;
    user.handle = handle;
    broadcastUser(user);
    persist();
  }

  // Relay HQ stops letting anyone in without an invite, once (spec section 1). Members stay.
  function closeDoors(): boolean {
    if (db.meta.closedAt) return false;
    db.settings.inviteOnly = true;
    db.meta.closedAt = Date.now();
    audit('system', 'settings.update', 'Relay HQ is now invite-only, like every company workspace');
    persist();
    return true;
  }

  // Pairs of people who have written to each other in a DM, for turning into connections once.
  function dmPairs(): [string, string][] {
    const talked = new Set(db.messages.map((m) => m.channelId));
    return Object.values(db.channels)
      .filter((ch) => ch.kind === 'dm' && ch.members.length === 2 && talked.has(ch.id))
      .map((ch) => [ch.members[0], ch.members[1]] as [string, string])
      .filter(([a, b]) => ![a, b].some((u) => u === BOT_ID || u === DELETED_ID || !db.users[u] || db.users[u].bot));
  }

  // This workspace's part of someone's Home checklist (server/onboarding.ts).
  const onboardingFacts = (userId: string) => factsFor(userId, db, pages.teamspacesFor(userId).filter((s) => s.kind !== 'default'));

  // A public form page, or what happened to an answer posted to it (server/publicForm.ts).
  async function formPage(token: string, posted?: URLSearchParams): Promise<string | null> {
    const found = await pages.publicForm(token);
    if (!found) return null;
    const siteName = db.meta.name;
    if (!posted) return renderForm(found.page, found.db, { siteName });
    const parsed = parseAnswers(found.db, posted);
    if (parsed.trap) return renderThanks(found.page, found.db, siteName);
    if (parsed.error || !parsed.values) return renderForm(found.page, found.db, { siteName, error: parsed.error, body: posted });
    const failed = await pages.submitPublicForm(token, parsed.values);
    if (failed) return renderForm(found.page, found.db, { siteName, error: failed, body: posted });
    return renderThanks(found.page, found.db, siteName);
  }

  // The .ics text behind someone's calendar subscription link (server/ics.ts).
  async function calendarIcs(token: string): Promise<string | null> {
    const items = await pages.calendarByLink(token);
    return items ? toICS(items, { name: `${db.meta.name} · Relay`, now: Date.now() }) : null;
  }

  return { id, db, join, handle, leave, summary, flush, stop, isPublished, renderPublic, formPage, calendarIcs, setHandle, closeDoors, onboardingFacts, dmPairs, isMember: (userId: string) => !!db.users[userId] && !db.users[userId].inactive, hasInvite: (code?: string) => validateInvite(code, db.invites) };
}

const mime: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.txt': 'text/plain; charset=utf-8',
};

// Published pages are public. A limit per visitor is only a first line, because behind a proxy one can be
// faked; what really bounds the work is that a page is rendered at most once every few seconds.
const publicLimit = createLimiter(300, 60_000);
const PUBLIC_CACHE_MS = 5000;
const rendered = new Map<string, { at: number; html: Promise<string | null> }>();
async function renderOnce(rt: Runtime, token: string): Promise<string | null> {
  // Never answered from the cache: taking a page off the web works at once.
  if (!rt.isPublished(token)) {
    rendered.delete(token);
    return null;
  }
  const now = Date.now();
  const hit = rendered.get(token);
  if (hit && now - hit.at < PUBLIC_CACHE_MS) return hit.html;
  if (rendered.size > 200) for (const [k, v] of rendered) if (now - v.at >= PUBLIC_CACHE_MS) rendered.delete(k);
  if (rendered.size > 500) rendered.clear();
  const html = rt.renderPublic(token).catch(() => null);
  rendered.set(token, { at: now, html });
  return html;
}
async function servePublished(req: http.IncomingMessage, res: http.ServerResponse, rawToken: string): Promise<void> {
  if (!publicLimit(callerOf(req))) {
    res.writeHead(429, { 'content-type': 'text/plain', 'retry-after': '60' });
    res.end('Too many requests.');
    return;
  }
  let token = '';
  try {
    token = decodeURIComponent(rawToken);
  } catch { /* not a token */ }
  const rt = runtimes.get(token.split('.')[0] ?? '');
  const html = /^[A-Za-z0-9_.-]{1,120}$/.test(token) && rt ? await renderOnce(rt, token) : null;
  res.writeHead(html ? 200 : 404, publishHeaders(pictureSources));
  res.end(req.method === 'HEAD' ? undefined : html ?? NOT_FOUND_HTML);
}

// /form/<token>: a database form anyone with the link may answer (server/publicForm.ts). GET shows it; POST
// sends an answer. Answers are limited per caller and per form, so a link that leaks can't flood a database.
const formAnswerLimit = createLimiter(10, 10 * 60_000);
const formDailyLimit = createLimiter(300, 24 * 3_600_000);
async function serveForm(req: http.IncomingMessage, res: http.ServerResponse, rawToken: string): Promise<void> {
  let token = '';
  try {
    token = decodeURIComponent(rawToken);
  } catch { /* not a token */ }
  const rt = /^[A-Za-z0-9_.-]{1,120}$/.test(token) ? runtimes.get(token.split('.')[0] ?? '') : undefined;
  const siteName = rt?.db.meta.name ?? 'Relay';
  const send = (status: number, html: string, extra: Record<string, string> = {}) => {
    res.writeHead(status, { ...formHeaders, ...extra });
    res.end(req.method === 'HEAD' ? undefined : html);
  };
  if (req.method === 'POST') {
    const caller = callerOf(req);
    if (!formAnswerLimit(caller) || !formDailyLimit(token)) return send(429, formBusyHtml(siteName), { 'retry-after': '600' });
    const type = String(req.headers['content-type'] ?? '');
    if (!type.startsWith('application/x-www-form-urlencoded')) return send(415, formClosedHtml(siteName));
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      size += (chunk as Buffer).length;
      if (size > MAX_FORM_BODY) return send(413, formClosedHtml(siteName));
      chunks.push(chunk as Buffer);
    }
    const html = rt ? await rt.formPage(token, new URLSearchParams(Buffer.concat(chunks).toString('utf8'))) : null;
    return send(html ? 200 : 404, html ?? formClosedHtml(siteName));
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, formClosedHtml(siteName), { allow: 'GET, HEAD, POST' });
  if (!publicLimit(callerOf(req))) return send(429, formClosedHtml(siteName), { 'retry-after': '60' });
  const html = rt ? await rt.formPage(token) : null;
  send(html ? 200 : 404, html ?? formClosedHtml(siteName));
}

// /cal/<token>.ics: someone's calendar, for Google Calendar, Outlook or Apple Calendar to subscribe to. The token
// is the only key, so it is long and can be reset from the calendar; nothing is cached.
async function serveCalendar(req: http.IncomingMessage, res: http.ServerResponse, raw: string): Promise<void> {
  const token = raw.replace(/\.ics$/, '');
  const ok = /^[A-Za-z0-9_.-]{1,120}$/.test(token) && publicLimit(callerOf(req));
  const rt = ok ? runtimes.get(token.split('.')[0] ?? '') : undefined;
  const ics = rt && (req.method === 'GET' || req.method === 'HEAD') ? await rt.calendarIcs(token) : null;
  if (!ics) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
    res.end('This calendar link has ended. Copy a new one from Relay.');
    return;
  }
  res.writeHead(200, { 'content-type': 'text/calendar; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' });
  res.end(req.method === 'HEAD' ? undefined : ics);
}

// Pictures, sound and video come from this server and, after a redirect from it, from storage.
const pictureSources = [...(links.address ? [new URL(links.address).origin] : []), ...supabaseSources(process.env.SUPABASE_URL).slice(0, 1)];

// GET /f/<path>?e=…&s=…: a stored file, for whoever has a link that still works.
const fileLimit = createLimiter(1200, 60_000);
async function serveFile(req: http.IncomingMessage, res: http.ServerResponse, pathname: string, q: URLSearchParams): Promise<void> {
  const stored = links.fileAt(pathname, q);
  const busy = !fileLimit(callerOf(req));
  const target = stored && !busy ? await files.open(stored).catch(() => null) : null;
  if (!target) {
    res.writeHead(busy ? 429 : 404, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
    res.end(busy ? 'Too many requests.' : 'This link has ended. Open the file from Relay again.');
    return;
  }
  res.writeHead(302, { location: target, 'cache-control': 'private, max-age=1800', 'referrer-policy': 'no-referrer', 'cross-origin-resource-policy': 'cross-origin' });
  res.end();
}

// GET /img?u=…: a picture from elsewhere, for people who are signed in or reading a published page.
const pictureLimit = createLimiter(600, 60_000);
async function serveImage(req: http.IncomingMessage, res: http.ServerResponse, q: URLSearchParams): Promise<void> {
  const asked = links.imageAt(q);
  if (!asked || !pictureLimit(asked.who ?? callerOf(req))) {
    res.writeHead(asked ? 429 : 403, { 'content-type': 'text/plain', 'cache-control': 'no-store' });
    res.end(asked ? 'Too many requests.' : 'Not allowed.');
    return;
  }
  await servePicture(asked.url, req, res, openOutside);
}

// Worked out once from the built page: it names the inline script by its hash.
let cachedAppHeaders: Record<string, string> | undefined;
const appHeaders = () => (cachedAppHeaders ??= {
  'content-security-policy': appPolicy(fs.readFileSync(path.join(distDir, 'index.html'), 'utf8'), supabaseSources(process.env.SUPABASE_URL), pictureSources),
  'permissions-policy': 'camera=(self), microphone=(self), display-capture=(self), geolocation=()',
  'cross-origin-opener-policy': 'same-origin-allow-popups',
});

const server = http.createServer((req, res) => {
  const pathname = pathOf(req.url);
  if (pathname === null) {
    res.writeHead(400, { 'content-type': 'text/plain' });
    res.end('Bad request.');
    return;
  }
  const url = { pathname };
  if (url.pathname === '/healthz') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, workspaces: runtimes.size }));
    return;
  }
  // The public half of the push key, for browsers to subscribe with; 404 while push is off.
  if (url.pathname === '/api/push-key' && req.method === 'GET') {
    res.writeHead(pusher.on ? 200 : 404, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(pusher.on ? { key: pusher.publicKey } : { key: null }));
    return;
  }
  // Which ways to sign in the page should offer: providers are on only when their keys are set.
  if (url.pathname === '/api/sign-in-options' && req.method === 'GET') {
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ providers: relayAuth.providers, email: relayAuth.emailOn, emailWorking: relayAuth.emailWorking() }));
    return;
  }
  if (url.pathname.startsWith('/api/auth/') || url.pathname === '/api/auth') {
    // Better Auth reads the body itself, so nothing else may touch the request first. Its rate limits count
    // per caller through this header, which is always overwritten here, never taken from the request.
    req.headers[CLIENT_IP_HEADER] = callerOf(req);
    void relayAuth.handler(req, res).catch((err: Error) => {
      console.error('auth request failed:', err.message);
      if (!res.headersSent) res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ message: 'Sign-in failed on the server. Try again.' }));
    });
    return;
  }
  if (url.pathname.startsWith('/p/')) {
    void servePublished(req, res, url.pathname.slice(3));
    return;
  }
  if (url.pathname.startsWith('/cal/')) {
    void serveCalendar(req, res, url.pathname.slice(5)).catch(() => res.destroy());
    return;
  }
  if (url.pathname.startsWith('/form/')) {
    void serveForm(req, res, url.pathname.slice(6)).catch(() => res.destroy());
    return;
  }
  if (url.pathname.startsWith('/f/') || url.pathname === '/img') {
    const { searchParams } = new URL(req.url ?? '/', 'http://localhost');
    void (url.pathname === '/img' ? serveImage(req, res, searchParams) : serveFile(req, res, url.pathname, searchParams)).catch(() => res.destroy());
    return;
  }
  if (!fs.existsSync(path.join(distDir, 'index.html'))) {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('Relay API running. Start the UI with `npm run dev:web` or build with `npm run build`.');
    return;
  }
  const policy = appHeaders();
  const built = builtFile(distDir, url.pathname);
  if (!built) {
    res.writeHead(404, { 'content-type': 'text/plain', 'cache-control': 'no-store' });
    res.end('Not found.');
    return;
  }
  const { file, cache } = built;
  res.writeHead(200, {
    'content-type': mime[path.extname(file)] ?? 'application/octet-stream',
    'cache-control': cache,
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'strict-origin-when-cross-origin',
    ...policy,
  });
  fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
});

// ---- Workspaces: a directory of ids, one runtime per workspace, and sockets routed between them.
type Runtime = ReturnType<typeof createRuntime>;
const HQ = 'hq';
const MAX_OWNED_WORKSPACES = 20;
const runtimes = new Map<string, Runtime>();

interface Directory { workspaces: { id: string; createdAt: number; createdBy?: string }[] }
// The original workspace keeps its old storage (db.json / the 'singleton' row) so no data moves.
const fileFor = (id: string) => (id === HQ ? dataFile : path.join(dataDir, `ws-${id}.json`));
const rowFor = (id: string) => (id === HQ ? undefined : `ws-${id}`);
const dirStore = createStore<Directory>(() => ({ workspaces: [{ id: HQ, createdAt: Date.now() }] }), path.join(dataDir, 'directory.json'), 'directory');
const directory = await dirStore.load();

// ---- People: profiles, handles and connections, across every workspace (server/connections.ts). One document
// beside the directory (people.json / the 'people' row), saved 250 ms after a change.
const peopleStore = createStore<PeopleDoc>(emptyPeople, path.join(dataDir, 'people.json'), 'people');
const people = cleanPeople(await peopleStore.load());
let peopleTimer: NodeJS.Timeout | undefined;
let peopleDirty = false;
function savePeopleSoon(): void {
  peopleDirty = true;
  clearTimeout(peopleTimer);
  peopleTimer = setTimeout(() => void flushPeople(), 250);
}
async function flushPeople(): Promise<void> {
  clearTimeout(peopleTimer);
  if (!peopleDirty) return;
  peopleDirty = false;
  await peopleStore.save(people).catch((err) => {
    peopleDirty = true;
    console.error('people save failed:', err instanceof Error ? err.message : err);
  });
}
const handleTaken = (h: string, except?: string) => Object.values(people.profiles).some((p) => p.handle === h && p.id !== except);
// Written on every sign-in, so search shows people as they are now. A first sign-in gets a free handle.
function touchProfile(id: string, name: string, email: string | null | undefined, avatarUrl: string | undefined): void {
  const was = Object.hasOwn(people.profiles, id) ? people.profiles[id] : undefined;
  people.profiles[id] = {
    ...was,
    id,
    name: name || was?.name || 'Member',
    handle: was?.handle ?? suggestHandle(name, email, (h) => handleTaken(h)),
    emailKey: email ? email.trim().toLowerCase() : was?.emailKey,
    avatarUrl: avatarUrl ?? was?.avatarUrl,
    seen: Date.now(),
  };
  savePeopleSoon();
}

async function loadRuntime(id: string, fresh?: () => DB): Promise<Runtime> {
  const st = createStore<DB>(fresh ?? (() => seed()), fileFor(id), rowFor(id));
  const db = normalize((await st.load()) as Partial<DB> & Pick<DB, 'users' | 'channels' | 'messages'>);
  // A brand-new workspace is written straight away so a restart can't reseed it as a default one.
  if (fresh) await st.save(db);
  const pageStore = createPageStore(id, dataDir);
  const pageIndex = await pageStore.loadIndex();
  // Optional mirror of messages into relay_messages (off unless RELAY_MESSAGES_DUAL_WRITE=1). The first
  // sync copies every existing message, so it doubles as the backfill; the document stays the source of truth.
  const mirror = createMessageSync(id, authAdmin, process.env.RELAY_MESSAGES_DUAL_WRITE === '1');
  void mirror?.sync(db.messages);
  const rt = createRuntime(id, db, async (d) => { await st.save(d); void mirror?.sync(d.messages); }, (ws) => {
    // The runtime cut this socket off: forget its workspace and show the person their remaining ones.
    const conn = conns.get(ws);
    if (!conn) return;
    conn.rt = undefined;
    if (conn.identity) send(ws, { t: 'workspaces', ...workspacesFor(conn.identity.userId) });
  }, {
    mail,
    appUrl,
    // Connected to any workspace counts: someone with another one open will see it there.
    isOnline: (userId) => [...conns.values()].some((c) => c.identity?.userId === userId && !!c.rt),
    pageStore,
    pageIndex,
  });
  runtimes.set(id, rt);
  return rt;
}
for (const w of directory.workspaces) await loadRuntime(w.id);
{
  const legacy = legacyIds([...runtimes.values()].map((rt) => rt.db), new Set([BOT_ID, DELETED_ID]));
  legacyByEmail = legacy.byEmail;
  if (legacy.conflicts) console.warn(`Auth: ${legacy.conflicts} email(s) belonged to more than one old account; the most active one keeps it.`);
  if (legacy.withoutEmail) console.log(`Auth: ${legacy.withoutEmail} old member(s) have no email and can't sign in again; their messages stay.`);
}
// Relay HQ closes once, like every company workspace. Test servers may keep it open (never in production).
const openHq = process.env.RELAY_OPEN_HQ === '1' && process.env.NODE_ENV !== 'production';
if (process.env.RELAY_OPEN_HQ === '1' && !openHq) console.warn('RELAY_OPEN_HQ is ignored in production.');
if (!openHq && runtimes.get(HQ)?.closeDoors()) console.log('Relay HQ is now invite-only. Its members stay; an admin can open it again in settings.');
{
  // Everyone already in a workspace gets a profile (and a handle) so they can be found, and people who have
  // been writing to each other in DMs start out connected (spec section 3, migration).
  let added = 0;
  for (const rt of runtimes.values()) {
    for (const u of Object.values(rt.db.users)) {
      if (u.bot || u.inactive || u.id === DELETED_ID || Object.hasOwn(people.profiles, u.id)) continue;
      people.profiles[u.id] = { id: u.id, name: u.name, handle: suggestHandle(u.name, u.email, (h) => handleTaken(h)), emailKey: u.email?.toLowerCase(), avatarUrl: u.avatarUrl, seen: 0 };
      added += 1;
    }
  }
  if (!people.migratedDMs) {
    const pairs = [...runtimes.values()].flatMap((rt) => rt.dmPairs());
    const connected = connectExistingDMs(people, pairs, () => randomUUID(), Date.now());
    console.log(`Connections: ${connected} pair(s) who already shared DMs are now connected.`);
    added += 1;
  }
  if (added) savePeopleSoon();
}

interface Conn {
  identity?: Identity;
  // The session token this socket signed in with, checked again every minute so signing out elsewhere ends it.
  token?: string;
  // When the sign-in behind this socket runs out. The tab sends a renewed one before that.
  until?: number;
  rt?: Runtime;
  // Person and tab, for counting the changes this tab sends (see src/outbox.ts).
  tab?: string;
  // The key it has for pictures from elsewhere.
  imageKey?: string;
  // Counts sign-ins on this socket, so a slow one that finishes late can't undo a newer one.
  attempt?: number;
  // Called once the socket has signed in: lifts the limits a stranger gets.
  onSignIn?: () => void;
}
const tally = createTally();
// Open tabs and devices per person.
const MAX_CONNS_PER_USER = 30;
const conns = new Map<WebSocket, Conn>();

// ---- Home: each person's own notes, to-do lists and links, outside every workspace. One small document
// per person (row `home-<userId>`), loaded on first use and saved 250 ms after a change.
const HOME = 'home';
interface HomeDoc { items: HomeItem[] }
const homes = new Map<string, { doc: HomeDoc; save: () => Promise<void>; timer?: NodeJS.Timeout }>();
async function homeOf(userId: string) {
  let h = homes.get(userId);
  if (!h) {
    const st = createStore<HomeDoc>(() => ({ items: [] }), path.join(dataDir, 'homes', `${encodeURIComponent(userId)}.json`), `home-${userId}`);
    const doc: HomeDoc = { items: cleanHome(await st.load()) };
    h = { doc, save: () => st.save(doc) };
    // Another socket may have loaded it meanwhile; keep the first so two copies never diverge.
    homes.set(userId, homes.get(userId) ?? h);
    h = homes.get(userId)!;
  }
  return h;
}
function saveHomeSoon(userId: string): void {
  const h = homes.get(userId);
  if (!h) return;
  clearTimeout(h.timer);
  h.timer = setTimeout(() => void h.save().catch((err) => console.error('home save failed:', err instanceof Error ? err.message : err)), 250);
}
// Every open tab of this person, in any workspace or on Home, shows the same items.
function sendHome(userId: string, doc: HomeDoc): void {
  for (const [sock, c] of conns) if (c.identity?.userId === userId) send(sock, { t: 'home', items: doc.items, name: c.identity.name });
}

function workspacesFor(userId: string): { mine: WorkspaceSummary[]; discover: WorkspaceSummary[] } {
  const mine: WorkspaceSummary[] = [];
  const discover: WorkspaceSummary[] = [];
  for (const rt of runtimes.values()) {
    if (rt.isMember(userId)) mine.push(rt.summary());
    else if (!rt.db.settings.inviteOnly && !rt.db.removed.includes(userId)) discover.push(rt.summary());
  }
  return { mine, discover };
}

// Which workspace a fresh connection lands in: the one an invite code belongs to, the one asked for, or the
// person's first workspace. Nobody is sent into Relay HQ any more: without any of these they stay on Home and
// start or join a company workspace there (docs/specs/2026-12-teams-connections-roles.md, section 1).
function pickWorkspace(userId: string, wanted?: string, invite?: string): Runtime | undefined {
  if (invite) for (const rt of runtimes.values()) if (rt.hasInvite(invite)) return rt;
  if (wanted && runtimes.has(wanted)) return runtimes.get(wanted);
  for (const rt of runtimes.values()) if (rt.isMember(userId)) return rt;
  return undefined;
}

// Every open tab of a person, wherever it is (Home or any workspace).
function toPerson(userId: string, ev: ServerEvent): void {
  for (const [sock, c] of conns) if (c.identity?.userId === userId) send(sock, ev);
}
// The Connections page's data, plus the Home checklist until the person is onboarded.
function connectionsState(userId: string): ConnectionsState {
  const state = connectionsFor(people, userId);
  if (!state.me.onboarded) state.me.steps = onboardingSteps([...runtimes.values()].map((rt) => rt.onboardingFacts(userId)), state.connected.length + state.outgoing.length > 0);
  return state;
}
const pushConnections = (userId: string) => toPerson(userId, { t: 'connections', state: connectionsState(userId) });
// Requests can be withdrawn and sent again at once, so emails are capped: one per pair and kind a day, and a
// day's worth per sender. The toast for people who are online is not capped.
const connectionEmailPerPair = createLimiter(1, 24 * 3600_000);
const connectionEmailPerSender = createLimiter(20, 24 * 3600_000);
// A request or an acceptance: a toast in every open tab, or one email when they have none open.
function tellConnection(to: string, from: string, kind: 'request' | 'accepted'): void {
  const sender = people.profiles[from];
  if (!sender) return;
  const online = [...conns.values()].some((c) => c.identity?.userId === to);
  if (online) {
    toPerson(to, { t: 'connectionNews', kind, person: hitOf(people, to, sender) });
    return;
  }
  const address = [...runtimes.values()].map((rt) => rt.db.users[to]?.email).find((e) => !!e);
  if (!mail || !address) return;
  if (!connectionEmailPerPair(`${kind} ${from} ${to}`) || !connectionEmailPerSender(from)) return;
  const what = kind === 'request' ? `${sender.name} (@${sender.handle}) wants to connect with you on Relay.` : `${sender.name} (@${sender.handle}) accepted your request. You can message each other now.`;
  mail.send({ to: address, subject: kind === 'request' ? `${sender.name} wants to connect` : `${sender.name} accepted your request`, text: `${what}${appUrl ? `\n\nOpen Relay: ${appUrl}/` : ''}` }).catch((err) => console.error('email failed:', err instanceof Error ? err.message : err));
}

// Connection events. They don't belong to a workspace, so they work on Home too. Returns false for other events.
function handlePeople(ws: WebSocket, me: string, ev: ClientEvent): boolean {
  const fail = (message: string) => send(ws, { t: 'error', message });
  const now = Date.now();
  const changed = (...ids: string[]) => {
    savePeopleSoon();
    for (const id of new Set(ids)) pushConnections(id);
  };
  const other = (id: unknown) => (typeof id === 'string' && Object.hasOwn(people.profiles, id) ? id : '');
  switch (ev.t) {
    case 'peopleSearch': {
      const q = typeof ev.q === 'string' ? ev.q.slice(0, 100) : '';
      send(ws, { t: 'peopleResults', q, people: searchPeople(people, me, q, new Set([BOT_ID, DELETED_ID])) });
      return true;
    }
    case 'connect': {
      const to = other(ev.userId);
      const r = requestConnection(people, me, to, randomUUID(), now);
      if (!r.ok) return fail(r.message), true;
      changed(me, to);
      if (r.notify) tellConnection(r.notify, me, r.notify === to && r.connection?.status === 'pending' ? 'request' : 'accepted');
      return true;
    }
    case 'connectAnswer': {
      const r = answer(people, me, typeof ev.id === 'string' ? ev.id : '', ev.accept === true, now);
      if (!r.ok) return fail(r.message), true;
      changed(me, ...(r.connection ? [r.connection.from] : []));
      if (r.notify) tellConnection(r.notify, me, 'accepted');
      return true;
    }
    case 'connectWithdraw': {
      const c = people.connections.find((x) => x.id === ev.id);
      const r = withdraw(people, me, typeof ev.id === 'string' ? ev.id : '');
      if (!r.ok) return fail(r.message), true;
      changed(me, ...(c ? [c.to] : []));
      return true;
    }
    case 'disconnect': {
      const r = removeConnection(people, me, other(ev.userId));
      if (!r.ok) return fail(r.message), true;
      changed(me, ev.userId);
      return true;
    }
    case 'block': {
      const who = other(ev.userId);
      if (!who) return true;
      const r = setBlock(people, me, who, ev.on === true, now);
      if (!r.ok) return fail(r.message), true;
      changed(me, who);
      return true;
    }
    case 'setHandle': {
      const h = normalizeHandle(ev.handle);
      const problem = handleProblem(h, (x) => handleTaken(x, me));
      if (problem) return fail(problem), true;
      const profile = people.profiles[me];
      if (!profile) return true;
      profile.handle = h;
      changed(me);
      for (const rt of runtimes.values()) rt.setHandle(me, h);
      return true;
    }
    case 'onboarded': {
      const profile = people.profiles[me];
      if (!profile || profile.onboarded) return true;
      profile.onboarded = now;
      changed(me);
      return true;
    }
  }
  return false;
}

// The key for pictures changes a few times a day; a tab that stays open gets the new one before the old one ends.
// It also tells the tab that its links to files are getting old: it asks for a fresh copy when that suits (`refresh`).
function giveImageKey(ws: WebSocket, conn: Conn): void {
  if (!conn.identity) return;
  const key = links.imageKey(conn.identity.userId);
  if (conn.imageKey !== key) send(ws, { t: 'imageKey', key });
  conn.imageKey = key;
}
const imageKeys = setInterval(() => { for (const [ws, conn] of conns) giveImageKey(ws, conn); }, linkWindow ? linkWindow / 6 : 10 * 60_000);

// Workspaces each person is creating right now, counted against their cap.
const creatingWorkspaces = new Map<string, number>();

async function route(ws: WebSocket, ev: ClientEvent): Promise<void> {
  const conn = conns.get(ws) ?? {};
  conns.set(ws, conn);

  if (ev.t === 'auth') {
    const attempt = (conn.attempt = (conn.attempt ?? 0) + 1);
    const checked = await relayAuth.verify(ev.token);
    const identity = checked?.identity;
    // Checking a token can take a while. If the socket closed meanwhile, joining would leave a ghost online
    // for ever; if it sent another sign-in, that one counts.
    if (attempt !== conn.attempt || ws.readyState !== WebSocket.OPEN) return;
    if (!identity) {
      send(ws, { t: 'error', message: 'Sign in to continue.', code: 'auth-required' });
      return;
    }
    if (!identity.emailVerified) {
      send(ws, { t: 'error', message: 'Confirm your email first: open the link we sent you, then come back.', code: 'unverified' });
      return;
    }
    const others = [...conns.values()].filter((c) => c !== conn && c.identity?.userId === identity.userId).length;
    if (others >= MAX_CONNS_PER_USER) {
      send(ws, { t: 'error', message: 'You have too many Relay tabs open. Close some and reload.' });
      ws.close(1013, 'Too many connections');
      return;
    }
    conn.onSignIn?.();
    conn.identity = identity;
    // `seen` 0 is a profile copied from a workspace at startup: its name says nothing about the account's.
    const before = Object.hasOwn(people.profiles, identity.userId) ? people.profiles[identity.userId] : undefined;
    identity.formerName = before?.seen ? before.name : undefined;
    touchProfile(identity.userId, identity.name, identity.email, identity.avatarUrl);
    send(ws, { t: 'connections', state: connectionsState(identity.userId) });
    giveImageKey(ws, conn);
    conn.until = checked!.until;
    conn.token = ev.token as string;
    conn.tab = typeof ev.tab === 'string' && /^[\w-]{8,64}$/.test(ev.tab) ? `${identity.userId}:${ev.tab}` : undefined;
    if (conn.tab) {
      // The same tab on a new connection: the old one is dead, whatever its socket still says.
      for (const [other, c] of conns) {
        if (c === conn || c.tab !== conn.tab) continue;
        c.rt?.leave(other);
        conns.set(other, {});
        other.terminate();
      }
      send(ws, { t: 'ack', n: tally.last(conn.tab) });
    }
    conn.rt?.leave(ws);
    conn.rt = undefined;
    const badInvite = ev.invite && ![...runtimes.values()].some((rt) => rt.hasInvite(ev.invite)) ? 'That invite doesn’t work, or it has ended. Invites last a week: ask for a new one.' : '';
    // Opening the app lands on Home: no workspace joined, just the person's own items and their workspace list. So
    // does a wrong code typed there.
    if (ev.workspace === HOME && (!ev.invite || badInvite)) {
      if (badInvite) send(ws, { t: 'error', message: badInvite });
      send(ws, { t: 'workspaces', ...workspacesFor(identity.userId) });
      send(ws, { t: 'home', items: (await homeOf(identity.userId)).doc.items, name: identity.name });
      return;
    }
    const rt = pickWorkspace(identity.userId, ev.workspace, ev.invite);
    if (!rt) {
      send(ws, { t: 'workspaces', ...workspacesFor(identity.userId) });
      // The next error only sends the page to Home, so this one has to say what was wrong.
      if (badInvite) send(ws, { t: 'error', message: badInvite });
      send(ws, { t: 'error', message: 'You aren’t in a workspace yet. Ask an admin for an invite.', code: 'no-workspace' });
      return;
    }
    const result = rt.join(ws, identity, ev.invite);
    send(ws, { t: 'workspaces', ...workspacesFor(identity.userId) });
    // They landed in a workspace they were in already, which doesn't explain itself.
    if (result === 'ok' && badInvite) send(ws, { t: 'error', message: badInvite });
    if (result === 'removed') {
      send(ws, { t: 'error', message: `You were removed from ${rt.db.meta.name}.`, code: 'removed' });
      return;
    }
    if (result === 'invite-required') {
      send(ws, {
        t: 'error',
        message: badInvite || `You need an invite to join ${rt.db.meta.name}.`,
        code: 'invite-required',
      });
      return;
    }
    if (result === 'domain') {
      send(ws, { t: 'error', message: "Sign-ups are limited to the organisation's email domains. Ask an admin for an invite.", code: 'domain' });
      return;
    }
    if (result === 'unverified') {
      send(ws, { t: 'error', message: 'Verify your email address first, then sign in again.', code: 'unverified' });
      return;
    }
    if (result === 'owner-pending') {
      send(ws, { t: 'error', message: 'This organisation is not open yet. Ask the owner for an invite.', code: 'owner-pending' });
      return;
    }
    conn.rt = rt;
    return;
  }

  // Only moves the deadline. Signing in again would take the tab out of its workspace and its huddle.
  if (ev.t === 'renew') {
    const next = conn.identity && await relayAuth.verify(ev.token);
    if (!next || !next.identity.emailVerified || !conn.identity) return;
    if (next.identity.userId !== conn.identity.userId) {
      ws.close(SIGN_IN_AGAIN, 'Sign in again');
      return;
    }
    conn.token = ev.token as string;
    conn.until = Math.max(conn.until ?? 0, next.until);
    return;
  }

  if (ev.t === 'createWorkspace') {
    if (!conn.identity) {
      send(ws, { t: 'error', message: 'Sign in to continue.', code: 'auth-required' });
      return;
    }
    // Anyone signed in (with a confirmed email: the socket refuses others) may start a company workspace and own
    // it. Before Phase 4 only Relay HQ members could, which left newcomers nowhere to go once HQ closed.
    const name = typeof ev.name === 'string' ? ev.name.trim().slice(0, 40) : '';
    if (!name) return;
    const createdBy = conn.identity.userId;
    // Ones still being made count too, or several tabs asking at once would all pass the check.
    const owned = directory.workspaces.filter((w) => w.createdBy === createdBy).length + (creatingWorkspaces.get(createdBy) ?? 0);
    if (owned >= MAX_OWNED_WORKSPACES) {
      send(ws, { t: 'error', message: `You can create up to ${MAX_OWNED_WORKSPACES} workspaces.` });
      return;
    }
    const id = randomUUID().slice(0, 8);
    creatingWorkspaces.set(createdBy, (creatingWorkspaces.get(createdBy) ?? 0) + 1);
    try {
      // The workspace row goes first: a directory entry without one would reseed as an open workspace.
      await loadRuntime(id, () => seed(name, createdBy, true));
      directory.workspaces.push({ id, createdAt: Date.now(), createdBy });
      await dirStore.save(directory);
    } finally {
      const left = (creatingWorkspaces.get(createdBy) ?? 1) - 1;
      if (left > 0) creatingWorkspaces.set(createdBy, left);
      else creatingWorkspaces.delete(createdBy);
    }
    send(ws, { t: 'workspaceCreated', id });
    return;
  }

  if (ev.t === 'homeAdd' || ev.t === 'homeUpdate' || ev.t === 'homeRemove' || ev.t === 'homeMove') {
    if (!conn.identity) {
      send(ws, { t: 'error', message: 'Sign in to continue.', code: 'auth-required' });
      return;
    }
    const userId = conn.identity.userId;
    const h = await homeOf(userId);
    const newId = () => randomUUID().slice(0, 12);
    let next: HomeItem[] | string | null;
    if (ev.t === 'homeAdd') next = addItem(h.doc.items, ev.kind, ev.fields && typeof ev.fields === 'object' ? ev.fields : {}, newId(), Date.now(), newId);
    else if (ev.t === 'homeUpdate') next = updateItem(h.doc.items, ev.id, ev.patch, Date.now(), newId);
    else if (ev.t === 'homeMove') next = moveItem(h.doc.items, ev.id, ev.before);
    else next = removeItem(h.doc.items, ev.id);
    if (typeof next === 'string') send(ws, { t: 'error', message: next });
    if (!Array.isArray(next)) return;
    h.doc.items = next;
    saveHomeSoon(userId);
    sendHome(userId, h.doc);
    return;
  }

  if (conn.identity && handlePeople(ws, conn.identity.userId, ev)) return;

  if (!conn.rt) {
    // Signed in but on Home (or turned away from a workspace): workspace events have nowhere to go.
    if (conn.identity) return;
    send(ws, { t: 'error', message: 'Sign in to continue.', code: 'auth-required' });
    return;
  }
  await conn.rt.handle(ws, ev);
}

// A 10 MB file (server/files.ts) is a third bigger on its way here, as base64. Anything over this cuts the connection.
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: MAX_WIRE_BYTES });
// Per-socket token bucket: bursts of typing, signaling and reactions pass, floods are dropped.
const RATE_BURST = 200;
const RATE_PER_SEC = 50;
// Heartbeat: a socket whose peer vanished (sleeping laptop, dropped mobile network) never sends a
// close, so it would stay "online" and in huddles forever. Ping every 30s; drop what didn't answer.
const alive = new WeakSet<WebSocket>();
const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (!alive.has(ws)) {
      ws.terminate();
      continue;
    }
    alive.delete(ws);
    ws.ping();
  }
}, 30_000);

// A socket may not outlive the sign-in it was opened with: someone who signed out elsewhere, or whose account
// was closed, would go on reading. The tab has a little time to send a renewed one; it reconnects by itself.
const SIGN_IN_AGAIN = 4402;
const RENEW_GRACE_MS = Number(process.env.RELAY_RENEW_GRACE_MS) || 120_000;
const lapsed = setInterval(() => {
  const now = Date.now();
  for (const [ws, conn] of conns) {
    if (conn.until === undefined || now < conn.until + RENEW_GRACE_MS) continue;
    // Out of the workspace first: closing takes a moment, and nothing more may reach this tab.
    signOutSocket(ws, conn);
  }
}, Math.min(RENEW_GRACE_MS, 15_000));

function signOutSocket(ws: WebSocket, conn: Conn): void {
  conn.rt?.leave(ws);
  conn.rt = undefined;
  conn.identity = undefined;
  conn.tab = undefined;
  conn.until = undefined;
  conn.token = undefined;
  ws.close(SIGN_IN_AGAIN, 'Sign in again');
}

// Sessions end before their expiry too: signing out, a password reset, or an admin revoking them. Each signed-in
// socket's token is looked up again every minute (in memory, without extending the session).
const SESSION_RECHECK_MS = Number(process.env.RELAY_SESSION_RECHECK_MS) || 60_000;
const recheck = setInterval(() => {
  for (const [ws, conn] of conns) {
    const token = conn.token;
    if (!token || !conn.identity) continue;
    void relayAuth.verify(token, { refresh: false }).then((still) => {
      // A newer sign-in on this socket replaced the token meanwhile: that one counts.
      if (conn.token !== token) return;
      if (!still || !still.identity.emailVerified || still.identity.userId !== conn.identity?.userId) signOutSocket(ws, conn);
    });
  }
}, SESSION_RECHECK_MS);

// Until a socket signs in it may send very little, and it has a short time to do it. Signed-in people may
// upload files, so the limit for a whole message is far higher.
const MAX_ANON_BYTES = 64 * 1024;
const SIGN_IN_MS = 30_000;

wss.on('connection', (ws, req) => {
  alive.add(ws);
  let heard = 0;
  const listen = (chunk: Buffer) => {
    heard += chunk.length;
    if (heard > MAX_ANON_BYTES) ws.terminate();
  };
  req.socket.on('data', listen);
  const late = setTimeout(() => ws.close(4401, 'Sign in first'), SIGN_IN_MS);
  const trusted = () => {
    clearTimeout(late);
    req.socket.off('data', listen);
  };
  conns.set(ws, { onSignIn: trusted });
  ws.on('close', () => clearTimeout(late));
  ws.on('pong', () => alive.add(ws));
  ws.on('error', (err) => console.warn('socket error:', err.message));
  const bucket = createBucket(RATE_BURST, RATE_PER_SEC);
  ws.on('message', (raw) => {
    if (!bucket.take(1)) return;
    let ev: ClientEvent;
    try {
      ev = links.in(raw.toString()) as ClientEvent;
    } catch (err) {
      send(ws, { t: 'error', message: `Bad JSON: ${(err as Error).message}` });
      return;
    }
    if (!ev || typeof ev !== 'object' || typeof ev.t !== 'string') return;
    const { n } = ev as { n?: unknown };
    const tab = conns.get(ws)?.tab;
    const numbered = tab !== undefined && typeof n === 'number' && Number.isSafeInteger(n) && n > 0;
    const done = () => { if (numbered) send(ws, { t: 'ack', n }); };
    if (numbered && !tally.take(tab, n)) return done();
    const extra = costOf(ev.t) - 1;
    if (extra > 0 && !bucket.take(extra)) {
      send(ws, { t: 'error', message: 'You’re doing that too fast. Wait a moment and try again.' });
      return done();
    }
    route(ws, ev).catch((err) => {
      console.error('handler failed:', err);
      send(ws, { t: 'error', message: 'Server error' });
    }).finally(done);
  });
  ws.on('close', () => {
    conns.get(ws)?.rt?.leave(ws);
    conns.delete(ws);
  });
});

server.listen(PORT, () => console.log(`Relay server on http://localhost:${PORT}`));

// Hosts send SIGTERM before a redeploy or restart: stop taking connections, save every workspace, exit.
let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`${signal}: saving and shutting down`);
  clearInterval(heartbeat);
  clearInterval(imageKeys);
  clearInterval(lapsed);
  clearInterval(recheck);
  for (const ws of wss.clients) ws.close(1012, 'Server restarting');
  server.close();
  for (const rt of runtimes.values()) rt.stop();
  await Promise.all([...runtimes.values()].map((rt) => rt.flush()));
  await Promise.all([...homes.values()].map((h) => { clearTimeout(h.timer); return h.save().catch(() => undefined); }));
  await authStore.flush();
  await flushPeople();
  // Including saves that were already on their way when the signal came.
  await savesDone();
  process.exit();
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('unhandledRejection', (err) => console.error('unhandled rejection:', err));
// Nothing should get here. If something does, the process can't be trusted any more, but what people wrote
// in the last moment is still saved before it stops and the host starts a new one.
process.on('uncaughtException', (err) => {
  console.error('uncaught exception:', err);
  process.exitCode = 1;
  setTimeout(() => process.exit(1), 10_000).unref();
  void shutdown('uncaughtException').catch(() => process.exit(1));
});
