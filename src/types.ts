import type { Permission, RoleDef } from './roles.ts';
import type { PipelineEvent, PipelineNewsKind, PipelineState } from './pipelines.ts';
import type { Decision, DecisionEvent } from './decisions.ts';
import type { AiAnswer, AiAsk } from './boardAi.ts';
import type { SessionOp, SessionView } from './boardSession.ts';
import type { BoardDoc, BoardOp } from './whiteboard.ts';
import type { CustomEmoji } from './customEmoji.ts';
import type { QuietHours } from './quiet.ts';
import type { SlackBatchMessage, SlackChannel, SlackPerson } from './slackImport.ts';
export interface UserStatus {
  emoji: string;
  text: string;
  // When it clears itself. Absent: it stays until they change it.
  until?: number;
}

export type Role = 'owner' | 'admin' | 'member' | 'guest';

// `href`, not `link`: an address in a field named link is treated as a stored file of ours (server/links.ts).
export interface ProfileLink { href: string }

// A job or a course: what, where, and the years. `to` is null while it lasts.
export interface Stint { what: string; where: string; from: number; to: number | null }

export interface User {
  id: string;
  name: string;
  color: string;
  title: string;
  status: UserStatus;
  // Came in with an import and never signed in here. When someone joins with the same email it becomes theirs.
  imported?: { channels: string[]; email?: string };
  bot?: boolean;
  role?: Role;
  // From the sign-in provider, read again at every sign-in. `photo` is their own choice and wins over it.
  avatarUrl?: string;
  // Kept as `url` and `cover`, so that links to uploads are renewed on the way out (server/links.ts).
  photo?: { url: string };
  // The banner on their profile: `preset:<id>` (src/profile.ts) or an uploaded picture.
  cover?: string;
  bio?: string;
  pronouns?: string;
  place?: string;
  // Their time zone, only when they chose to show their local time.
  tz?: string;
  links?: ProfileLink[];
  work?: Stint[];
  study?: Stint[];
  skills?: string[];
  email?: string;
  // Left or was removed. Kept so old messages still show a name; hidden from people lists.
  inactive?: boolean;
  // A custom role of this workspace; without one, `role` decides what they may do (src/roles.ts).
  customRole?: string;
  // Their @handle, the same in every workspace (from the people document).
  handle?: string;
}

export interface Invite {
  code: string;
  createdBy: string;
  createdAt: number;
  // Absent on invites made before they had an end; those end a week after they were made.
  expiresAt?: number;
  revoked: boolean;
}

export type ChannelKind = 'public' | 'private' | 'dm';

export interface Channel {
  id: string;
  name: string;
  topic: string;
  kind: ChannelKind;
  members: string[];
  createdAt: number;
  postingPolicy?: 'everyone' | 'admins';
  // When set, only people with one of these roles (and the owner) may see or join it.
  roles?: string[];
  // Who made it. Absent on channels from before this was kept, and on DMs.
  createdBy?: string;
  // Closed: it can be read and searched, and nothing in it changes until someone brings it back.
  archived?: { by: string; at: number };
}

export interface FileAttachment {
  name: string;
  type: string;
  size: number;
  // Uploads arrive as dataUrl; with Supabase Storage the server swaps it for a stored url.
  url?: string;
  dataUrl?: string;
}

export interface LinkPreview {
  url: string;
  title: string;
  description?: string;
  image?: string;
  site?: string;
}

export interface Message {
  id: string;
  channelId: string;
  userId: string;
  text: string;
  ts: number;
  threadId?: string;
  reactions: Record<string, string[]>;
  edited?: boolean;
  // When the last edit happened. Messages edited before this was kept have only `edited`.
  editedAt?: number;
  pinned?: boolean;
  files?: FileAttachment[];
  preview?: LinkPreview;
  system?: boolean;
  // Relay Bot answering one person: nobody else gets it, and it is not kept.
  onlyYou?: boolean;
  // A Relay Bot update about a pipeline item: the message offers to open it.
  pipelineItem?: string;
  // A Relay Bot update about a decision: the message offers to open it.
  decision?: string;
  // Who an @here called: the members who were online then.
  here?: string[];
  // A reply that was also sent to the channel, so it shows in both.
  inChannel?: boolean;
  forwarded?: Forwarded;
  poll?: Poll;
}

// A copy of the message that was forwarded, so it reads the same later. Emptied when the original is deleted.
export interface Forwarded { id: string; channelId: string; userId: string; ts: number; text: string; files?: FileAttachment[]; gone?: boolean; note?: ForwardNote }
// What the last person who forwarded it wrote with it, when a forward is forwarded again.
export interface ForwardNote { id: string; channelId: string; userId: string; text: string }

export interface Poll {
  question: string;
  options: { id: string; text: string; count: number }[];
  // How many people voted.
  voters: number;
  multi?: boolean;
  anonymous?: boolean;
  closed?: boolean;
  // Who chose what, by option id. Never there for an anonymous poll.
  names?: Record<string, string[]>;
}

// A person's own settings about threads: what they said to follow or not, and when they last looked.
export interface ThreadPrefs { follow: Record<string, boolean>; read: Record<string, number> }

export interface Workflow {
  id: string;
  name: string;
  enabled: boolean;
  trigger:
    | { type: 'keyword'; keyword: string; channelId: string | 'any' }
    | { type: 'join'; channelId: string }
    // tzOffset is the publisher's Date.getTimezoneOffset() (minutes behind UTC), so "9:30" means their 9:30.
    | { type: 'schedule'; channelId: string; time: string; weekdaysOnly: boolean; tzOffset?: number };
  reply: string;
  branch?: { contains: string; reply: string };
  // Who published it. Only they (or an admin) may change or delete it.
  createdBy?: string;
}

export interface ListItem {
  id: string;
  title: string;
  done: boolean;
  assignee: string;
  due: string;
  status: 'todo' | 'doing' | 'done';
}

