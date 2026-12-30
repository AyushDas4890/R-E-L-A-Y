// Whiteboard events: making a whiteboard page, opening it, changing it with ops (src/whiteboard.ts), showing who else
// is there, where they point and what they look at, the session around the shapes (src/boardSession.ts), earlier
// versions, notes turned into tasks, and Relay AI. Access is the page's: view to open, comment to take part in votes
// and reactions, edit to change.
import type { WebSocket } from 'ws';
import type { ClientEvent, Page } from '../src/types.ts';
import { applyOps, BOARD_LIMITS, cleanBoard, emptyBoard, okId, type BoardDoc } from '../src/whiteboard.ts';
import { applySession, emptySession, sessionFor } from '../src/boardSession.ts';
import { presetDb } from './databases.ts';
import { GENERAL, atLeast, cleanIcon, getPage, newPage, type PageBody } from './pages.ts';
import type { Core, Handler } from './pageCore.ts';

const BOARD_EVENTS = new Set<string>(['boardCreate', 'boardGet', 'boardClose', 'boardOps', 'boardCursor', 'boardSession', 'boardFollow', 'boardView', 'boardSummon', 'boardHistory', 'boardKeep', 'boardRestore', 'boardTasks', 'boardAi']);
const VERSIONS = { count: 25, bytes: 2_000_000, everyMs: 10 * 60_000 } as const;
const MAX_TASKS = 100;

interface Open { page: Page; body: PageBody; board: BoardDoc }

