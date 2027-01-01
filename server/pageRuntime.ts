// The page events of one workspace: tree changes, opening a page, block edits. The decisions
// (who may do what, how ops merge) live in pages.ts; this file only wires them to sockets and storage.
// Databases (dbRuntime.ts) and sharing, comments, history, search and so on (collabRuntime.ts) plug into
// the same core.
import { randomUUID } from 'node:crypto';
import type { WebSocket } from 'ws';
import type { Block, ClientEvent, InboxItem, Page, PageLevel, PageMeta, PageNode, ServerEvent, PropValue, Teamspace } from '../src/types.ts';
import {
  MAX_OPS, MAX_OPS_BYTES, GENERAL, applyKeeping, applyOps, atLeast, canMove, cleanCover, cleanIcon, cleanTitle, cloneBlocks, getPage,
  MAX_PAGES, isTrashed, levelFor, newPage, nextOrder, nodeFor, orderAfter, parentFor, spaceAllows, subtree, visibleNodes, type PageBody, type Spaces,
} from './pages.ts';
import { table } from './guards.ts';
import type { PagesIndex } from './pageStore.ts';
import type { Core, Handler, PageDeps, Target } from './pageCore.ts';
import { createDbRuntime, titleOfRow } from './dbRuntime.ts';
import { createCollabRuntime, visibleSpaces } from './collabRuntime.ts';
import { createBoardRuntime } from './boardRuntime.ts';
import { forgetInSession } from '../src/boardSession.ts';
import { templateFor } from '../src/templates.ts';
import { withoutRole } from '../src/roles.ts';
import { rowById } from './databases.ts';

export type { PageDeps } from './pageCore.ts';

const PAGE_EVENTS = new Set<string>([
  'pageCreate', 'pageUpdate', 'pageMove', 'pageTrash', 'pageRestore', 'pageDelete', 'pageDuplicate',
  'pageFavorite', 'pageGet', 'pageClose', 'blockOps', 'pagePresence',
]);
const DENIED = 'You don’t have access to that page.';
const MAX_CACHED_BODIES = 200;
const MAX_DUPLICATE = 200;
const MAX_INBOX = 200;

// The default teamspace is not stored; every non-guest member is in it.
export const defaultSpace = (name: string): Teamspace => ({ id: GENERAL, name, icon: '🏢', description: 'Everyone in the workspace', kind: 'default', members: {} });