export interface Section {
  id: string;
  name: string;
  channelIds: string[];
}

export interface UserGroup {
  id: string;
  handle: string;
  name: string;
  members: string[];
}

export interface Flag {
  id: string;
  messageId: string;
  channelId: string;
  by: string;
  reason: string;
  ts: number;
  excerpt: string;
}

export interface AuditEntry {
  ts: number;
  actor: string;
  action: string;
  detail: string;
}

export interface Settings {
  retentionDays: number;
  terms: string;
  termsVersion: number;
  barriers: [string, string][];
  // Off by default: anyone who signs in joins. On: new people need an invite code.
  inviteOnly?: boolean;
  // Sign-ups from these email domains join without an invite (organisation workspace only).
  allowedDomains: string[];
  // The role new people get when they join.
  defaultRole: 'member' | 'guest';
  // Public channels new people are added to.
  defaultChannels: string[];
  orgName: string;
}

export interface AdminData {
  flags: Flag[];
  audit: AuditEntry[];
  legalHolds: string[];
  preservedCount: number;
  invites: Invite[];
  // People an admin removed. They can't rejoin, even by invite, until restored.
  removed: string[];
  // False when RELAY_OWNER_EMAIL is unset, so the first person to sign in became owner.
  ownerEmailSet: boolean;
}

export interface Scheduled {
  id: string;
  channelId: string;
  userId: string;
  text: string;
  at: number;
}

export interface HuddleState {
  channelId: string;
  participants: string[];
}

// Huddle media is a WebRTC mesh: every browser in a huddle connects to every other one.
export const MAX_HUDDLE = 6;
// How long someone can take back deleting a message.
export const UNDO_MS = 30_000;
// The most one event may weigh on its way to the server; a 10 MB file is 13.4 MB as base64. Over it the connection is cut.
export const MAX_WIRE_BYTES = 16 * 1024 * 1024;

// One browser tab in a huddle. A user with two tabs open has two peers.
export interface HuddlePeer {
  id: string;
  userId: string;
}

// WebRTC signaling, relayed by the server between two peers in the same huddle.
// A STUN or TURN server for huddles, as browsers take it.
export interface IceServer {
  urls: string[];
  username?: string;
  credential?: string;
}

export type RtcSignal =
  | { kind: 'description'; description: { type: 'offer' | 'answer' | 'pranswer' | 'rollback'; sdp?: string } }
  | { kind: 'candidate'; candidate: { candidate?: string; sdpMid?: string | null; sdpMLineIndex?: number | null; usernameFragment?: string | null } }
  | { kind: 'state'; muted: boolean; sharing: boolean; camera?: boolean };

export const PLAN_FEATURES = [
  'Unlimited message history',
  'Unlimited huddles with screen share',
  'Canvases in every channel',
  'Workflow Builder',
  'Scheduled messages and reminders',
  'AI recaps and thread summaries',
  'Custom statuses and themes',
  'Unlimited file uploads',
  'Private channels and guest access',
  'Advanced search and saved items',
  'Lists, custom sidebar sections, and user groups',
  'Audio and screen clips, huddle notes',
  'Daily recaps, /explain, file summaries, search answers',
  'Conditional branching and workflow templates',
  'Roles, guests, and channel posting permissions',
  'Admin analytics, audit logs, and full data exports',
  'Retention policies, legal holds, and flagged content review',
  'Information barriers and custom terms of service',
] as const;

// One row in the workspace switcher.
// The page you land on before choosing a workspace. Items belong to the person, not to any workspace.
export type HomeKind = 'note' | 'todo' | 'link';
export interface HomeTask { id: string; text: string; done: boolean }
export interface HomeItem {
  id: string;
  kind: HomeKind;
  title: string;
  text: string;
  url: string;
  tasks: HomeTask[];
  createdAt: number;
  updatedAt: number;
}

export interface WorkspaceSummary {
  id: string;
  name: string;
  color: string;
  members: number;
  inviteOnly: boolean;
}

export type ChannelLevel = 'all' | 'mentions' | 'mute';

// A person's own settings inside one workspace. Kept on the server so every device sees the same.
export interface UserPrefs {
  // Channel id -> server time the person last read it.
  lastRead: Record<string, number>;
  // Only channels that differ from the default ('mentions').
  levels: Record<string, ChannelLevel>;
  // Do Not Disturb until this time (0 = off).
  dndUntil: number;
  // Email about mentions and DMs while offline. On unless they switch it off.
  email: boolean;
  threads?: ThreadPrefs;
  // Quiet hours every day (src/quiet.ts). Absent: none.
  quiet?: QuietHours;
}

// Where to continue paging up a channel's history: the oldest message already sent.
export interface HistoryCursor {
  ts: number;
  id: string;
}

export interface Snapshot {
  me: string;
  workspace: { id: string; name: string; plan: string; color: string };
  users: Record<string, User>;
  online: string[];
  channels: Record<string, Channel>;
  // The newest page per channel, plus saved and pinned messages. Older ones come via `history`.
  messages: Message[];
  // Channels that have older messages than `messages` holds, with where to continue from.
  history: Record<string, HistoryCursor>;
  canvases: Record<string, string>;
  workflows: Workflow[];
  scheduled: Scheduled[];
  huddles: HuddleState[];
  saved: string[];
  lists: Record<string, ListItem[]>;
  sections: Section[];
  starred: string[];
  groups: UserGroup[];
  settings: Settings;
  termsAccepted: number;
  prefs: UserPrefs;
  admin?: AdminData;
  // The page tree this person may see (no bodies), and their favorites.
  pages: PageNode[];
  pageFavorites: string[];
  teamspaces: Teamspace[];
  inbox: InboxItem[];
  // This workspace's roles, and what the person may do here (the server enforces it; the UI only hides).
  roles: RoleDef[];
  myPermissions: Permission[];
  // Pipelines this person can see (src/pipelines.ts), with how many handoffs wait for their teams.
  pipelines: PipelineState;
  // Decisions in conversations this person can see (src/decisions.ts).
  decisions: Decision[];
  // When threads began to be tracked here: older replies count as read.
  threadsSince: number;
  emoji: CustomEmoji[];
  // What this person chose in the polls of `messages`, by message id.
  votes: Record<string, string[]>;
}