export function createBoardRuntime(core: Core): Handler {
  const { index } = core;
  const cleaned = new WeakSet<PageBody>();
  // Tabs that follow someone, and on which board.
  const following = new Map<WebSocket, { board: string; leader: string }>();

  const tabsOf = (userId: string, board: string): WebSocket[] => [...core.deps.clients()].filter(([ws, uid]) => uid === userId && core.openTabs(board).has(ws)).map(([ws]) => ws);
  const nameOf = (userId: string): string => core.deps.people()[userId] ?? 'Someone';

  function sayWhoIsHere(id: string): void {
    const open = core.openTabs(id);
    const ids = new Set([...core.deps.clients()].filter(([ws]) => open.has(ws)).map(([, uid]) => uid));
    core.broadcastToOpen(id, { t: 'boardHere', id, people: [...ids].map((uid) => ({ id: uid, name: nameOf(uid) })) });
  }
  // Someone who is followed shares what they look at, so they are told when that starts and ends.
  function tellLeader(board: string, leader: string): void {
    const clients = new Map(core.deps.clients());
    const people = new Set([...following].filter(([, f]) => f.board === board && f.leader === leader).map(([ws]) => clients.get(ws)).filter((x): x is string => !!x));
    for (const ws of tabsOf(leader, board)) core.deps.send(ws, { t: 'boardFollowers', id: board, people: [...people] });
  }
  function unfollow(ws: WebSocket): void {
    const f = following.get(ws);
    if (!f) return;
    following.delete(ws);
    tellLeader(f.board, f.leader);
  }
  core.hooks.closed = (ws, ids) => {
    unfollow(ws);
    for (const id of ids) if (getPage(index.pages, id)?.kind === 'board') sayWhoIsHere(id);
  };

  // Keeps a board as it was. Over the limits, the oldest go first, those kept by name last.
  const versionsOf = (id: string): Promise<PageBody> => core.bodyOf(`${id}.versions`);
  function keep(old: PageBody, o: Open, board: BoardDoc, by: string, name?: string): boolean {
    o.body.keptAt = core.now();
    const size = JSON.stringify(board).length;
    if (size > VERSIONS.bytes) return false;
    const list = old.boards ?? (old.boards = []);
    list.push({ id: core.newId(), at: core.now(), by, size, board, ...(name ? { name } : {}) });
    while (list.length > VERSIONS.count || list.reduce((n, v) => n + v.size, 0) > VERSIONS.bytes) {
      const unnamed = list.findIndex((v) => !v.name);
      list.splice(unnamed >= 0 && unnamed < list.length - 1 ? unnamed : 0, 1);
    }
    core.touchBody(old.id);
    return true;
  }
  const versionDue = (body: PageBody, board: BoardDoc): boolean => core.now() - (body.keptAt ?? 0) >= VERSIONS.everyMs && board.pages.some((p) => Object.keys(p.shapes).length > 0);

  const boardData = (o: Open, userId: string, restored = false) => ({
    t: 'boardData' as const, id: o.page.id, page: core.metaOf(o.page, userId), level: core.levelOf(o.page, userId), board: o.board, version: o.body.version,
    comments: (o.body.comments ?? []).slice(-500), session: sessionFor(o.body.session, userId), now: core.now(), ai: !!core.deps.ai, ...(restored ? { restored: true } : {}),
  });
  const changed = (o: Open, userId: string): void => {
    o.body.version += 1;
    core.edited(o.page, userId);
    core.touchBody(o.page.id);
    core.touchIndex();
  };
  // For changes to the board itself: not while it is locked.
  const unlocked = (ws: WebSocket, page: Page): boolean => {
    if (page.locked) core.deps.send(ws, { t: 'error', message: 'This whiteboard is locked.' });
    return !page.locked;
  };

  async function openBoard(ws: WebSocket, userId: string, id: unknown, level: 'view' | 'comment' | 'edit'): Promise<Open | null> {
    const page = core.need(ws, userId, id, level);
    if (!page) return null;
    if (page.kind !== 'board') {
      core.denied(ws);
      return null;
    }
    if (level === 'edit' && page.trashedAt !== undefined) {
      core.deps.send(ws, { t: 'error', message: 'This whiteboard is in the trash.' });
      return null;
    }
    const body = await core.bodyOf(page.id);
    // Stored boards are cleaned once, when first loaded.
    if (!body.board) body.board = emptyBoard(core.newId());
    else if (!cleaned.has(body)) body.board = cleanBoard(body.board);
    cleaned.add(body);
    // Access may have changed while the body loaded.
    if (!atLeast(core.levelOf(page, userId), level)) {
      core.denied(ws);
      return null;
    }
    return { page, body, board: body.board };
  }

  return async (ws, userId, ev: ClientEvent) => {
    if (!BOARD_EVENTS.has(ev.t)) return false;
    const who = core.deps.who(userId);
    if (!who) return true;

    switch (ev.t) {
      case 'boardCreate': {
        const parentId = typeof ev.parentId === 'string' ? ev.parentId : null;
        const space = typeof ev.teamspaceId === 'string' && (ev.teamspaceId === GENERAL || Object.hasOwn(index.teamspaces, ev.teamspaceId)) ? ev.teamspaceId : undefined;
        const made = newPage(index.pages, { parentId, shared: ev.shared === true, teamspaceId: space, title: ev.title ?? 'Untitled whiteboard', icon: cleanIcon(ev.icon), kind: 'board' }, who, core.newId(), core.now(), core.spaces());
        if (typeof made === 'string') {
          core.deps.send(ws, { t: 'error', message: made });
          return true;
        }
        index.pages[made.id] = made;
        const body = await core.bodyOf(made.id);
        body.board = emptyBoard(core.newId());
        body.version += 1;
        core.touchBody(made.id);
        core.touchIndex();
        core.syncNodes([made.id]);
        core.deps.send(ws, { t: 'pageCreated', id: made.id });
        return true;
      }
      case 'boardGet': {
        const o = await openBoard(ws, userId, ev.id, 'view');
        if (!o) return true;
        core.openTabs(o.page.id).add(ws);
        core.deps.send(ws, boardData(o, userId));
        sayWhoIsHere(o.page.id);
        // Back after a dropped connection, or in another tab: whoever follows them still does.
        if ([...following.values()].some((f) => f.board === o.page.id && f.leader === userId)) tellLeader(o.page.id, userId);
        return true;
      }
      case 'boardClose': {
        if (typeof ev.id !== 'string' || !core.openTabs(ev.id).delete(ws)) return true;
        unfollow(ws);
        sayWhoIsHere(ev.id);
        return true;
      }
      case 'boardOps': {
        if (!Array.isArray(ev.ops) || ev.ops.length === 0 || ev.ops.length > BOARD_LIMITS.opsPerBatch) return true;
        const o = await openBoard(ws, userId, ev.id, 'edit');
        if (!o || !unlocked(ws, o.page)) return true;
        const was = versionDue(o.body, o.board) ? { board: structuredClone(o.board), by: o.page.editedBy } : null;
        const done = applyOps(o.board, ev.ops);
        if (!done.length) return true;
        // Said before the versions are loaded, so that a second change in the meantime doesn't keep another.
        if (was) o.body.keptAt = core.now();
        changed(o, userId);
        // The sender already shows its own change; sending it back could undo a newer one of theirs.
        core.broadcastToOpen(o.page.id, { t: 'boardDelta', id: o.page.id, ops: done, by: userId, version: o.body.version }, ws);
        if (was) keep(await versionsOf(o.page.id), o, was.board, was.by);
        return true;
      }
      case 'boardCursor': {
        // Only to people who have the board open, and only from someone who has it open too.
        if (typeof ev.id !== 'string' || !core.openTabs(ev.id).has(ws) || !okId(ev.page)) return true;
        const x = Number(ev.x);
        const y = Number(ev.y);
        if (!Number.isFinite(x) || !Number.isFinite(y)) return true;
        const name = nameOf(userId);
        core.broadcastToOpen(ev.id, { t: 'boardCursor', id: ev.id, userId, name, page: ev.page, x: Math.round(x), y: Math.round(y) }, ws);
        return true;
      }
      case 'boardSession': {
        const o = await openBoard(ws, userId, ev.id, 'comment');
        if (!o) return true;
        const session = o.body.session ?? emptySession();
        const done = applySession(session, ev.op, {
          userId, now: core.now(), newId: core.newId, canEdit: atLeast(core.levelOf(o.page, userId), 'edit'),
          exists: (shape, pageId) => o.board.pages.some((p) => (pageId === undefined || p.id === pageId) && Object.hasOwn(p.shapes, shape)),
          hasPage: (id) => o.board.pages.some((p) => p.id === id),
        });
        if (typeof done === 'string') core.deps.send(ws, { t: 'error', message: done });
        if (done !== true) return true;
        o.body.session = session;
        core.touchBody(o.page.id);
        core.broadcastToOpen(o.page.id, (uid) => ({ t: 'boardSession', id: o.page.id, session: sessionFor(session, uid), now: core.now() }));
        return true;
      }
      case 'boardFollow': {
        if (typeof ev.id !== 'string' || !core.openTabs(ev.id).has(ws)) return true;
        unfollow(ws);
        // Only someone who is there, and not oneself in another tab.
        if (typeof ev.userId !== 'string' || ev.userId === userId || !tabsOf(ev.userId, ev.id).length) return true;
        following.set(ws, { board: ev.id, leader: ev.userId });
        tellLeader(ev.id, ev.userId);
        return true;
      }
      case 'boardView': {
        if (typeof ev.id !== 'string' || !core.openTabs(ev.id).has(ws) || !okId(ev.page)) return true;
        const [x, y, w, h] = [ev.x, ev.y, ev.w, ev.h].map(Number);
        if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0) return true;
        const page = getPage(index.pages, ev.id);
        const clients = new Map(core.deps.clients());
        for (const [tab, f] of following) {
          const uid = clients.get(tab);
          if (f.board !== ev.id || f.leader !== userId || !page || uid === undefined || core.levelOf(page, uid) === 'none') continue;
          core.deps.send(tab, { t: 'boardView', id: ev.id, userId, page: ev.page, x, y, w, h });
        }
        return true;
      }
      case 'boardSummon': {
        const page = core.need(ws, userId, ev.id, 'edit');
        if (!page || !core.openTabs(page.id).has(ws)) return true;
        core.broadcastToOpen(page.id, { t: 'boardSummon', id: page.id, userId, name: nameOf(userId) }, ws);
        return true;
      }
      case 'boardHistory': {
        const o = await openBoard(ws, userId, ev.id, 'edit');
        if (!o) return true;
        const versions = [...((await versionsOf(o.page.id)).boards ?? [])].reverse();
        const v = typeof ev.versionId === 'string' ? versions.find((x) => x.id === ev.versionId) : undefined;
        core.deps.send(ws, { t: 'boardHistory', id: o.page.id, versions: versions.map(({ id, at, by, name }) => ({ id, at, by, ...(name ? { name } : {}) })), ...(v ? { preview: { id: v.id, board: v.board } } : {}) });
        return true;
      }
      case 'boardKeep': {
        const o = await openBoard(ws, userId, ev.id, 'edit');
        if (!o) return true;
        const name = typeof ev.name === 'string' ? ev.name.trim().slice(0, 80) : '';
        const old = await versionsOf(o.page.id);
        if (!keep(old, o, structuredClone(o.board), userId, name || 'Kept version')) {
          core.deps.send(ws, { t: 'error', message: 'This board is too large to keep a version of.' });
          return true;
        }
        core.touchBody(o.page.id);
        core.deps.send(ws, { t: 'boardHistory', id: o.page.id, versions: [...old.boards!].reverse().map(({ id, at, by, name: n }) => ({ id, at, by, ...(n ? { name: n } : {}) })) });
        return true;
      }
      case 'boardRestore': {
        const o = await openBoard(ws, userId, ev.id, 'edit');
        if (!o || !unlocked(ws, o.page)) return true;
        const old = await versionsOf(o.page.id);
        const v = old.boards?.find((x) => x.id === ev.versionId);
        if (!v) return true;
        const back = cleanBoard(v.board);
        // What is there now is kept first, so a restore can be undone.
        if (!keep(old, o, o.board, userId)) {
          core.deps.send(ws, { t: 'error', message: 'This board is too large to restore over: what is on it now could not be kept.' });
          return true;
        }
        o.board = back;
        o.body.board = back;
        changed(o, userId);
        core.broadcastToOpen(o.page.id, (uid) => boardData(o, uid, true));
        core.deps.audit(userId, 'board.restore', o.page.title || 'Untitled');
        return true;
      }
      case 'boardTasks': {
        const o = await openBoard(ws, userId, ev.id, 'edit');
        if (!o || !unlocked(ws, o.page) || !Array.isArray(ev.items)) return true;
        const shapes = o.board.pages.find((p) => p.id === ev.page)?.shapes ?? {};
        const items = ev.items.slice(0, MAX_TASKS).flatMap((it) => {
          const title = typeof it?.title === 'string' ? it.title.replace(/\s+/g, ' ').trim().slice(0, 500) : '';
          const shape = typeof it?.shape === 'string' && Object.hasOwn(shapes, it.shape) ? it.shape : undefined;
          // A note that is a task already doesn't become a second one.
          if (!title || (shape && shapes[shape].task)) return [];
          return [{ title, shape, ...(typeof it.priority === 'string' ? { priority: it.priority } : {}) }];
        });
        if (!items.length) {
          core.deps.send(ws, { t: 'error', message: 'There is nothing here to make a task from.' });
          return true;
        }
        let dbId = typeof ev.dbId === 'string' ? ev.dbId : '';
        if (!dbId) {
          const made = newPage(index.pages, { parentId: o.page.id, shared: false, title: `Tasks from ${o.page.title || 'a whiteboard'}`, kind: 'database' }, who, core.newId(), core.now(), core.spaces());
          if (typeof made === 'string') {
            core.deps.send(ws, { t: 'error', message: made });
            return true;
          }
          index.pages[made.id] = made;
          const body = await core.bodyOf(made.id);
          body.db = presetDb('tasks', core.newId);
          body.version += 1;
          core.touchBody(made.id);
          core.touchIndex();
          core.syncNodes([made.id]);
          dbId = made.id;
        }
        const rows = await core.hooks.addRows(userId, dbId, items);
        if (typeof rows === 'string') {
          core.deps.send(ws, { t: 'error', message: rows });
          return true;
        }
        const marks = rows.flatMap((row, i) => (items[i].shape ? [{ op: 'patch', page: ev.page, id: items[i].shape, patch: { task: { db: dbId, row } } }] : []));
        const done = applyOps(o.board, marks);
        if (done.length) {
          changed(o, userId);
          core.broadcastToOpen(o.page.id, { t: 'boardDelta', id: o.page.id, ops: done, by: userId, version: o.body.version });
        }
        core.deps.send(ws, { t: 'boardTasks', id: o.page.id, dbId, count: rows.length });
        return true;
      }
      case 'boardAi': {
        if (typeof ev.req !== 'string' || ev.req.length > 64 || !ev.ask || typeof ev.ask !== 'object') return true;
        const o = await openBoard(ws, userId, ev.id, ev.ask.kind === 'summary' ? 'comment' : 'edit');
        if (!o) return true;
        const { id } = o.page;
        const { req } = ev;
        const at = o.board.pages.find((p) => p.id === ev.page);
        if (!core.deps.ai || !at) {
          core.deps.send(ws, { t: 'boardAi', id, req, error: 'Relay AI isn’t set up on this server.' });
          return true;
        }
        // The answer takes a while; the tab's other messages don't wait for it.
        void core.deps.ai.ask(userId, { title: o.page.title, name: at.name, shapes: structuredClone(at.shapes), pages: structuredClone(o.board.pages) }, ev.ask).then(
          (answer) => core.deps.send(ws, typeof answer === 'string' ? { t: 'boardAi', id, req, error: answer } : { t: 'boardAi', id, req, answer }),
        );
        return true;
      }
    }
    return true;
  };
}