export function createPageRuntime(deps: PageDeps) {
  const { store, index } = deps;
  // These are looked up with ids that come from clients.
  index.pages = table(index.pages);
  index.favorites = table(index.favorites);
  index.teamspaces = table(index.teamspaces);
  index.inbox = table(index.inbox);
  const now = deps.now ?? Date.now;
  const newId = deps.newId ?? randomUUID;
  const bodies = new Map<string, PageBody>();
  const loading = new Map<string, Promise<PageBody>>();
  const dirty = new Set<string>();
  // Page id (or database row id) -> the tabs that have it open.
  const open = new Map<string, Set<WebSocket>>();
  let indexDirty = false;
  let timer: NodeJS.Timeout | undefined;

  // ---- Saving: the same debounce as the workspace document, per piece ----
  let waitingSince = 0;
  function schedule(ms = 250): void {
    clearTimeout(timer);
    waitingSince ||= Date.now();
    // While people keep typing it is written every 2 seconds.
    timer = setTimeout(() => void flush(), Math.max(0, Math.min(ms, waitingSince + Math.max(ms, 2000) - Date.now())));
  }
  async function flush(): Promise<void> {
    clearTimeout(timer);
    waitingSince = 0;
    let failed = false;
    if (indexDirty) {
      indexDirty = false;
      await store.saveIndex(index).catch((err) => {
        indexDirty = true;
        failed = true;
        console.error('pages index save failed:', err instanceof Error ? err.message : err);
      });
    }
    for (const id of [...dirty]) {
      dirty.delete(id);
      const body = bodies.get(id);
      if (!body) continue;
      await store.saveBody(body).catch((err) => {
        dirty.add(id);
        failed = true;
        console.error('page save failed:', err instanceof Error ? err.message : err);
      });
    }
    if (failed) schedule(5000);
  }
  const touchIndex = () => {
    indexDirty = true;
    schedule();
  };
  const touchBody = (id: string) => {
    dirty.add(id);
    schedule();
  };

  async function bodyOf(id: string): Promise<PageBody> {
    const cached = bodies.get(id);
    if (cached) return cached;
    let p = loading.get(id);
    if (!p) {
      p = store.loadBody(id).then((b) => {
        // Two loads of one page can overlap; the first to finish wins so everyone shares one copy.
        const have = bodies.get(id);
        if (have) return have;
        bodies.set(id, b);
        evict();
        return b;
      }).finally(() => loading.delete(id));
      loading.set(id, p);
    }
    return p;
  }
  // Keeps memory bounded: drop the oldest bodies nobody has open and nothing is waiting to save.
  function evict(): void {
    for (const id of bodies.keys()) {
      if (bodies.size <= MAX_CACHED_BODIES) return;
      if (dirty.has(id) || (open.get(id)?.size ?? 0) > 0) continue;
      bodies.delete(id);
    }
  }

  // ---- Helpers ----
  const spaces = (): Spaces => index.teamspaces;
  const metaOf = (page: Page, userId: string): PageMeta => {
    const { access: _access, ...meta } = page;
    return { ...meta, parentId: parentFor(index.pages, page, deps.who(userId), spaces()) };
  };
  const levelOf = (page: Page, userId: string): PageLevel => levelFor(index.pages, page, deps.who(userId), spaces());
  const sendUser = (userId: string, ev: ServerEvent) => {
    for (const [ws, uid] of deps.clients()) if (uid === userId) deps.send(ws, ev);
  };

  // The pages each connected person has been told about. Only those can vanish from their view; the id of any
  // other page is none of their business.
  const told = new Map<string, Set<string>>();
  function tell(userId: string, nodes: PageNode[]): void {
    const known = told.get(userId) ?? new Set();
    for (const n of nodes) known.add(n.id);
    told.set(userId, known);
  }
  const nodesFor = (userId: string): PageNode[] => {
    const nodes = visibleNodes(index.pages, deps.who(userId), spaces());
    tell(userId, nodes);
    return nodes;
  };

  // Tells each person what the given pages now look like to them, and what vanished from their view.
  function syncNodes(ids: string[]): void {
    const tabs = new Map<string, WebSocket[]>();
    for (const [ws, uid] of deps.clients()) tabs.set(uid, [...(tabs.get(uid) ?? []), ws]);
    for (const [uid, mine] of tabs) {
      const who = deps.who(uid);
      const nodes: PageNode[] = [];
      const lost: string[] = [];
      for (const id of ids) {
        const page = getPage(index.pages, id);
        const node = page ? nodeFor(index.pages, page, who, spaces()) : null;
        if (node) nodes.push(node);
        else lost.push(id);
      }
      tell(uid, nodes);
      const gone = lost.filter((id) => told.get(uid)!.delete(id));
      for (const ws of mine) {
        if (nodes.length || gone.length) deps.send(ws, { t: 'pageNodes', nodes, gone });
        for (const id of lost) revokeOpen(ws, id);
      }
    }
  }
  // Closes the page (and any of its rows) in one tab.
  function revokeOpen(ws: WebSocket, id: string): void {
    for (const [key, tabs] of open) {
      if ((key === id || key.startsWith(`${id}.`)) && tabs.delete(ws)) deps.send(ws, { t: 'pageRevoked', id: key });
    }
  }

  const denied = (ws: WebSocket) => deps.send(ws, { t: 'error', message: DENIED });

  // The page as `userId` may use it, or an error to the tab and null.
  function need(ws: WebSocket, userId: string, id: unknown, level: PageLevel, refuse = denied): Page | null {
    const page = getPage(index.pages, id);
    if (!page || !atLeast(levelOf(page, userId), level)) {
      refuse(ws);
      return null;
    }
    return page;
  }

  // Like `need`, and also understands a database row's id (`<database>.<row>`): the row inherits the database's level.
  async function target(ws: WebSocket, userId: string, id: unknown, level: PageLevel, refuse = denied): Promise<Target | null> {
    if (typeof id !== 'string') {
      refuse(ws);
      return null;
    }
    const dot = id.indexOf('.');
    if (dot < 0) {
      const page = need(ws, userId, id, level, refuse);
      return page ? { page, id: page.id, meta: metaOf(page, userId), level: levelOf(page, userId) } : null;
    }
    // Rows can be edited by people who may edit a database's content.
    const page = need(ws, userId, id.slice(0, dot), level === 'edit' ? 'edit-content' : level, refuse);
    if (!page || page.kind !== 'database') {
      if (page) refuse(ws);
      return null;
    }
    const db = (await bodyOf(page.id)).db;
    const row = db && rowById(db, id.slice(dot + 1));
    if (!row || row.trashedAt !== undefined) {
      refuse(ws);
      return null;
    }
    const meta: PageMeta = {
      ...metaOf(page, userId),
      id,
      parentId: page.id,
      kind: 'page',
      title: titleOfRow(db, row),
      icon: row.icon ?? '',
      createdBy: row.createdBy,
      createdAt: row.createdAt,
      editedBy: row.editedBy,
      editedAt: row.editedAt,
    };
    delete meta.publish;
    return { page, id, meta, level: levelOf(page, userId), row: { dbId: page.id } };
  }

  // Removes pages for good: open tabs are told, then the index entry, the cached body and the stored body go.
  function erase(ids: string[]): void {
    for (const id of ids) {
      const rowKeys = [...open.keys()].filter((k) => k.startsWith(`${id}.`));
      for (const key of [id, ...rowKeys]) {
        for (const ws of open.get(key) ?? []) deps.send(ws, { t: 'pageRevoked', id: key });
        open.delete(key);
      }
      // Rows of a database keep their own bodies; remove those too.
      const body = bodies.get(id);
      for (const r of body?.db?.rows ?? []) {
        bodies.delete(`${id}.${r.id}`);
        dirty.delete(`${id}.${r.id}`);
        void store.removeBody(`${id}.${r.id}`).catch(() => undefined);
      }
      // So do a whiteboard's versions.
      if (index.pages[id]?.kind === 'board') {
        bodies.delete(`${id}.versions`);
        dirty.delete(`${id}.versions`);
        void store.removeBody(`${id}.versions`).catch(() => undefined);
      }
      delete index.pages[id];
      bodies.delete(id);
      dirty.delete(id);
      void store.removeBody(id).catch((err) => console.error('page delete failed:', err instanceof Error ? err.message : err));
    }
  }

  const openTabs = (id: string): Set<WebSocket> => {
    let tabs = open.get(id);
    if (!tabs) {
      tabs = new Set();
      open.set(id, tabs);
    }
    return tabs;
  };
  // Only to tabs that may still see the page: roles, groups and teamspaces change while it is open.
  function broadcastToOpen(id: string, ev: ServerEvent | ((userId: string) => ServerEvent), except?: WebSocket): void {
    const tabs = open.get(id);
    if (!tabs?.size) return;
    const page = getPage(index.pages, id.split('.')[0]);
    const people = new Map(deps.clients());
    for (const ws of [...tabs]) {
      const uid = people.get(ws);
      if (!page || uid === undefined || levelOf(page, uid) === 'none') {
        tabs.delete(ws);
        deps.send(ws, { t: 'pageRevoked', id });
      } else if (ws !== except) deps.send(ws, typeof ev === 'function' ? ev(uid) : ev);
    }
  }

  function edited(page: Page, userId: string): void {
    page.editedAt = now();
    page.editedBy = userId;
  }

  // ---- Inbox ----
  const inboxFor = (userId: string): InboxItem[] => (index.inbox[userId] ?? []).filter((i) => !i.archived);
  function notify(userId: string, item: Omit<InboxItem, 'id' | 'at'>): void {
    const who = deps.who(userId);
    if (!who || who.inactive || who.bot || (userId === item.by && item.kind !== 'reminder')) return;
    // A person only hears about pages they can open. A notice without a page is about a teamspace they were added to.
    const page = getPage(index.pages, item.pageId.split('.')[0]);
    if (item.pageId && (!page || levelOf(page, userId) === 'none')) return;
    const list = index.inbox[userId] ?? [];
    list.push({ ...item, id: newId(), at: now() });
    index.inbox[userId] = list.slice(-MAX_INBOX);
    touchIndex();
    sendUser(userId, { t: 'inbox', items: inboxFor(userId) });
  }

  // The collaboration module watches edits (for page history and mentions) through these.
  const hooks: Core['hooks'] = { beforeEdit: () => undefined, afterEdit: () => undefined, closed: () => undefined, addRows: async () => 'Databases aren’t available.' };
  const core: Core = {
    deps, index, now, newId, spaces, levelOf, need, target, bodyOf, touchBody, touchIndex, metaOf, sendUser, syncNodes,
    broadcastToOpen, openTabs, edited, notify, erase, denied, hooks,
  };
  const dbRt = createDbRuntime(core);
  const extras: Handler[] = [dbRt, createCollabRuntime(core), createBoardRuntime(core)];

  // ---- Events ----
  async function handle(ws: WebSocket, userId: string, ev: ClientEvent): Promise<boolean> {
    if (!PAGE_EVENTS.has(ev.t)) {
      for (const h of extras) if (await h(ws, userId, ev)) return true;
      return false;
    }
    const who = deps.who(userId);
    if (!who) return true;

    switch (ev.t) {
      case 'pageCreate': {
        const tpl = typeof ev.template === 'string' ? templateFor(ev.template, newId) : null;
        const made = newPage(index.pages, {
          parentId: typeof ev.parentId === 'string' ? ev.parentId : null,
          shared: ev.shared === true,
          teamspaceId: placeIn(ev.teamspaceId),
          title: ev.title ?? tpl?.title,
          icon: cleanIcon(ev.icon ?? tpl?.icon),
          source: ev.source,
        }, who, newId(), now(), spaces());
        if (typeof made === 'string') {
          deps.send(ws, { t: 'error', message: made });
          return true;
        }
        index.pages[made.id] = made;
        if (tpl) {
          bodies.set(made.id, { id: made.id, version: 1, blocks: tpl.blocks });
          touchBody(made.id);
        }
        touchIndex();
        syncNodes([made.id]);
        deps.send(ws, { t: 'pageCreated', id: made.id });
        return true;
      }
      case 'pageUpdate': {
        const page = need(ws, userId, ev.id, 'edit');
        if (!page || !ev.patch || typeof ev.patch !== 'object') return true;
        const p = ev.patch;
        // A locked page changes only by unlocking it, and that needs full access.
        const lockOnly = Object.keys(p).length === 1 && 'locked' in p;
        if ((page.locked && !lockOnly) || ('locked' in p && !atLeast(levelOf(page, userId), 'full'))) {
          deps.send(ws, { t: 'error', message: page.locked ? 'This page is locked.' : DENIED });
          return true;
        }
        if (typeof p.title === 'string') page.title = cleanTitle(p.title);
        if (typeof p.icon === 'string') page.icon = cleanIcon(p.icon);
        if (typeof p.cover === 'string') page.cover = cleanCover(p.cover);
        if (p.font === 'default' || p.font === 'serif' || p.font === 'mono') page.font = p.font;
        if (typeof p.smallText === 'boolean') page.smallText = p.smallText;
        if (typeof p.fullWidth === 'boolean') page.fullWidth = p.fullWidth;
        if (typeof p.locked === 'boolean') page.locked = p.locked;
        edited(page, userId);
        touchIndex();
        syncNodes([page.id]);
        broadcastToOpen(page.id, (uid) => ({ t: 'pageMeta', page: metaOf(page, uid) }));
        return true;
      }
      case 'pageMove': {
        const page = need(ws, userId, ev.id, 'full');
        if (!page) return true;
        const parentId = typeof ev.parentId === 'string' ? ev.parentId : null;
        const target = parentId ? need(ws, userId, parentId, 'edit') : null;
        if (parentId && !target) return true;
        if (target?.locked || !canMove(index.pages, page.id, parentId) || (!parentId && who.role === 'guest')) {
          deps.send(ws, { t: 'error', message: 'You can’t move the page there.' });
          return true;
        }
        const teamspaceId = parentId ? null : placeIn(typeof ev.teamspaceId === 'string' ? ev.teamspaceId : undefined) ?? (ev.shared === true ? GENERAL : null);
        if (teamspaceId && teamspaceId !== GENERAL && !spaceAllows(spaces(), teamspaceId, who)) {
          deps.send(ws, { t: 'error', message: 'You can’t move pages into that teamspace.' });
          return true;
        }
        page.order = orderAfter(index.pages, parentId, teamspaceId, typeof ev.after === 'string' ? ev.after : null, page.id);
        page.parentId = parentId;
        page.teamspaceId = teamspaceId;
        edited(page, userId);
        touchIndex();
        syncNodes(subtree(index.pages, page.id));
        return true;
      }
      case 'pageTrash':
      case 'pageRestore': {
        const page = need(ws, userId, ev.id, 'edit');
        if (!page) return true;
        const trash = ev.t === 'pageTrash';
        if (trash === (page.trashedAt !== undefined)) return true;
        if (trash) page.trashedAt = now();
        else delete page.trashedAt;
        edited(page, userId);
        touchIndex();
        syncNodes(subtree(index.pages, page.id));
        deps.audit(userId, trash ? 'page.trash' : 'page.restore', page.title || 'Untitled');
        return true;
      }
      case 'pageDelete': {
        const page = need(ws, userId, ev.id, 'edit');
        if (!page) return true;
        if (page.trashedAt === undefined) {
          deps.send(ws, { t: 'error', message: 'Move the page to the trash before deleting it for good.' });
          return true;
        }
        const ids = subtree(index.pages, page.id);
        // Rows of a database being erased need the body in memory to find their own bodies.
        for (const id of ids) if (index.pages[id]?.kind === 'database') await bodyOf(id);
        erase(ids);
        for (const [uid, list] of Object.entries(index.favorites)) index.favorites[uid] = list.filter((f) => !ids.includes(f));
        touchIndex();
        syncNodes(ids);
        deps.audit(userId, 'page.delete', `${page.title || 'Untitled'} (${ids.length} pages)`);
        return true;
      }
      case 'pageDuplicate': {
        const page = need(ws, userId, ev.id, 'view');
        if (!page || page.trashedAt !== undefined) return true;
        const ids = subtree(index.pages, page.id);
        if (ids.length > MAX_DUPLICATE) {
          deps.send(ws, { t: 'error', message: `That page has too many sub-pages to duplicate at once (limit ${MAX_DUPLICATE}).` });
          return true;
        }
        if (Object.keys(index.pages).length + ids.length > MAX_PAGES) {
          deps.send(ws, { t: 'error', message: 'This workspace has reached its page limit.' });
          return true;
        }
        // Next to the original when the person may edit there, otherwise as a private page of their own.
        const parent = page.parentId ? getPage(index.pages, page.parentId) : undefined;
        const sameSpot = parent ? atLeast(levelOf(parent, userId), 'edit') : page.teamspaceId !== null && atLeast(levelOf(page, userId), 'edit') && who.role !== 'guest' && (page.teamspaceId === GENERAL || spaceAllows(spaces(), page.teamspaceId, who));
        const made = new Map<string, string>();
        for (const id of ids) made.set(id, newId());
        const t = now();
        for (const id of ids) {
          const src = index.pages[id];
          if (levelOf(src, userId) === 'none') continue;
          const root = id === page.id;
          const copy: Page = {
            ...src,
            id: made.get(id)!,
            parentId: root ? (sameSpot ? page.parentId : null) : made.get(src.parentId ?? '') ?? null,
            teamspaceId: root ? (sameSpot ? page.teamspaceId : null) : null,
            title: root ? cleanTitle(`${src.title || 'Untitled'} (copy)`) : src.title,
            order: root ? nextOrder(index.pages, sameSpot ? page.parentId : null, sameSpot ? page.teamspaceId : null) : src.order,
            createdBy: userId,
            createdAt: t,
            editedBy: userId,
            editedAt: t,
            locked: false,
            access: { entries: [] },
          };
          delete copy.trashedAt;
          delete copy.publish;
          delete copy.formLink;
          delete copy.verified;
          index.pages[copy.id] = copy;
          const body = await bodyOf(id);
          const next: PageBody = { id: copy.id, version: 1, blocks: cloneBlocks(body.blocks, newId) };
          if (body.board) {
            next.board = structuredClone(body.board);
            // Databases under the board are copied with it: the copy shows its own.
            for (const p of next.board.pages) for (const s of Object.values(p.shapes)) if (s.ref) s.ref = made.get(s.ref) ?? s.ref;
          }
          if (body.db) {
            // Rows are copied with new ids; relations to other databases are kept as they were.
            next.db = structuredClone(body.db);
            // A copy doesn't repeat until someone sets it up again: the rule belongs to the original's author.
            for (const tpl of next.db.templates) delete tpl.repeat;
            // Relations to itself (sub-items among them) point at the copy, row ids included.
            const selfProps = next.db.props.filter((p) => p.relation?.dbId === id);
            for (const p of selfProps) p.relation!.dbId = copy.id;
            const rowIds = new Map<string, string>();
            for (const r of next.db.rows) {
              const old = r.id;
              r.id = newId();
              rowIds.set(old, r.id);
              const rb = await bodyOf(`${id}.${old}`);
              if (rb.blocks.length) {
                bodies.set(`${copy.id}.${r.id}`, { id: `${copy.id}.${r.id}`, version: 1, blocks: cloneBlocks(rb.blocks, newId) });
                touchBody(`${copy.id}.${r.id}`);
              }
            }
            for (const r of next.db.rows) {
              for (const p of selfProps) {
                const v = r.props[p.id];
                if (Array.isArray(v)) r.props[p.id] = (v as string[]).map((x) => rowIds.get(x)).filter((x): x is string => !!x);
              }
            }
          }
          bodies.set(copy.id, next);
          touchBody(copy.id);
        }
        touchIndex();
        syncNodes([...made.values()]);
        deps.send(ws, { t: 'pageCreated', id: made.get(page.id)! });
        return true;
      }
      case 'pageFavorite': {
        const page = need(ws, userId, ev.id, 'view');
        if (!page) return true;
        const list = (index.favorites[userId] ?? []).filter((id) => id !== page.id);
        if (ev.on === true) list.push(page.id);
        index.favorites[userId] = list.slice(-100);
        touchIndex();
        sendUser(userId, { t: 'pageFavorites', list: favoritesFor(userId) });
        return true;
      }
      case 'pageGet': {
        // Told to the page itself, which then offers to ask for access. The same whether or not the page exists.
        const refuse = typeof ev.id === 'string' ? () => deps.send(ws, { t: 'pageRevoked', id: ev.id }) : denied;
        const t = await target(ws, userId, ev.id, 'view', refuse);
        if (!t) return true;
        const body = await bodyOf(t.id);
        // Access may have changed while the body loaded.
        const level = levelOf(t.page, userId);
        if (level === 'none') {
          refuse(ws);
          return true;
        }
        openTabs(t.id).add(ws);
        const comments = (body.comments ?? []).slice(-500);
        deps.send(ws, { t: 'pageBody', id: t.id, page: t.meta, level, blocks: body.blocks, version: body.version, comments, suggestions: body.suggestions ?? [] });
        return true;
      }
      case 'pageClose': {
        if (typeof ev.id === 'string') open.get(ev.id)?.delete(ws);
        return true;
      }
      case 'blockOps': {
        const t = await target(ws, userId, ev.id, 'edit');
        if (!t) return true;
        const page = t.page;
        if (page.locked || page.trashedAt !== undefined) {
          deps.send(ws, { t: 'error', message: page.locked ? 'This page is locked.' : 'This page is in the trash.' });
          return true;
        }
        if (!Array.isArray(ev.ops) || ev.ops.length === 0 || ev.ops.length > MAX_OPS || JSON.stringify(ev.ops).length > MAX_OPS_BYTES) {
          deps.send(ws, { t: 'error', message: 'That edit was too large to save.' });
          return true;
        }
        const body = await bodyOf(t.id);
        if (levelOf(page, userId) === 'none' || page.locked || page.trashedAt !== undefined) return true;
        // History keeps the text from before this edit if the last snapshot is old.
        hooks.beforeEdit(page, body, userId);
        const res = ev.keep === true ? applyKeeping(body, ev.ops, (b) => ({ id: newId(), type: b.type, text: b.text, children: [], rev: 1 })) : applyOps(body, ev.ops);
        if (res.applied.length) {
          if (t.row) {
            const dbBody = await bodyOf(t.row.dbId);
            const row = dbBody.db && rowById(dbBody.db, t.id.split('.')[1]);
            if (row) {
              row.editedAt = now();
              row.editedBy = userId;
              touchBody(t.row.dbId);
            }
          } else {
            edited(page, userId);
            touchIndex();
          }
          touchBody(t.id);
          broadcastToOpen(t.id, { t: 'blockOps', id: t.id, ops: res.applied, version: body.version, by: userId }, ws);
          // The sender already has these edits; its copy only needs the revisions and version the server chose.
          deps.send(ws, { t: 'blockOps', id: t.id, ops: res.applied, version: body.version, by: userId, ack: true });
          hooks.afterEdit(page, t.id, body, userId, res.applied);
        }
        for (const block of res.conflicts) deps.send(ws, { t: 'blockConflict', id: t.id, block });
        if (res.rejected) deps.send(ws, { t: 'error', message: `${res.rejected} change${res.rejected === 1 ? ' was' : 's were'} not saved.` });
        return true;
      }
      case 'pagePresence': {
        const key = typeof ev.id === 'string' ? ev.id : '';
        if (!open.get(key)?.has(ws)) return true;
        const cursor = typeof ev.cursor === 'string' && ev.cursor.length <= 64 ? ev.cursor : null;
        broadcastToOpen(key, { t: 'pagePresence', id: key, userId, cursor }, ws);
        return true;
      }
    }
    return true;
  }

  // A teamspace id from the client, or null when none was asked for (or it does not exist).
  function placeIn(id: unknown): string | undefined {
    if (typeof id !== 'string') return undefined;
    return id === GENERAL || Object.hasOwn(index.teamspaces, id) ? id : undefined;
  }

  function favoritesFor(userId: string): string[] {
    const who = deps.who(userId);
    return (index.favorites[userId] ?? []).filter((id) => {
      const page = getPage(index.pages, id);
      return !!page && nodeFor(index.pages, page, who, spaces()) !== null;
    });
  }

  // A tab went away.
  function drop(ws: WebSocket): void {
    const had = [...open].filter(([, tabs]) => tabs.delete(ws)).map(([id]) => id);
    if (had.length) hooks.closed(ws, had);
    const people = new Map(deps.clients());
    const userId = people.get(ws);
    people.delete(ws);
    if (userId !== undefined && ![...people.values()].includes(userId)) told.delete(userId);
  }

  async function forgetOnBoard(id: string, userId: string, ghost: string): Promise<void> {
    const body = await bodyOf(id);
    if (body.session) {
      forgetInSession(body.session, userId, ghost);
      touchBody(id);
    }
    if (body.keptAt === undefined) return;
    const old = await bodyOf(`${id}.versions`);
    for (const v of old.boards ?? []) if (v.by === userId) v.by = ghost;
    touchBody(old.id);
  }

  // Erases what a deleted account owned: its private pages go, its other pages stay credited to `ghost`.
  function forget(userId: string, ghost: string): void {
    const doomed = Object.values(index.pages).filter((p) => p.createdBy === userId && p.parentId === null && p.teamspaceId === null);
    const ids = new Set(doomed.flatMap((p) => subtree(index.pages, p.id)));
    erase([...ids]);
    for (const page of Object.values(index.pages)) {
      if (page.createdBy === userId) page.createdBy = ghost;
      if (page.editedBy === userId) page.editedBy = ghost;
      page.access.entries = page.access.entries.filter((e) => !(e.who.kind === 'user' && e.who.id === userId));
    }
    for (const page of Object.values(index.pages)) {
      if (page.kind === 'board') void forgetOnBoard(page.id, userId, ghost).catch((err: Error) => console.error('forgetting someone on a board failed:', err.message));
    }
    for (const space of Object.values(index.teamspaces)) delete space.members[userId];
    delete index.favorites[userId];
    delete index.inbox[userId];
    touchIndex();
    syncNodes([...ids]);
  }

  // Reminders fire when their time comes; checked twice a minute.
  const tick = setInterval(() => {
    // Repeating row templates make their rows on the same clock (server/dbRuntime.ts).
    void dbRt.runRepeats().catch((err: Error) => console.error('repeating rows failed:', err.message));
    const due = index.reminders.filter((r) => r.at <= now());
    if (!due.length) return;
    index.reminders = index.reminders.filter((r) => r.at > now());
    touchIndex();
    for (const r of due) notify(r.userId, { kind: 'reminder', pageId: r.pageId, by: r.userId, text: r.text });
  }, 30_000);
  tick.unref();

  // The page behind a public link. Trashing a page takes everything under it off the web too.
  const publishedPage = (token: string): Page | null => {
    const page = Object.values(index.pages).find((p) => p.publish?.token === token);
    return page && !isTrashed(index.pages, page) ? page : null;
  };

  return {
    stop: () => clearInterval(tick),
    // For tests: run the repeating templates now instead of waiting for the clock.
    runRepeats: () => dbRt.runRepeats(),
    publicForm: (token: string) => dbRt.publicForm(token),
    calendarByLink: (token: string) => dbRt.calendarByLink(token),
    submitPublicForm: (token: string, values: Record<string, PropValue>) => dbRt.submitPublicForm(token, values),
    handle,
    flush,
    drop,
    forget,
    nodesFor,
    favoritesFor,
    inboxFor,
    teamspacesFor: (userId: string): Teamspace[] => visibleSpaces(core, userId),
    // Whether someone is on a space's team (pipelines, src/pipelines.ts): its members, or for the default space
    // everyone who isn't a guest.
    onSpace: (spaceId: string, userId: string): boolean => {
      const who = core.deps.who(userId);
      if (!who || who.inactive) return false;
      if (spaceId === GENERAL) return who.role !== 'guest';
      const s = Object.hasOwn(index.teamspaces, spaceId) ? index.teamspaces[spaceId] : undefined;
      return !!s && Object.hasOwn(s.members, userId);
    },
    // A company role was deleted: teamspaces stop naming it (and open up again if it was the only one).
    dropRole: (roleId: string): void => {
      let changed = false;
      for (const s of Object.values(index.teamspaces)) {
        if (!s.roles?.includes(roleId)) continue;
        s.roles = withoutRole(s.roles, roleId);
        changed = true;
      }
      if (changed) core.touchIndex();
    },
    // A person's role or membership changed: what they may see did too.
    resync: (userId: string): void => {
      const nodes = nodesFor(userId);
      const seen = new Set(nodes.map((n) => n.id));
      const known = told.get(userId)!;
      const gone = [...known].filter((id) => !seen.has(id));
      for (const id of gone) known.delete(id);
      sendUser(userId, { t: 'pageNodes', nodes, gone });
      for (const [ws, uid] of deps.clients()) {
        if (uid !== userId) continue;
        for (const [key, tabs] of open) if (!seen.has(key.split('.')[0]) && tabs.delete(ws)) deps.send(ws, { t: 'pageRevoked', id: key });
      }
    },
    // The pages an admin's export holds (server/exportData.ts): the ones they can open, so other people's
    // private pages stay out, as they do in the app. With each, its body and every database row's own body
    // (rows with no content of their own are left out). Loads through the cache, so unsaved edits are included.
    exportFor: async (userId: string): Promise<{ index: PagesIndex; bodies: Record<string, PageBody> }> => {
      const pages = Object.fromEntries(Object.entries(index.pages).filter(([, p]) => levelOf(p, userId) !== 'none'));
      const out: Record<string, PageBody> = {};
      for (const id of Object.keys(pages)) {
        const body = await bodyOf(id).catch(() => null);
        if (!body) continue;
        out[id] = body;
        for (const row of body.db?.rows ?? []) {
          const rb = await bodyOf(`${id}.${row.id}`).catch(() => null);
          if (rb?.blocks.length) out[`${id}.${row.id}`] = rb;
        }
      }
      return { index: { ...index, pages }, bodies: out };
    },
    // Whether a link still works. Cheap: it reads the index only.
    isPublished: (token: string): boolean => !!publishedPage(token),
    // For a signed-out reader of a published page.
    published: async (token: string): Promise<{ page: Page; blocks: Block[]; db?: PageBody['db'] } | null> => {
      const page = publishedPage(token);
      if (!page) return null;
      const body = await bodyOf(page.id);
      return { page, blocks: body.blocks, db: body.db };
    },
    core,
  };
}

export type PageRuntime = ReturnType<typeof createPageRuntime>;