export type PersonState = 'connected' | 'outgoing' | 'incoming' | 'none';
// Someone found or listed on the Connections page. Never carries an email.
export interface PersonHit { id: string; name: string; handle: string; avatarUrl?: string; state: PersonState }
export interface ConnectionRequest { id: string; person: PersonHit; at: number }
export interface ConnectionsState {
  connected: PersonHit[];
  incoming: ConnectionRequest[];
  outgoing: ConnectionRequest[];
  blocked: PersonHit[];
  // `steps`: the Home checklist for someone new, until they finish or dismiss it (onboarded is then set).
  me: { id: string; handle: string; onboarded: number; steps?: OnboardingSteps };
}
// `teammate`: wrote to a colleague directly, or is connected with someone.
export interface OnboardingSteps { workspace: boolean; profile: boolean; teammate: boolean; space: boolean; message: boolean }

// A change to a database, as the people who have it open receive it. Every list holds whole items
// that changed (or the ids that went); the receiver merges them into its copy.
export interface DbDelta {
  props?: Property[];
  propsRemoved?: string[];
  // The full order of property ids, when it changed.
  propOrder?: string[];
  views?: View[];
  viewsRemoved?: string[];
  rows?: Row[];
  rowsRemoved?: string[];
  templates?: RowTemplate[];
  templatesRemoved?: string[];
  automations?: Automation[];
  automationsRemoved?: string[];
  form?: FormConfig;
  locked?: boolean;
  // null turns sub-items off.
  subItems?: SubItems | null;
}

// A database row assigned to someone, for their "My tasks" (src/myTasks.ts). `done` is the value that marks it
// done (a status in the done group, or a ticked checkbox), when the database has one and they may edit it.
export interface MyRowTask { dbId: string; dbTitle: string; rowId: string; title: string; due?: string; done?: { prop: string; value: string | boolean } }

export interface CalendarItem {
  rowId: string;
  dbId: string;
  dbTitle: string;
  title: string;
  start: string;
  end?: string;
  prop: string;
  // The date property's id, so the item can be moved; canEdit is whether this person may change the row.
  propId: string;
  canEdit: boolean;
  // Read-only items from Relay itself (src/calendarSources.ts) say where opening them goes.
  goTo?: { channel: string } | { pipelineItem: string };
}

// A database that can hold calendar events: it has a date property. Used to add new events.
export interface CalendarDb {
  id: string;
  title: string;
  titleProp: string;
  dateProp: string;
  canEdit: boolean;
}

// ---- Pages: the Notion-style documents (see docs/notion/plan.md) ----

// `edit-content` (databases only) may add and change rows but not the schema or views.
export type PageLevel = 'none' | 'view' | 'comment' | 'edit-content' | 'edit' | 'full';

// Inline text. One span per run of identical styling.
export interface Rich {
  t: string;
  b?: 1;
  i?: 1;
  u?: 1;
  s?: 1;
  c?: 1;
  link?: string;
  color?: string;
  mention?: { kind: 'user' | 'page' | 'date'; id: string };
}

export type BlockType =
  | 'text' | 'h1' | 'h2' | 'h3' | 'bullet' | 'number' | 'todo' | 'toggle' | 'quote' | 'callout' | 'divider'
  | 'code' | 'image' | 'file' | 'bookmark' | 'table' | 'columns' | 'column' | 'toc' | 'breadcrumb'
  | 'pageLink' | 'subpage' | 'equation' | 'database';

export interface Block {
  id: string;
  type: BlockType;
  text: Rich[];
  children: Block[];
  checked?: boolean;
  open?: boolean;
  language?: string;
  color?: string;
  bg?: string;
  url?: string;
  name?: string;
  icon?: string;
  // pageLink and subpage point at a page.
  pageId?: string;
  // Simple table: plain-text cells.
  rows?: string[][];
  header?: boolean;
  // Bumps on every change to this block, so two people editing one block are noticed.
  rev: number;
}

export type BlockPatch = Partial<Pick<Block, 'type' | 'text' | 'checked' | 'open' | 'language' | 'color' | 'bg' | 'url' | 'name' | 'icon' | 'pageId' | 'rows' | 'header'>>;

// Blocks are addressed by id, never by position, so edits to different blocks never collide.
// `after: null` puts the block first; an `after` that no longer exists puts it last.
export type BlockOp =
  | { op: 'insert'; parent: string | null; after: string | null; block: Block }
  | { op: 'update'; id: string; patch: BlockPatch; baseRev: number; rev?: number }
  | { op: 'move'; id: string; parent: string | null; after: string | null }
  | { op: 'remove'; id: string };

export interface PageShare {
  who: { kind: 'user'; id: string } | { kind: 'workspace' } | { kind: 'group'; id: string };
  level: Exclude<PageLevel, 'none'>;
}

// ---- Databases ----

export type PropType =
  | 'title' | 'text' | 'number' | 'select' | 'status' | 'multi' | 'date' | 'person' | 'file' | 'checkbox'
  | 'url' | 'email' | 'phone' | 'formula' | 'relation' | 'rollup' | 'createdTime' | 'createdBy'
  | 'editedTime' | 'editedBy' | 'button' | 'id' | 'place';

export interface SelectOption {
  id: string;
  name: string;
  color: string;
  // Status options sit in one of three groups.
  group?: 'todo' | 'progress' | 'done';
}

export interface DateValue {
  // `YYYY-MM-DD`, or `YYYY-MM-DDTHH:mm` when it has a time.
  start: string;
  end?: string;
}

export type PropValue = string | number | boolean | string[] | DateValue | null;

