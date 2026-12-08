// Whiteboard events: making a whiteboard page, opening it, changing it with ops (src/whiteboard.ts), and showing
// where the others who have it open are pointing. Access is the page's: view to open, edit to change.
import type { WebSocket } from 'ws';
import type { ClientEvent, Page } from '../src/types.ts';
import { applyOps, BOARD_LIMITS, cleanBoard, emptyBoard, okId, type BoardDoc } from '../src/whiteboard.ts';
import { GENERAL, atLeast, cleanIcon, newPage, type PageBody } from './pages.ts';
import type { Core, Handler } from './pageCore.ts';

const BOARD_EVENTS = new Set<string>(['boardCreate', 'boardGet', 'boardClose', 'boardOps', 'boardCursor']);

interface Open { page: Page; body: PageBody; board: BoardDoc }

export function createBoardRuntime(core: Core): Handler {
  const { index } = core;
  const cleaned = new WeakSet<PageBody>();

  async function openBoard(ws: WebSocket, userId: string, id: unknown, level: 'view' | 'edit'): Promise<Open | null> {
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
        core.deps.send(ws, { t: 'boardData', id: o.page.id, page: core.metaOf(o.page, userId), level: core.levelOf(o.page, userId), board: o.board, version: o.body.version });
        return true;
      }
      case 'boardClose': {
        if (typeof ev.id === 'string') core.openTabs(ev.id).delete(ws);
        return true;
      }
      case 'boardOps': {
        if (!Array.isArray(ev.ops) || ev.ops.length === 0 || ev.ops.length > BOARD_LIMITS.opsPerBatch) return true;
        const o = await openBoard(ws, userId, ev.id, 'edit');
        if (!o) return true;
        if (o.page.locked) {
          core.deps.send(ws, { t: 'error', message: 'This whiteboard is locked.' });
          return true;
        }
        const done = applyOps(o.board, ev.ops);
        if (!done.length) return true;
        o.body.version += 1;
        core.edited(o.page, userId);
        core.touchBody(o.page.id);
        core.touchIndex();
        // The sender already shows its own change; sending it back could undo a newer one of theirs.
        core.broadcastToOpen(o.page.id, { t: 'boardDelta', id: o.page.id, ops: done, by: userId, version: o.body.version }, ws);
        return true;
      }
      case 'boardCursor': {
        // Only to people who have the board open, and only from someone who has it open too.
        if (typeof ev.id !== 'string' || !core.openTabs(ev.id).has(ws) || !okId(ev.page)) return true;
        const x = Number(ev.x);
        const y = Number(ev.y);
        if (!Number.isFinite(x) || !Number.isFinite(y)) return true;
        const name = core.deps.people()[userId] ?? 'Someone';
        core.broadcastToOpen(ev.id, { t: 'boardCursor', id: ev.id, userId, name, page: ev.page, x: Math.round(x), y: Math.round(y) }, ws);
        return true;
      }
    }
    return true;
  };
}
