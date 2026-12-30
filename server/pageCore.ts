// What the page runtime shares with the database and collaboration modules: the index, the body
// cache, who may do what, and the ways to tell people about a change. Types only.
import type { WebSocket } from 'ws';
import type { BlockOp, ClientEvent, FileAttachment, InboxItem, LinkPreview, Page, PageLevel, PageMeta, ServerEvent } from '../src/types.ts';
import type { PageBody, Spaces, Who } from './pages.ts';
import type { BoardAi } from './boardAi.ts';
import type { PageStore, PagesIndex } from './pageStore.ts';

export interface PageDeps {
  store: PageStore;
  index: PagesIndex;
  workspaceId: string;
  // Every open tab and the person behind it.
  clients: () => Iterable<[WebSocket, string]>;
  who: (userId: string) => Who | undefined;
  // People who can be named in a share or a mention: id -> display name.
  people: () => Record<string, string>;
  // Stores an upload and returns it with a public url (absent when there is no file storage).
  offload?: (file: FileAttachment) => Promise<FileAttachment>;
  unfurl?: (url: string) => Promise<LinkPreview | null>;
  // Information barriers: may these two people be connected through a page?
  barred?: (a: string, b: string) => boolean;
  groupMembers?: (groupId: string) => string[];
  send: (ws: WebSocket, ev: ServerEvent) => void;
  audit: (actor: string, action: string, detail: string) => void;
  // Whether a company role with this id exists, for limiting a teamspace to some roles.
  roleExists?: (id: string) => boolean;
  // Relay AI on whiteboards (absent without a key for it).
  ai?: BoardAi;
  now?: () => number;
  newId?: () => string;
}

// A page the person asked for. For a database row, `page` is the database page and `row` is set.
export interface Target {
  page: Page;
  // The id the body is stored under (the page id, or `<database>.<row>`).
  id: string;
  meta: PageMeta;
  level: PageLevel;
  row?: { dbId: string };
}

export interface Core {
  deps: PageDeps;
  index: PagesIndex;
  now: () => number;
  newId: () => string;
  spaces: () => Spaces;
  levelOf: (page: Page, userId: string) => PageLevel;
  need: (ws: WebSocket, userId: string, id: unknown, level: PageLevel) => Page | null;
  // Like `need`, but also understands database row ids.
  target: (ws: WebSocket, userId: string, id: unknown, level: PageLevel) => Promise<Target | null>;
  bodyOf: (id: string) => Promise<PageBody>;
  touchBody: (id: string) => void;
  touchIndex: () => void;
  // As this person may see it.
  metaOf: (page: Page, userId: string) => PageMeta;
  sendUser: (userId: string, ev: ServerEvent) => void;
  syncNodes: (ids: string[]) => void;
  broadcastToOpen: (id: string, ev: ServerEvent | ((userId: string) => ServerEvent), except?: WebSocket) => void;
  openTabs: (id: string) => Set<WebSocket>;
  edited: (page: Page, userId: string) => void;
  notify: (userId: string, item: Omit<InboxItem, 'id' | 'at'>) => void;
  erase: (ids: string[]) => void;
  denied: (ws: WebSocket) => void;
  hooks: {
    // Just before a batch of block ops is applied.
    beforeEdit: (page: Page, body: PageBody, userId: string) => void;
    // After ops took effect (`id` is the page or row id the body belongs to).
    afterEdit: (page: Page, id: string, body: PageBody, userId: string, ops: BlockOp[]) => void;
    // A tab went away, with these pages open.
    closed: (ws: WebSocket, ids: string[]) => void;
    // Adds rows to a database in someone's name. The new rows' ids, or a sentence saying why not.
    addRows: (userId: string, dbId: string, rows: { title: string; priority?: string }[]) => Promise<string[] | string>;
  };
}

export type Handler = (ws: WebSocket, userId: string, ev: ClientEvent) => Promise<boolean>;