export type RollupFn =
  | 'count' | 'countValues' | 'countUnique' | 'countEmpty' | 'countNotEmpty' | 'percentEmpty' | 'percentNotEmpty'
  | 'sum' | 'avg' | 'min' | 'max' | 'median' | 'range' | 'showOriginal' | 'checked' | 'unchecked' | 'percentChecked'
  | 'earliest' | 'latest' | 'dateRange';

export interface Action {
  kind: 'setProp' | 'notify';
  // setProp: which property and the value to set. notify: a person id or `creator`, and the text.
  prop?: string;
  value?: PropValue;
  user?: string;
  text?: string;
}

export interface Property {
  id: string;
  name: string;
  type: PropType;
  options?: SelectOption[];
  // Number display: plain, commas, percent, usd, eur, gbp, inr.
  format?: string;
  relation?: { dbId: string; twoWay?: string };
  rollup?: { relation: string; prop: string; fn: RollupFn };
  formula?: string;
  button?: { label: string; actions: Action[] };
}

export type FilterOp =
  | 'is' | 'isNot' | 'contains' | 'notContains' | 'startsWith' | 'endsWith' | 'empty' | 'notEmpty'
  | 'eq' | 'ne' | 'gt' | 'gte' | 'lt' | 'lte' | 'before' | 'after' | 'onOrBefore' | 'onOrAfter'
  | 'checked' | 'unchecked' | 'pastWeek' | 'pastMonth' | 'thisWeek' | 'nextWeek' | 'nextMonth';

export interface FilterRule { prop: string; op: FilterOp; value?: PropValue }
export interface FilterGroup { op: 'and' | 'or'; items: (FilterRule | FilterGroup)[] }
export interface SortRule { prop: string; dir: 'asc' | 'desc' }
export interface ColorRule { prop: string; op: FilterOp; value?: PropValue; color: string }

export type ViewLayout = 'table' | 'board' | 'list' | 'gallery' | 'calendar' | 'timeline' | 'chart' | 'feed';

export interface View {
  id: string;
  name: string;
  layout: ViewLayout;
  // Property ids shown, in order. The title is always shown.
  visible: string[];
  filter: FilterGroup;
  sorts: SortRule[];
  // Board columns / table groups.
  group?: string;
  // Calendar and timeline: the date property (and the end date property).
  dateProp?: string;
  endProp?: string;
  // Footer calculations in a table: property id -> function.
  calc: Record<string, string>;
  wrap?: boolean;
  cardSize?: 'small' | 'medium' | 'large';
  cardCover?: string;
  colors: ColorRule[];
  chart?: { kind: 'bar' | 'line' | 'donut'; x: string; y?: string; fn: 'count' | 'sum' | 'avg' };
}

export interface Row {
  id: string;
  props: Record<string, PropValue>;
  icon?: string;
  createdBy: string;
  createdAt: number;
  editedBy: string;
  editedAt: number;
  order: number;
  trashedAt?: number;
}

// A template that makes a row by itself on a schedule (src/recurrence.ts).
export interface Repeat {
  every: 'day' | 'week' | 'month';
  // week: the days, 0 = Sunday. month: the day of the month; 31 means the last day.
  weekdays: number[];
  monthDay: number;
  // `HH:MM`, local to whoever set it up; tzOffset is their Date.getTimezoneOffset().
  time: string;
  tzOffset: number;
  // A date property the new row gets: the day it is made, plus dueIn days.
  dueProp?: string;
  dueIn?: number;
  // Who set it up: the rows are made in their name. Set by the server.
  by: string;
  // When the next row is due (ms). Set by the server.
  nextAt: number;
}

export interface RowTemplate { id: string; name: string; props: Record<string, PropValue>; blocks: Block[]; repeat?: Repeat }

export interface Automation {
  id: string;
  name: string;
  on: boolean;
  trigger: { kind: 'rowAdded' } | { kind: 'propChanged'; prop: string; to?: PropValue };
  actions: Action[];
}

export interface FormConfig {
  enabled: boolean;
  title: string;
  description: string;
  // Property ids asked for, in order, and which of them must be answered.
  fields: string[];
  required: string[];
  submitLabel: string;
}

// Sub-items (src/subItems.ts): the two linked relation properties of a database to itself.
export interface SubItems { parent: string; children: string }

export interface DbData {
  props: Property[];
  views: View[];
  rows: Row[];
  templates: RowTemplate[];
  automations: Automation[];
  form: FormConfig;
  locked: boolean;
  subItems?: SubItems;
}

export type SchemaOp =
  | { op: 'addProp'; prop: Partial<Property> & { type: PropType; name: string } }
  | { op: 'patchProp'; id: string; patch: Partial<Omit<Property, 'id'>> }
  | { op: 'removeProp'; id: string }
  | { op: 'moveProp'; id: string; after: string | null };

export type ViewOp =
  | { op: 'add'; view: Partial<View> & { layout: ViewLayout } }
  | { op: 'patch'; viewId: string; patch: Partial<Omit<View, 'id'>> }
  | { op: 'remove'; viewId: string }
  | { op: 'duplicate'; viewId: string };

// A comment is anchored to a block (or the whole page) and may have replies.
export interface PageComment {
  id: string;
  parent?: string;
  blockId?: string;
  by: string;
  at: number;
  text: string;
  resolved?: boolean;
}

// A proposed replacement for one block's text, from someone who can comment but not edit.
export interface Suggestion {
  id: string;
  blockId: string;
  by: string;
  at: number;
  // What the block said when the suggestion was made, and what it should say.
  was: string;
  text: Rich[];
}

export interface PageVersion { id: string; at: number; by: string; title: string }
// An earlier state of a whiteboard; `name` when someone kept it on purpose.
export interface BoardVersion { id: string; at: number; by: string; name?: string }

export interface Teamspace {
  id: string;
  name: string;
  icon: string;
  description: string;
  // default: everyone. open: any member may join. closed: visible, join by request. private: members only.
  kind: 'default' | 'open' | 'closed' | 'private';
  // Member user id -> role in this teamspace.
  members: Record<string, 'owner' | 'member'>;
  // When set, only people with one of these roles (and the owner) may see it or open its pages.
  roles?: string[];
}

export interface Reminder { id: string; userId: string; pageId: string; at: number; text: string }

export interface Reminder { id: string; userId: string; pageId: string; at: number; text: string }

export interface InboxItem {
  id: string;
  kind: 'mention' | 'comment' | 'reply' | 'share' | 'assigned' | 'reminder' | 'notify' | 'request' | 'suggestion';
  pageId: string;
  by: string;
  at: number;
  text: string;
  read?: boolean;
  archived?: boolean;
}

export interface SearchHit {
  id: string;
  kind: 'page' | 'database' | 'row';
  title: string;
  icon: string;
  snippet: string;
  // The page or database it lives in, for rows.
  parentId: string | null;
  editedAt: number;
  score: number;
}

export interface Page {
  id: string;
  parentId: string | null;
  // Only on top-level pages. null = Private (its creator only); 'general' = the default teamspace.
  teamspaceId: string | null;
  title: string;
  icon: string;
  cover: string;
  font: 'default' | 'serif' | 'mono';
  smallText: boolean;
  fullWidth: boolean;
  locked: boolean;
  // Position among siblings (fractional so a move rewrites one number).
  order: number;
  createdBy: string;
  createdAt: number;
  editedBy: string;
  editedAt: number;
  trashedAt?: number;
  access: { entries: PageShare[]; restricted?: boolean };
  // A database is a page too. Its rows are kept in its body, not in the tree. So is a whiteboard (src/whiteboard.ts).
  kind?: 'page' | 'database' | 'board';
  // Where a page was made from, e.g. `canvas:<channelId>`, so a migration is not done twice.
  source?: string;
  // Read-only public link. `search`: search engines may list the page; without it they are told not to.
  publish?: { token: string; at: number; duplicate: boolean; search?: boolean };
  // A database's form, open to anyone with this link, signed in or not (server/publicForm.ts).
  formLink?: { token: string; at: number };
  verified?: { by: string; until: number };
}

// What the page tree needs: no body, no access list.
export interface PageNode {
  id: string;
  parentId: string | null;
  teamspaceId: string | null;
  title: string;
  icon: string;
  order: number;
  createdBy: string;
  editedAt: number;
  // This person's level on the page.
  level: PageLevel;
  // The page itself is in the trash (its children are hidden with it).
  trashed?: boolean;
  kind?: 'page' | 'database' | 'board';
  source?: string;
  published?: boolean;
}

export type PageMeta = Omit<Page, 'access'>;

export type ClientEvent =
  | PipelineEvent
  | DecisionEvent
  // `tab` names this page load. Changes it sends carry a number (see src/outbox.ts) and are confirmed with `ack`.
  | { t: 'auth'; token: string; invite?: string; workspace?: string; tab?: string }
  // The sign-in was renewed: the connection stays as it is and may live on.
  | { t: 'renew'; token: string }
  | { t: 'homeAdd'; kind: HomeKind; fields?: Partial<Pick<HomeItem, 'title' | 'text' | 'url' | 'tasks'>> }
  | { t: 'homeUpdate'; id: string; patch: Partial<Pick<HomeItem, 'title' | 'text' | 'url' | 'tasks'>> }
  | { t: 'homeRemove'; id: string }
  | { t: 'homeMove'; id: string; before: string | null }
  | { t: 'createWorkspace'; name: string }
  | { t: 'renameWorkspace'; name: string }
  | { t: 'star'; channelId: string }
  | { t: 'inviteCreate' }
  | { t: 'inviteRevoke'; code: string }
  // alsoChannel: a reply that shows in the channel too.
  | { t: 'send'; channelId: string; text: string; threadId?: string; files?: FileAttachment[]; alsoChannel?: boolean }
  | { t: 'forward'; id: string; channelId: string; note: string }
  // Where a message is, with everything from there on, so a link or an old thread can open.
  | { t: 'openMessage'; id: string }
  // A thread by its first message: only that and its replies, however old it is.
  | { t: 'openThread'; id: string }
  // The message behind a link, to show under it.
  | { t: 'peekMessage'; id: string }
  | { t: 'threads' }
  | { t: 'threadFollow'; id: string; on: boolean }
  | { t: 'threadRead'; id: string }
  | { t: 'markUnread'; id: string }
  | { t: 'pollCreate'; channelId: string; threadId?: string; question: string; options: string[]; multi: boolean; anonymous: boolean }
  | { t: 'vote'; id: string; option: string }
  | { t: 'pollClose'; id: string }
  | { t: 'emojiAdd'; name: string; file: FileAttachment }
  | { t: 'emojiRemove'; name: string }
  | { t: 'archive'; channelId: string; on: boolean }
  | { t: 'edit'; id: string; text: string }
  | { t: 'delete'; id: string }
  // Takes back a deletion this person just made (see UNDO_MS).
  | { t: 'undelete'; id: string }
  | { t: 'react'; id: string; emoji: string }
  | { t: 'pin'; id: string }
  | { t: 'save'; id: string }
  | { t: 'createChannel'; name: string; kind: 'public' | 'private'; topic: string }
  | { t: 'join'; channelId: string }
  | { t: 'leave'; channelId: string }
  | { t: 'openDM'; userId: string }
  | { t: 'typing'; channelId: string }
  | { t: 'profile'; name?: string; title?: string; status?: UserStatus; bio?: string; pronouns?: string; place?: string; tz?: string; cover?: string; links?: string[]; work?: Stint[]; study?: Stint[]; skills?: string[] }
  // A banner or photo, already cut to size; null takes it away.
  | { t: 'profilePicture'; kind: 'cover' | 'photo'; file: { name: string; type: string; size: number; dataUrl: string } | null }
  | { t: 'canvas'; channelId: string; content: string }
  | { t: 'workflows'; list: Workflow[] }
  | { t: 'schedule'; channelId: string; text: string; at: number }
  | { t: 'unschedule'; id: string }
  | { t: 'huddle'; channelId: string; action: 'join' | 'leave' }
  // Admins (and, from Phase 4, roles with "Moderate huddles") can mute someone for everyone or disconnect them.
  | { t: 'huddleModerate'; channelId: string; userId: string; action: 'mute' | 'disconnect' }
  | { t: 'rtc'; to: string; signal: RtcSignal }
  // One change to one item, so two people editing a list don't overwrite each other.
  | { t: 'listItem'; channelId: string; id: string; patch?: Partial<Pick<ListItem, 'title' | 'status' | 'assignee' | 'due'>>; remove?: boolean }
  | { t: 'sections'; sections: Section[] }
  | { t: 'groups'; groups: UserGroup[] }
  | { t: 'flag'; id: string; reason: string }
  | { t: 'resolveFlag'; id: string; removeMessage: boolean }
  | { t: 'role'; userId: string; role: Role }
  // A new name, a new topic, or both.
  | { t: 'channelEdit'; channelId: string; name?: string; topic?: string }
  | { t: 'channelPolicy'; channelId: string; postingPolicy: 'everyone' | 'admins' }
  | { t: 'addMember'; channelId: string; userId: string }
  | { t: 'settings'; settings: Partial<Omit<Settings, 'termsVersion'>> }
  | { t: 'legalHold'; userId: string; on: boolean }
  | { t: 'acceptTerms' }
  | { t: 'leaveWorkspace' }
  | { t: 'removeMember'; userId: string }
  | { t: 'restoreMember'; userId: string }
  // Anonymizes this person's messages and erases their personal data in this workspace.
  | { t: 'deleteMyAccount' }
  | { t: 'history'; channelId: string; before: HistoryCursor }
  | { t: 'markRead'; channelId: string }
  | { t: 'setLevel'; channelId: string; level: ChannelLevel }
  | { t: 'setDnd'; until: number }
  | { t: 'setEmail'; on: boolean }
  | { t: 'setQuiet'; quiet: QuietHours | null }
  | { t: 'slackImport'; op: 'start'; people: SlackPerson[]; channels: SlackChannel[] }
  | { t: 'slackImport'; op: 'messages'; channel: string; messages: SlackBatchMessage[] }
  | { t: 'slackImport'; op: 'finish' }
  // One-time upload of what this browser kept before prefs lived on the server.
  | { t: 'importPrefs'; lastRead?: Record<string, number>; levels?: Record<string, string>; dndUntil?: number }
  | { t: 'fileSummary'; id: string; index: number }
  // A fresh copy of the workspace on the same connection: links to files end, and this tab has been open for long.
  | { t: 'refresh' }
  | { t: 'analytics' }
  | { t: 'export' }
  | { t: 'pageCreate'; parentId: string | null; shared?: boolean; teamspaceId?: string; title?: string; icon?: string; template?: string; source?: string }
  | { t: 'dbCreate'; parentId: string | null; shared?: boolean; teamspaceId?: string; title?: string; icon?: string; preset?: string; layout?: ViewLayout; source?: string; props?: Partial<Property>[]; rows?: Record<string, PropValue>[] }
  | { t: 'dbGet'; id: string }
  | { t: 'boardCreate'; parentId: string | null; shared?: boolean; teamspaceId?: string; title?: string; icon?: string }
  | { t: 'boardGet'; id: string }
  | { t: 'boardClose'; id: string }
  | { t: 'boardOps'; id: string; ops: BoardOp[] }
  | { t: 'boardCursor'; id: string; page: string; x: number; y: number }
  // Reactions, votes and the timer (src/boardSession.ts).
  | { t: 'boardSession'; id: string; op: SessionOp }
  // Follow someone who has the board open (null stops); what this tab is looking at, for its followers; bring everyone here.
  | { t: 'boardFollow'; id: string; userId: string | null }
  | { t: 'boardView'; id: string; page: string; x: number; y: number; w: number; h: number }
  | { t: 'boardSummon'; id: string }
  | { t: 'boardHistory'; id: string; versionId?: string }
  | { t: 'boardKeep'; id: string; name: string }
  | { t: 'boardRestore'; id: string; versionId: string }
  // Rows in a database (null makes one under the board). An item made from a shape leaves its mark on it.
  | { t: 'boardTasks'; id: string; page: string; dbId: string | null; items: { title: string; shape?: string; priority?: string }[] }
  | { t: 'boardAi'; id: string; page: string; req: string; ask: AiAsk }
  | { t: 'dbClose'; id: string }
  | { t: 'dbSchema'; id: string; ops: SchemaOp[] }
  | { t: 'dbView'; id: string; op: ViewOp }
  // under: make it a sub-item of that row, turning sub-items on first if they are off (src/subItems.ts).
  | { t: 'rowCreate'; id: string; props?: Record<string, PropValue>; template?: string; after?: string | null; under?: string }
  | { t: 'rowUpdate'; id: string; rowId: string; props?: Record<string, PropValue>; icon?: string }
  | { t: 'rowRemove'; id: string; rowId: string; restore?: boolean }
  | { t: 'rowMove'; id: string; rowId: string; after: string | null }
  | { t: 'dbTemplate'; id: string; op: { op: 'set'; template: { id?: string; name: string; props: Record<string, PropValue>; blocks?: Block[]; repeat?: Partial<Repeat> | null } } | { op: 'remove'; templateId: string } }
  | { t: 'dbAutomation'; id: string; op: { op: 'set'; automation: Omit<Automation, 'id'> & { id?: string } } | { op: 'remove'; automationId: string } }
  // public: turn the anyone-with-the-link address on or off.
  | { t: 'dbForm'; id: string; patch: Partial<FormConfig> & { public?: boolean } }
  | { t: 'dbLock'; id: string; locked: boolean }
  | { t: 'dbSubItems'; id: string; on: boolean }
  | { t: 'myTasks' }
  | { t: 'openGroupDM'; userIds: string[] }
  // The private calendar subscription link (server/ics.ts); reset makes a new one and stops the old.
  | { t: 'calendarLink'; reset?: boolean }
  // Push notifications (server/push.ts): this browser's subscription, or the end of it.
  | { t: 'pushSubscribe'; sub: unknown }
  | { t: 'pushUnsubscribe'; endpoint: string }
  | { t: 'formSubmit'; id: string; values: Record<string, PropValue> }
  | { t: 'rowButton'; id: string; rowId: string; prop: string }
  | { t: 'pageUpload'; id: string; blockId: string; file: FileAttachment }
  | { t: 'unfurl'; url: string }
  | { t: 'pageAccess'; id: string }
  | { t: 'pageShare'; id: string; entries: PageShare[]; restricted: boolean }
  | { t: 'comment'; id: string; text: string; blockId?: string; parent?: string }
  | { t: 'commentResolve'; id: string; commentId: string; on: boolean }
  | { t: 'commentDelete'; id: string; commentId: string }
  | { t: 'suggest'; id: string; blockId: string; text: Rich[] }
  | { t: 'suggestResolve'; id: string; suggestionId: string; accept: boolean }
  | { t: 'pageRequestAccess'; id: string }
  | { t: 'pageHistory'; id: string; versionId?: string }
  | { t: 'pageRestoreVersion'; id: string; versionId: string }
  | { t: 'pageVerify'; id: string; days: number }
  | { t: 'pagePublish'; id: string; on: boolean; duplicate?: boolean; search?: boolean }
  | { t: 'teamspace'; op: 'create' | 'update' | 'delete' | 'join' | 'leave' | 'setMember' | 'removeMember'; id?: string; name?: string; icon?: string; description?: string; kind?: Teamspace['kind']; userId?: string; role?: 'owner' | 'member'; roles?: string[] }
  | { t: 'search'; q: string }
  // `tz`: minutes behind UTC, so that before: and after: mean the asker's days.
  | { t: 'messageSearch'; q: string; tz?: number }
  | { t: 'inboxRead'; id: string }
  | { t: 'inboxArchive'; id: string }
  | { t: 'calendarFeed' }
  | { t: 'pageUpdate'; id: string; patch: Partial<Pick<Page, 'title' | 'icon' | 'cover' | 'font' | 'smallText' | 'fullWidth' | 'locked'>> }
  | { t: 'pageMove'; id: string; parentId: string | null; shared?: boolean; teamspaceId?: string; after: string | null }
  | { t: 'pageTrash'; id: string }
  | { t: 'pageRestore'; id: string }
  | { t: 'pageDelete'; id: string }
  | { t: 'pageDuplicate'; id: string }
  | { t: 'pageFavorite'; id: string; on: boolean }
  | { t: 'pageGet'; id: string }
  | { t: 'pageClose'; id: string }
  // `keep`: nobody is there to settle a clash, so a line someone else changed meanwhile keeps both texts.
  | { t: 'blockOps'; id: string; ops: BlockOp[]; keep?: boolean }
  | { t: 'pagePresence'; id: string; cursor: string | null }
  // Connections: global, so they work on Home as well as in a workspace (docs/specs/2026-12-teams-connections-roles.md).
  | { t: 'peopleSearch'; q: string }
  | { t: 'connect'; userId: string }
  | { t: 'connectAnswer'; id: string; accept: boolean }
  | { t: 'connectWithdraw'; id: string }
  | { t: 'disconnect'; userId: string }
  | { t: 'block'; userId: string; on: boolean }
  | { t: 'setHandle'; handle: string }
  | { t: 'onboarded' }
  // Company roles.
  | { t: 'roleSave'; role: Pick<RoleDef, 'id' | 'name' | 'color' | 'permissions'> }
  | { t: 'roleDelete'; id: string }
  | { t: 'assignRole'; userId: string; roleId: string }
  | { t: 'transferOwnership'; userId: string }
  | { t: 'channelRoles'; channelId: string; roles: string[] };

export type ServerEvent =
  | { t: 'init'; snapshot: Snapshot }
  | { t: 'user'; user: User }
  | { t: 'presence'; online: string[] }
  | { t: 'channel'; channel: Channel }
  | { t: 'message'; message: Message }
  | { t: 'messageDeleted'; id: string }
  // The answer to each step of an import. `error` ends it.
  | { t: 'slackImported'; op: 'start' | 'messages' | 'finish'; added?: number; error?: string }
  | { t: 'messageAt'; id: string; channelId: string; threadId?: string; messages: Message[]; cursor: HistoryCursor | null; votes: Record<string, string[]> }
  | { t: 'thread'; messages: Message[]; votes: Record<string, string[]> }
  // null: it is gone, or this person may not see it (the two are not told apart).
  | { t: 'messagePeek'; id: string; message: Message | null }
  | { t: 'threads'; threads: { parent: Message; replies: Message[]; count: number; unread: number }[] }
  | { t: 'emoji'; emoji: CustomEmoji[] }
  | { t: 'voted'; id: string; options: string[] }
  | { t: 'canvas'; channelId: string; content: string }
  | { t: 'workflows'; list: Workflow[] }
  | { t: 'scheduled'; list: Scheduled[] }
  | { t: 'typing'; channelId: string; userId: string }
  | { t: 'huddles'; huddles: HuddleState[] }
  // Sent to each tab in a huddle when its membership changes; channelId null means this tab is out.
  // `ice` holds the relay servers, if any are set up (see server/ice.ts).
  // Every numbered change of this tab up to and including `n` has arrived.
  | { t: 'ack'; n: number }
  | { t: 'huddleCall'; channelId: string | null; self: string; peers: HuddlePeer[]; ice?: IceServer[] }
  | { t: 'huddleModerated'; channelId: string; action: 'mute' | 'disconnect'; byName: string }
  | { t: 'rtc'; from: string; signal: RtcSignal }
  | { t: 'saved'; saved: string[] }
  | { t: 'lists'; channelId: string; items: ListItem[] }
  | { t: 'sections'; sections: Section[] }
  | { t: 'groups'; groups: UserGroup[] }
  | { t: 'settings'; settings: Settings }
  | { t: 'termsAccepted'; version: number }
  | { t: 'prefs'; prefs: UserPrefs }
  // `cursor` is where to continue, or null when this page reached the start of the channel.
  | { t: 'history'; channelId: string; messages: Message[]; cursor: HistoryCursor | null; votes?: Record<string, string[]> }
  | { t: 'admin'; admin: AdminData }
  | { t: 'analytics'; data: Analytics }
  | { t: 'export'; data: unknown }
  | { t: 'workspaces'; mine: WorkspaceSummary[]; discover: WorkspaceSummary[] }
  // Sent instead of a workspace snapshot while a person is on their own Home, and again after each change.
  | { t: 'home'; items: HomeItem[]; name: string }
  | { t: 'workspaceCreated'; id: string }
  | { t: 'workspace'; workspace: Snapshot['workspace'] }
  | { t: 'starred'; list: string[] }
  | { t: 'pageNodes'; nodes: PageNode[]; gone: string[] }
  | { t: 'pageCreated'; id: string }
  | { t: 'pageBody'; id: string; page: PageMeta; level: PageLevel; blocks: Block[]; version: number; comments: PageComment[]; suggestions: Suggestion[] }
  | { t: 'pageMeta'; page: PageMeta }
  | { t: 'blockOps'; id: string; ops: BlockOp[]; version: number; by: string; ack?: boolean }
  | { t: 'blockConflict'; id: string; block: Block }
  | { t: 'pagePresence'; id: string; userId: string; cursor: string | null }
  | { t: 'pageRevoked'; id: string }
  | { t: 'pageFavorites'; list: string[] }
  | { t: 'dbData'; id: string; page: PageMeta; level: PageLevel; db: DbData; version: number }
  | { t: 'boardData'; id: string; page: PageMeta; level: PageLevel; board: BoardDoc; version: number; comments: PageComment[]; session: SessionView; now: number; ai: boolean; restored?: boolean }
  | { t: 'boardSession'; id: string; session: SessionView; now: number }
  // Who has the board open.
  | { t: 'boardHere'; id: string; people: { id: string; name: string }[] }
  // To someone who is followed: by whom. To followers: what they are looking at. To the others: come here.
  | { t: 'boardFollowers'; id: string; people: string[] }
  | { t: 'boardView'; id: string; userId: string; page: string; x: number; y: number; w: number; h: number }
  | { t: 'boardSummon'; id: string; userId: string; name: string }
  | { t: 'boardHistory'; id: string; versions: BoardVersion[]; preview?: { id: string; board: BoardDoc } }
  | { t: 'boardTasks'; id: string; dbId: string; count: number }
  | { t: 'boardAi'; id: string; req: string; answer?: AiAnswer; error?: string }
  | { t: 'boardDelta'; id: string; ops: BoardOp[]; by: string; version: number }
  | { t: 'boardCursor'; id: string; userId: string; name: string; page: string; x: number; y: number }
  | { t: 'dbDelta'; id: string; delta: DbDelta; by: string }
  | { t: 'myTasks'; rows: MyRowTask[] }
  | { t: 'groupDMOpened'; channelId: string }
  | { t: 'calendarLink'; token: string }
  | { t: 'comments'; id: string; comments: PageComment[] }
  | { t: 'suggestions'; id: string; suggestions: Suggestion[] }
  | { t: 'pageUploaded'; id: string; blockId: string; url: string; name: string }
  | { t: 'linkPreview'; url: string; preview: LinkPreview | null }
  | { t: 'pageAccess'; id: string; access: Page['access'] }
  | { t: 'pageHistory'; id: string; versions: PageVersion[]; preview?: { id: string; blocks: Block[] } }
  | { t: 'teamspaces'; list: Teamspace[] }
  | { t: 'inbox'; items: InboxItem[] }
  | { t: 'searchResults'; q: string; hits: SearchHit[] }
  | { t: 'messageResults'; q: string; hits: Message[] }
  | { t: 'calendarFeed'; items: CalendarItem[]; dbs: CalendarDb[] }
  // A database with dates changed: an open calendar asks for its feed again.
  | { t: 'calendarChanged'; dbId: string }
  // Lets this tab load pictures from elsewhere through the server (see src/pictures.ts).
  | { t: 'imageKey'; key: string }
  | { t: 'connections'; state: ConnectionsState }
  | { t: 'peopleResults'; q: string; people: PersonHit[] }
  // A new request, or one of yours accepted: for a toast.
  | { t: 'connectionNews'; kind: 'request' | 'accepted'; person: PersonHit }
  | { t: 'roles'; roles: RoleDef[]; myPermissions: Permission[] }
  | ({ t: 'pipelines' } & PipelineState)
  | { t: 'decisions'; decisions: Decision[] }
  | { t: 'pipelineNews'; kind: PipelineNewsKind; itemId: string; title: string; stage: string }
  | { t: 'error'; message: string; code?: 'auth-required' | 'invite-required' | 'no-workspace' | 'removed' | 'left' | 'domain' | 'unverified' | 'owner-pending' };

export interface Analytics {
  totalMessages: number;
  activeUsers7d: number;
  messagesByDay: { day: string; count: number }[];
  topChannels: { channelId: string; name: string; count: number }[];
  topPosters: { userId: string; name: string; count: number }[];
  filesShared: number;
  reactions: number;
}
