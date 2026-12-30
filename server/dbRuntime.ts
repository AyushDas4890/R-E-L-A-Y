// Database events: creating a database, its properties and views, its rows, forms, templates and
// automations. The rules live in databases.ts; this wires them to sockets and keeps two-way relations in step.
import { randomBytes } from 'node:crypto';
import type { WebSocket } from 'ws';
import type { CalendarDb, CalendarItem, ClientEvent, DbData, DbDelta, MyRowTask, Page, PropValue, Row, Property, SchemaOp, ViewOp } from '../src/types.ts';
import {
  applySchemaOps, applyViewOp, automationEffects, cleanAutomation, cleanForm, cleanRepeat, cleanTemplate, emptyDb, formValues, isComputed, MAX_AUTOMATIONS,
  MAX_TEMPLATES, newRow, orderRowAfter, presetDb, relationDiff, rowById, setValues, LAYOUTS,
} from './databases.ts';
import { GENERAL, atLeast, cloneBlocks, newPage, cleanIcon, getPage, nodeFor, type PageBody } from './pages.ts';
import type { Core, Handler } from './pageCore.ts';
import { checkSubItems, subItemsOf } from '../src/subItems.ts';
import { dueDay, nextRun } from '../src/recurrence.ts';

const DB_EVENTS = new Set<string>([
  'dbCreate', 'dbGet', 'dbClose', 'dbSchema', 'dbView', 'rowCreate', 'rowUpdate', 'rowRemove', 'rowMove', 'dbTemplate',
  'dbAutomation', 'dbForm', 'dbLock', 'dbSubItems', 'formSubmit', 'rowButton', 'calendarFeed', 'calendarLink', 'myTasks',
]);
const MAX_INITIAL_ROWS = 500;
const MAX_FEED = 2000;

export const titleOfRow = (db: DbData | undefined, row: Row): string => {
  const t = db?.props.find((p) => p.type === 'title');
  const v = t ? row.props[t.id] : '';
  return typeof v === 'string' ? v : '';
};

interface Open { page: Page; body: PageBody; db: DbData }

// Rows made from a public form name no one: "Someone outside" in the app.
export const FORM_AUTHOR = 'form';

export function createDbRuntime(core: Core): Handler & { runRepeats: () => Promise<void>; publicForm: (token: string) => Promise<{ page: Page; db: DbData } | null>; submitPublicForm: (token: string, values: Record<string, PropValue>) => Promise<string | null>; calendarByLink: (token: string) => Promise<CalendarItem[] | null> } {
  const { index } = core;

  async function openDb(ws: WebSocket, userId: string, id: unknown, level: 'view' | 'edit-content' | 'edit' | 'full', opts: { live?: boolean } = {}): Promise<Open | null> {
    const page = core.need(ws, userId, id, level);
    if (!page) return null;
    if (page.kind !== 'database') {
      core.denied(ws);
      return null;
    }
    if (opts.live !== false && page.trashedAt !== undefined && level !== 'view') {
      core.deps.send(ws, { t: 'error', message: 'This database is in the trash.' });
      return null;
    }
    const body = await core.bodyOf(page.id);
    if (!body.db) body.db = emptyDb(core.newId);
    // Access may have changed while the body loaded.
    if (!atLeast(core.levelOf(page, userId), level)) {
      core.denied(ws);
      return null;
    }
    return { page, body, db: body.db };
  }

  function changed(o: Open, userId: string, delta: DbDelta): void {
    o.body.version += 1;
    core.edited(o.page, userId);
    core.touchBody(o.page.id);
    core.touchIndex();
    core.broadcastToOpen(o.page.id, { t: 'dbDelta', id: o.page.id, delta, by: userId });
    calendarNotice(o, delta);
  }

  // Everyone who may see a database with dates hears that its rows or properties changed, and an open calendar
  // asks for its feed again (UI audit, calendar item 9). Only the database id goes out: the feed checks access.
  function calendarNotice(o: Open, delta: DbDelta): void {
    const rowsMoved = !!(delta.rows?.length || delta.rowsRemoved?.length);
    const propsMoved = !!(delta.props?.length || delta.propsRemoved?.length);
    if (!propsMoved && !(rowsMoved && o.db.props.some((p) => p.type === 'date'))) return;
    const told = new Set<string>();
    for (const [, userId] of core.deps.clients()) {
      if (told.has(userId)) continue;
      told.add(userId);
      if (atLeast(core.levelOf(o.page, userId), 'view')) core.sendUser(userId, { t: 'calendarChanged', dbId: o.page.id });
    }
  }

  // Person ids that exist in this workspace.
  const knownPeople = () => core.deps.people();

  // Values a client sent, with people and related rows that don't exist (or can't be seen) taken out.
  async function sanitize(userId: string, db: DbData, values: Record<string, PropValue>): Promise<Record<string, PropValue>> {
    const out: Record<string, PropValue> = {};
    const people = knownPeople();
    for (const [pid, v] of Object.entries(values)) {
      const prop = db.props.find((p) => p.id === pid);
      if (!prop) continue;
      if (prop.type === 'person' && Array.isArray(v)) out[pid] = (v as string[]).filter((id) => Object.hasOwn(people, id));
      else if (prop.type === 'relation' && Array.isArray(v) && prop.relation) {
        const other = getPage(index.pages, prop.relation.dbId);
        if (!other || other.kind !== 'database' || !atLeast(core.levelOf(other, userId), 'view')) {
          out[pid] = [];
          continue;
        }
        const odb = (await core.bodyOf(other.id)).db;
        out[pid] = (v as string[]).filter((id) => !!odb && !!rowById(odb, id) && rowById(odb, id)?.trashedAt === undefined);
      } else out[pid] = v;
    }
    return out;
  }

  // Keeps the other side of a two-way relation in step with an edit to this side.
  async function syncRelations(o: Open, row: Row, before: Record<string, PropValue | undefined>, propIds: string[], userId: string): Promise<void> {
    for (const pid of propIds) {
      const prop = o.db.props.find((p) => p.id === pid);
      if (!prop?.relation?.twoWay) continue;
      const { added, removed } = relationDiff(before[pid], row.props[pid]);
      if (!added.length && !removed.length) continue;
      const other = getPage(index.pages, prop.relation.dbId);
      if (!other || other.kind !== 'database') continue;
      const ob = await core.bodyOf(other.id);
      const rev = ob.db?.props.find((p) => p.id === prop.relation!.twoWay);
      if (!ob.db || !rev || rev.type !== 'relation' || rev.relation?.dbId !== o.page.id) continue;
      // Relations from a database to itself were once saved without the link back; put it back.
      if (other.id === o.page.id && !rev.relation.twoWay) rev.relation.twoWay = prop.id;
      // Both ends must name each other, so an edit here can only reach a property that was linked to this one.
      if (rev.relation.twoWay !== prop.id) continue;
      const touched: Row[] = [];
      // A sub-item has one parent: adding it under this row takes it out from under its old parent.
      const toParent = other.id === o.page.id && subItemsOf(ob.db)?.parent === rev.id;
      for (const rid of added) {
        const r = rowById(ob.db, rid);
        if (!r) continue;
        const list = Array.isArray(r.props[rev.id]) ? (r.props[rev.id] as string[]) : [];
        if (toParent && !list.includes(row.id)) {
          for (const old of list) {
            const was = rowById(ob.db, old);
            const kids = was && Array.isArray(was.props[prop.id]) ? (was.props[prop.id] as string[]) : null;
            if (!was || !kids?.includes(rid)) continue;
            was.props[prop.id] = kids.filter((k) => k !== rid);
            touched.push(was);
          }
          r.props[rev.id] = [row.id];
          r.editedAt = core.now();
          r.editedBy = userId;
          touched.push(r);
        } else if (!list.includes(row.id)) {
          r.props[rev.id] = [...list, row.id];
          r.editedAt = core.now();
          r.editedBy = userId;
          touched.push(r);
        }
      }
      for (const rid of removed) {
        const r = rowById(ob.db, rid);
        if (!r || !Array.isArray(r.props[rev.id])) continue;
        const next = (r.props[rev.id] as string[]).filter((x) => x !== row.id);
        if (next.length) r.props[rev.id] = next;
        else delete r.props[rev.id];
        touched.push(r);
      }
      if (touched.length) {
        ob.version += 1;
        core.touchBody(other.id);
        core.broadcastToOpen(other.id, { t: 'dbDelta', id: other.id, delta: { rows: touched }, by: userId });
      }
    }
  }

  // Turns sub-items on: a "Parent item" and a "Sub-items" relation to this database, linked to each other.
  function enableSubItems(o: Open, userId: string): void {
    const parent: Property = { id: core.newId(), name: 'Parent item', type: 'relation', relation: { dbId: o.page.id } };
    const children: Property = { id: core.newId(), name: 'Sub-items', type: 'relation', relation: { dbId: o.page.id, twoWay: parent.id } };
    parent.relation!.twoWay = children.id;
    o.db.props.push(parent, children);
    o.db.subItems = { parent: parent.id, children: children.id };
    changed(o, userId, { props: [parent, children], subItems: o.db.subItems });
  }

  // Applies what automations ask for on a row. Returns the delta addition.
  async function runAutomations(o: Open, row: Row, event: { kind: 'rowAdded' } | { kind: 'propChanged'; prop: string }, userId: string): Promise<void> {
    const fx = automationEffects(o.db, row, event);
    if (Object.keys(fx.values).length) {
      const before = { ...row.props };
      const clean = await sanitize(userId, o.db, fx.values);
      const res = setValues(o.db, row, clean);
      await syncRelations(o, row, before, res.changed, userId);
    }
    for (const n of fx.notify.slice(0, 20)) {
      core.notify(n.user, { kind: 'notify', pageId: `${o.page.id}.${row.id}`, by: userId, text: `${n.text} — ${titleOfRow(o.db, row) || 'Untitled'}` });
    }
  }

  function setBody(rowKey: string, blocks: PageBody['blocks']): void {
    // A body made from a template; the cache is filled so the first open does not hit the store.
    void core.bodyOf(rowKey).then((b) => {
      b.blocks = blocks;
      b.version += 1;
      core.touchBody(rowKey);
    });
  }

  // ---- Repeating templates (src/recurrence.ts) ----

  // Keeps the index's list of upcoming runs in step with one database's templates.
  function syncRepeats(dbId: string, db: DbData): void {
    index.repeats = index.repeats.filter((r) => r.db !== dbId);
    for (const t of db.templates) if (t.repeat?.nextAt) index.repeats.push({ db: dbId, template: t.id, at: t.repeat.nextAt });
    core.touchIndex();
  }

  // Makes the rows whose time has come: one per template, even after the server was down for a while, then
  // sets the next time. A template whose author can no longer add rows skips its turn.
  let running = false;
  async function runRepeats(): Promise<void> {
    if (running) return;
    running = true;
    try {
      const t = core.now();
      for (const entry of index.repeats.filter((r) => r.at <= t)) {
        const page = getPage(index.pages, entry.db);
        if (!page || page.kind !== 'database') {
          index.repeats = index.repeats.filter((r) => r !== entry);
          core.touchIndex();
          continue;
        }
        // In the trash: it waits, and picks up again if the database is restored.
        if (page.trashedAt !== undefined) continue;
        const body = await core.bodyOf(page.id);
        const db = body.db;
        const tpl = db?.templates.find((x) => x.id === entry.template);
        if (!db || !tpl?.repeat) {
          if (db) syncRepeats(page.id, db);
          continue;
        }
        const rep = tpl.repeat;
        if (rep.nextAt > t) {
          syncRepeats(page.id, db);
          continue;
        }
        const o: Open = { page, body, db };
        const author = core.deps.who(rep.by);
        if (author && !author.inactive && atLeast(core.levelOf(page, rep.by), 'edit-content')) {
          const asked: Record<string, PropValue> = { ...tpl.props };
          if (rep.dueProp) asked[rep.dueProp] = { start: dueDay(rep, rep.nextAt, rep.dueIn ?? 0) };
          const values = await sanitize(rep.by, db, asked);
          const row = newRow(db, values, author, core.newId(), t);
          if (typeof row !== 'string') {
            db.rows.push(row);
            await syncRelations(o, row, {}, db.props.filter((p) => p.type === 'relation' && Object.hasOwn(row.props, p.id)).map((p) => p.id), rep.by);
            if (tpl.blocks.length) setBody(`${page.id}.${row.id}`, cloneBlocks(tpl.blocks, core.newId));
            await runAutomations(o, row, { kind: 'rowAdded' }, rep.by);
            rep.nextAt = nextRun(rep, t);
            changed(o, rep.by, { rows: [row], templates: [tpl] });
          }
        }
        if (rep.nextAt <= t) rep.nextAt = nextRun(rep, t);
        if (!rep.nextAt) delete tpl.repeat;
        syncRepeats(page.id, db);
      }
    } finally {
      running = false;
    }
  }

  // Notes on a whiteboard turned into tasks: a row each, to do, with a priority if the database has one like it.
  core.hooks.addRows = async (userId, dbId, items) => {
    const page = getPage(index.pages, dbId);
    const who = core.deps.who(userId);
    if (!who || !page || page.kind !== 'database' || page.trashedAt !== undefined) return 'That database isn’t there any more.';
    const body = await core.bodyOf(page.id);
    if (!body.db) body.db = emptyDb(core.newId);
    // Access may have changed while the body loaded.
    if (!atLeast(core.levelOf(page, userId), 'edit-content')) return 'You can’t add tasks to that database.';
    const o: Open = { page, body, db: body.db };
    const title = o.db.props.find((p) => p.type === 'title');
    const status = o.db.props.find((p) => p.type === 'status');
    const first = status?.options?.find((x) => x.group === 'todo') ?? status?.options?.[0];
    const priority = o.db.props.find((p) => p.type === 'select' && p.name.toLowerCase() === 'priority');
    const made: Row[] = [];
    for (const it of items) {
      const level = priority?.options?.find((x) => x.name.toLowerCase() === it.priority?.toLowerCase());
      const row = newRow(o.db, { ...(title ? { [title.id]: it.title } : {}), ...(status && first ? { [status.id]: first.id } : {}), ...(priority && level ? { [priority.id]: level.id } : {}) }, who, core.newId(), core.now());
      if (typeof row === 'string') {
        if (!made.length) return row;
        break;
      }
      o.db.rows.push(row);
      made.push(row);
      await runAutomations(o, row, { kind: 'rowAdded' }, userId);
    }
    changed(o, userId, { rows: made });
    return made.map((r) => r.id);
  };

  const handler: Handler = async (ws, userId, ev: ClientEvent) => {
    if (!DB_EVENTS.has(ev.t)) return false;
    const who = core.deps.who(userId);
    if (!who) return true;

    switch (ev.t) {
      case 'dbCreate': {
        const parentId = typeof ev.parentId === 'string' ? ev.parentId : null;
        const space = typeof ev.teamspaceId === 'string' && (ev.teamspaceId === GENERAL || Object.hasOwn(index.teamspaces, ev.teamspaceId)) ? ev.teamspaceId : undefined;
        const made = newPage(index.pages, { parentId, shared: ev.shared === true, teamspaceId: space, title: ev.title ?? 'Untitled database', icon: cleanIcon(ev.icon), kind: 'database', source: ev.source }, who, core.newId(), core.now(), core.spaces());
        if (typeof made === 'string') {
          core.deps.send(ws, { t: 'error', message: made });
          return true;
        }
        const layout = typeof ev.layout === 'string' && (LAYOUTS as readonly string[]).includes(ev.layout) ? ev.layout : undefined;
        const db = typeof ev.preset === 'string' ? presetDb(ev.preset, core.newId, layout) : emptyDb(core.newId, layout);
        // Extra properties and starting rows (a list or CSV being turned into a database). Rows are keyed by property name.
        if (Array.isArray(ev.props) && ev.props.length) {
          const ops: SchemaOp[] = ev.props.slice(0, 50).filter((p) => p && typeof p.name === 'string' && typeof p.type === 'string' && p.type !== 'title').map((p) => ({ op: 'addProp' as const, prop: p as Partial<Property> & { type: Property['type']; name: string } }));
          applySchemaOps(db, ops, core.newId);
        }
        if (Array.isArray(ev.rows)) {
          const byName = new Map(db.props.map((p) => [p.name, p]));
          for (const raw of ev.rows.slice(0, MAX_INITIAL_ROWS)) {
            if (!raw || typeof raw !== 'object') continue;
            const values: Record<string, PropValue> = {};
            for (const [name, v] of Object.entries(raw)) {
              const p = byName.get(name);
              if (!p || isComputed(p.type) || p.type === 'relation') continue;
              // Options may be given by name; people must exist in this workspace.
              const named = (x: unknown) => p.options?.find((o) => o.id === x || o.name.toLowerCase() === String(x).toLowerCase())?.id;
              if (p.type === 'select' || p.type === 'status') values[p.id] = (named(v) ?? null) as PropValue;
              else if (p.type === 'multi' && Array.isArray(v)) values[p.id] = v.map(named).filter((x): x is string => !!x);
              else if (p.type === 'person' && Array.isArray(v)) values[p.id] = v.filter((x) => typeof x === 'string' && Object.hasOwn(knownPeople(), x));
              else values[p.id] = v;
            }
            const row = newRow(db, values, who, core.newId(), core.now());
            if (typeof row !== 'string') db.rows.push(row);
          }
        }
        index.pages[made.id] = made;
        const body = await core.bodyOf(made.id);
        body.db = db;
        body.version += 1;
        core.touchBody(made.id);
        core.touchIndex();
        core.syncNodes([made.id]);
        core.deps.send(ws, { t: 'pageCreated', id: made.id });
        return true;
      }
      case 'dbGet': {
        const o = await openDb(ws, userId, ev.id, 'view', { live: false });
        if (!o) return true;
        core.openTabs(o.page.id).add(ws);
        core.deps.send(ws, { t: 'dbData', id: o.page.id, page: core.metaOf(o.page, userId), level: core.levelOf(o.page, userId), db: o.db, version: o.body.version });
        return true;
      }
      case 'dbClose': {
        if (typeof ev.id === 'string') core.openTabs(ev.id).delete(ws);
        return true;
      }
      case 'dbSchema': {
        const o = await openDb(ws, userId, ev.id, 'edit');
        if (!o || !Array.isArray(ev.ops) || ev.ops.length === 0 || ev.ops.length > 100) return true;
        if (o.db.locked && !atLeast(core.levelOf(o.page, userId), 'full')) {
          core.deps.send(ws, { t: 'error', message: 'This database is locked.' });
          return true;
        }
        // A relation must point at a database this person can see, whether it is new or being changed.
        const ops: SchemaOp[] = [];
        for (const op of ev.ops) {
          const o2 = (op ?? {}) as { prop?: Partial<Property>; patch?: Partial<Property> };
          const bad = [o2.prop?.relation, o2.patch?.relation].some((rel) => {
            if (!rel) return false;
            const other = getPage(index.pages, rel.dbId);
            return !other || other.kind !== 'database' || !atLeast(core.levelOf(other, userId), 'view');
          });
          if (bad) core.deps.send(ws, { t: 'error', message: 'You can’t relate to that database.' });
          else ops.push(op);
        }
        const res = applySchemaOps(o.db, ops, core.newId);
        // A relation asked to be two-way gets a matching property in the other database. This is the only
        // place that links the two: the client can ask for 'create', never name a property itself.
        for (const p of o.db.props) {
          if (p.type !== 'relation' || p.relation?.twoWay !== 'create') continue;
          const other = getPage(index.pages, p.relation.dbId);
          const ob: Open | null | undefined = other && (other.id === o.page.id ? o : await openDb(ws, userId, other.id, 'edit'));
          if (!ob) {
            delete p.relation.twoWay;
            continue;
          }
          const rev: Property = { id: core.newId(), name: `Related to ${o.page.title || 'Untitled'}`.slice(0, 100), type: 'relation', relation: { dbId: o.page.id, twoWay: p.id } };
          ob.db.props.push(rev);
          for (const v of ob.db.views) v.visible = [...v.visible, rev.id];
          p.relation.twoWay = rev.id;
          if (ob !== o) changed(ob, userId, { props: [rev], views: ob.db.views });
          else (res.delta.props ??= []).push(rev);
        }
        if (res.delta.props) res.delta.props = res.delta.props.map((p) => o.db.props.find((x) => x.id === p.id) ?? p);
        if (o.db.subItems && !subItemsOf(o.db)) {
          delete o.db.subItems;
          res.delta.subItems = null;
        }
        if (res.error) core.deps.send(ws, { t: 'error', message: res.error });
        else if (res.rejected) core.deps.send(ws, { t: 'error', message: `${res.rejected} change${res.rejected === 1 ? ' was' : 's were'} not saved.` });
        if (Object.keys(res.delta).length) changed(o, userId, res.delta);
        return true;
      }
      case 'dbView': {
        const o = await openDb(ws, userId, ev.id, 'edit');
        if (!o) return true;
        const res = applyViewOp(o.db, ev.op as ViewOp, core.newId);
        if (res.error) core.deps.send(ws, { t: 'error', message: res.error });
        else if (Object.keys(res.delta).length) changed(o, userId, res.delta);
        return true;
      }
      case 'rowCreate': {
        const o = await openDb(ws, userId, ev.id, 'edit-content');
        if (!o) return true;
        const tpl = typeof ev.template === 'string' ? o.db.templates.find((t) => t.id === ev.template) : undefined;
        // "Add sub-item" on a row: sub-items come on if they are off, which takes the right to change properties.
        const under = typeof ev.under === 'string' ? rowById(o.db, ev.under) : undefined;
        if (under && !subItemsOf(o.db)) {
          if (!atLeast(core.levelOf(o.page, userId), 'edit') || (o.db.locked && !atLeast(core.levelOf(o.page, userId), 'full'))) {
            core.deps.send(ws, { t: 'error', message: 'Ask someone who can edit this database to turn on sub-items.' });
            return true;
          }
          enableSubItems(o, userId);
        }
        const sub = under ? subItemsOf(o.db) : undefined;
        const asked = await sanitize(userId, o.db, { ...(tpl?.props ?? {}), ...(ev.props && typeof ev.props === 'object' ? ev.props : {}), ...(sub && under ? { [sub.parent]: [under.id] } : {}) });
        const { values } = checkSubItems(o.db, '', asked);
        const row = newRow(o.db, values, who, core.newId(), core.now());
        if (typeof row === 'string') {
          core.deps.send(ws, { t: 'error', message: row });
          return true;
        }
        if ('after' in ev && (ev.after === null || typeof ev.after === 'string')) row.order = orderRowAfter(o.db, row.id, ev.after);
        o.db.rows.push(row);
        // A new sub-item (made with its parent set) appears in its parent's list straight away.
        await syncRelations(o, row, {}, o.db.props.filter((p) => p.type === 'relation' && Object.hasOwn(row.props, p.id)).map((p) => p.id), userId);
        if (tpl?.blocks.length) setBody(`${o.page.id}.${row.id}`, cloneBlocks(tpl.blocks, core.newId));
        await runAutomations(o, row, { kind: 'rowAdded' }, userId);
        changed(o, userId, { rows: [row] });
        return true;
      }
      case 'rowUpdate': {
        const o = await openDb(ws, userId, ev.id, 'edit-content');
        const row = o && rowById(o.db, ev.rowId);
        if (!o || !row) {
          if (o) core.deps.send(ws, { t: 'error', message: 'That row no longer exists.' });
          return true;
        }
        const before = { ...row.props };
        let ids: string[] = [];
        if (ev.props && typeof ev.props === 'object') {
          const checked = checkSubItems(o.db, row.id, await sanitize(userId, o.db, ev.props));
          if (checked.dropped) core.deps.send(ws, { t: 'error', message: 'A task can’t be inside itself or its own sub-items, and has one parent at most.' });
          const res = setValues(o.db, row, checked.values);
          ids = res.changed;
          if (res.rejected) core.deps.send(ws, { t: 'error', message: `${res.rejected} value${res.rejected === 1 ? ' doesn’t' : 's don’t'} fit its property.` });
        }
        if (typeof ev.icon === 'string') row.icon = cleanIcon(ev.icon);
        if (!ids.length && typeof ev.icon !== 'string') return true;
        row.editedAt = core.now();
        row.editedBy = userId;
        await syncRelations(o, row, before, ids, userId);
        for (const pid of ids) await runAutomations(o, row, { kind: 'propChanged', prop: pid }, userId);
        // Someone newly named in a person property hears about it.
        for (const pid of ids) {
          const prop = o.db.props.find((p) => p.id === pid);
          if (prop?.type !== 'person') continue;
          const was = new Set(Array.isArray(before[pid]) ? (before[pid] as string[]) : []);
          for (const uid of (row.props[pid] as string[] | undefined) ?? []) {
            if (!was.has(uid)) core.notify(uid, { kind: 'assigned', pageId: `${o.page.id}.${row.id}`, by: userId, text: titleOfRow(o.db, row) || 'Untitled' });
          }
        }
        changed(o, userId, { rows: [row] });
        return true;
      }
      case 'rowRemove': {
        const o = await openDb(ws, userId, ev.id, 'edit-content');
        const row = o && rowById(o.db, ev.rowId);
        if (!o || !row) return true;
        if (ev.restore === true) {
          delete row.trashedAt;
          changed(o, userId, { rows: [row] });
        } else if (row.trashedAt === undefined) {
          row.trashedAt = core.now();
          changed(o, userId, { rows: [row] });
        } else {
          o.db.rows = o.db.rows.filter((r) => r !== row);
          void core.deps.store.removeBody(`${o.page.id}.${row.id}`).catch(() => undefined);
          changed(o, userId, { rowsRemoved: [row.id] });
        }
        return true;
      }
      case 'rowMove': {
        const o = await openDb(ws, userId, ev.id, 'edit-content');
        const row = o && rowById(o.db, ev.rowId);
        if (!o || !row) return true;
        row.order = orderRowAfter(o.db, row.id, typeof ev.after === 'string' ? ev.after : null);
        changed(o, userId, { rows: [row] });
        return true;
      }
      case 'dbTemplate': {
        const o = await openDb(ws, userId, ev.id, 'edit');
        if (!o || !ev.op) return true;
        if (ev.op.op === 'remove') {
          o.db.templates = o.db.templates.filter((t) => t.id !== (ev.op as { templateId: string }).templateId);
          syncRepeats(o.page.id, o.db);
          changed(o, userId, { templatesRemoved: [(ev.op as { templateId: string }).templateId] });
        } else if (ev.op.op === 'set') {
          const raw = ev.op.template;
          const existing = typeof raw.id === 'string' ? o.db.templates.find((t) => t.id === raw.id) : undefined;
          if (!existing && o.db.templates.length >= MAX_TEMPLATES) {
            core.deps.send(ws, { t: 'error', message: `A database can have up to ${MAX_TEMPLATES} templates.` });
            return true;
          }
          const t = cleanTemplate(o.db, raw, existing?.id ?? core.newId());
          if (!t) return true;
          t.props = await sanitize(userId, o.db, t.props);
          // A repeat: null takes it off, a rule sets it (in this person's name), nothing leaves it as it was.
          const rep = raw.repeat === null ? null : raw.repeat !== undefined ? cleanRepeat(o.db, raw.repeat, userId, core.now()) : existing?.repeat;
          if (typeof rep === 'string') {
            core.deps.send(ws, { t: 'error', message: rep });
            return true;
          }
          if (rep) t.repeat = rep;
          if (existing) {
            t.blocks = existing.blocks;
            if (!rep) delete existing.repeat;
            Object.assign(existing, t);
          } else o.db.templates.push(t);
          syncRepeats(o.page.id, o.db);
          changed(o, userId, { templates: [existing ?? t] });
        }
        return true;
      }
      case 'dbAutomation': {
        const o = await openDb(ws, userId, ev.id, 'full');
        if (!o || !ev.op) return true;
        if (ev.op.op === 'remove') {
          o.db.automations = o.db.automations.filter((a) => a.id !== (ev.op as { automationId: string }).automationId);
          changed(o, userId, { automations: o.db.automations, automationsRemoved: [(ev.op as { automationId: string }).automationId] });
        } else if (ev.op.op === 'set') {
          const raw = ev.op.automation;
          const existing = typeof raw.id === 'string' ? o.db.automations.find((a) => a.id === raw.id) : undefined;
          if (!existing && o.db.automations.length >= MAX_AUTOMATIONS) {
            core.deps.send(ws, { t: 'error', message: `A database can have up to ${MAX_AUTOMATIONS} automations.` });
            return true;
          }
          const a = cleanAutomation(o.db, raw, existing?.id ?? core.newId());
          if (typeof a === 'string') {
            core.deps.send(ws, { t: 'error', message: a });
            return true;
          }
          if (existing) Object.assign(existing, a);
          else o.db.automations.push(a);
          changed(o, userId, { automations: [existing ?? a] });
        }
        return true;
      }
      case 'dbForm': {
        const o = await openDb(ws, userId, ev.id, 'full');
        if (!o) return true;
        o.db.form = cleanForm(o.db, ev.patch, o.db.form);
        if (typeof ev.patch?.public === 'boolean' && ev.patch.public !== !!o.page.formLink) {
          if (ev.patch.public) o.page.formLink = { token: `${core.deps.workspaceId}.${randomBytes(18).toString('base64url')}`, at: core.now() };
          else delete o.page.formLink;
          core.deps.audit(userId, ev.patch.public ? 'form.public' : 'form.private', o.page.title || 'Untitled');
          core.broadcastToOpen(o.page.id, (uid) => ({ t: 'pageMeta', page: core.metaOf(o.page, uid) }));
        }
        changed(o, userId, { form: o.db.form });
        return true;
      }
      case 'dbSubItems': {
        const o = await openDb(ws, userId, ev.id, 'edit');
        if (!o) return true;
        if (o.db.locked && !atLeast(core.levelOf(o.page, userId), 'full')) {
          core.deps.send(ws, { t: 'error', message: 'This database is locked.' });
          return true;
        }
        if (ev.on !== true) {
          // Off keeps the two properties and every link, as plain relations; on again uses them.
          if (o.db.subItems) {
            delete o.db.subItems;
            changed(o, userId, { subItems: null });
          }
          return true;
        }
        if (!subItemsOf(o.db)) enableSubItems(o, userId);
        return true;
      }
      case 'dbLock': {
        const o = await openDb(ws, userId, ev.id, 'full');
        if (!o) return true;
        o.db.locked = ev.locked === true;
        changed(o, userId, { locked: o.db.locked });
        return true;
      }
      case 'formSubmit': {
        const o = await openDb(ws, userId, ev.id, 'view');
        if (!o) return true;
        const values = formValues(o.db, ev.values);
        if (typeof values === 'string') {
          core.deps.send(ws, { t: 'error', message: values });
          return true;
        }
        const row = newRow(o.db, await sanitize(userId, o.db, values), who, core.newId(), core.now());
        if (typeof row === 'string') {
          core.deps.send(ws, { t: 'error', message: row });
          return true;
        }
        o.db.rows.push(row);
        await runAutomations(o, row, { kind: 'rowAdded' }, userId);
        changed(o, userId, { rows: [row] });
        return true;
      }
      case 'rowButton': {
        const o = await openDb(ws, userId, ev.id, 'edit-content');
        const row = o && rowById(o.db, ev.rowId);
        const prop = o?.db.props.find((p) => p.id === ev.prop && p.type === 'button');
        if (!o || !row || !prop?.button) return true;
        const values: Record<string, PropValue> = {};
        for (const a of prop.button.actions) {
          if (a.kind === 'setProp' && a.prop) values[a.prop] = a.value ?? null;
          else if (a.kind === 'notify' && a.user) core.notify(a.user === 'creator' ? row.createdBy : a.user, { kind: 'notify', pageId: `${o.page.id}.${row.id}`, by: userId, text: a.text || prop.button.label });
        }
        const before = { ...row.props };
        const res = setValues(o.db, row, await sanitize(userId, o.db, values));
        if (res.changed.length) {
          row.editedAt = core.now();
          row.editedBy = userId;
          await syncRelations(o, row, before, res.changed, userId);
          changed(o, userId, { rows: [row] });
        }
        return true;
      }
      case 'calendarFeed': {
        const { items, dbs } = await calendarFor(userId);
        core.sendUser(userId, { t: 'calendarFeed', items, dbs });
        return true;
      }
      case 'calendarLink': {
        const mine = Object.entries(index.calendarLinks).filter(([, uid]) => uid === userId).map(([t]) => t);
        if (ev.reset === true || !mine.length) {
          for (const t of mine) delete index.calendarLinks[t];
          index.calendarLinks[`${core.deps.workspaceId}.${randomBytes(18).toString('base64url')}`] = userId;
          core.touchIndex();
        }
        const token = Object.entries(index.calendarLinks).find(([, uid]) => uid === userId)![0];
        core.deps.send(ws, { t: 'calendarLink', token });
        return true;
      }
      case 'myTasks': {
        // Rows of databases this person can open that name them in a person property, unless already done.
        const rows: MyRowTask[] = [];
        for (const page of Object.values(index.pages)) {
          if (page.kind !== 'database' || page.trashedAt !== undefined || rows.length >= MAX_FEED) continue;
          const node = nodeFor(index.pages, page, who, core.spaces());
          if (!node) continue;
          const db = (await core.bodyOf(page.id)).db;
          const people = db?.props.filter((p) => p.type === 'person') ?? [];
          if (!db || !people.length) continue;
          const status = db.props.find((p) => p.type === 'status');
          const doneOpt = status?.options?.find((o) => o.group === 'done');
          const check = status ? undefined : db.props.find((p) => p.type === 'checkbox');
          const date = db.props.find((p) => p.type === 'date');
          const canEdit = atLeast(node.level, 'edit-content');
          for (const r of db.rows) {
            if (r.trashedAt !== undefined || !people.some((p) => Array.isArray(r.props[p.id]) && (r.props[p.id] as string[]).includes(userId))) continue;
            if (status ? r.props[status.id] === doneOpt?.id : check ? r.props[check.id] === true : false) continue;
            const d = date ? r.props[date.id] : undefined;
            const due = d && typeof d === 'object' && !Array.isArray(d) ? d.start : undefined;
            const done = !canEdit ? undefined : status && doneOpt ? { prop: status.id, value: doneOpt.id } : check ? { prop: check.id, value: true } : undefined;
            rows.push({ dbId: page.id, dbTitle: page.title || 'Untitled', rowId: r.id, title: titleOfRow(db, r) || 'Untitled', ...(due ? { due } : {}), ...(done ? { done } : {}) });
            if (rows.length >= MAX_FEED) break;
          }
        }
        core.deps.send(ws, { t: 'myTasks', rows });
        return true;
      }
    }
    return true;
  };
  // Every dated row this person can open, for the calendar app and the subscription link.
  async function calendarFor(userId: string): Promise<{ items: CalendarItem[]; dbs: CalendarDb[] }> {
    const who = core.deps.who(userId);
    const items: CalendarItem[] = [];
    const dbs: CalendarDb[] = [];
    if (!who) return { items, dbs };
    for (const page of Object.values(index.pages)) {
      if (page.kind !== 'database' || items.length >= MAX_FEED) continue;
      const node = nodeFor(index.pages, page, who, core.spaces());
      if (!node) continue;
      const db = (await core.bodyOf(page.id)).db;
      if (!db) continue;
      // Same bar as rowUpdate and rowCreate, and not in the trash or locked out.
      const canEdit = atLeast(node.level, 'edit-content') && page.trashedAt === undefined;
      const title = db.props.find((x) => x.type === 'title');
      const firstDate = db.props.find((x) => x.type === 'date');
      if (title && firstDate) dbs.push({ id: page.id, title: page.title || 'Untitled', titleProp: title.id, dateProp: firstDate.id, canEdit });
      for (const p of db.props.filter((x) => x.type === 'date')) {
        for (const r of db.rows) {
          const v = r.props[p.id];
          if (r.trashedAt !== undefined || !v || typeof v !== 'object' || Array.isArray(v)) continue;
          items.push({ rowId: r.id, dbId: page.id, dbTitle: page.title || 'Untitled', title: titleOfRow(db, r) || 'Untitled', start: v.start, ...(v.end ? { end: v.end } : {}), prop: p.name, propId: p.id, canEdit });
          if (items.length >= MAX_FEED) break;
        }
      }
    }
    return { items, dbs };
  }

  // ---- Public forms (server/publicForm.ts) ----
  const formPage = (token: string): Page | undefined =>
    Object.values(index.pages).find((p) => p.kind === 'database' && p.formLink?.token === token && p.trashedAt === undefined);
  async function publicForm(token: string): Promise<{ page: Page; db: DbData } | null> {
    const page = formPage(token);
    const db = page ? (await core.bodyOf(page.id)).db : undefined;
    return page && db?.form.enabled ? { page, db } : null;
  }
  // An answer from someone outside: a new row in the name of the form, automations as for any new row.
  async function submitPublicForm(token: string, values: Record<string, PropValue>): Promise<string | null> {
    const page = formPage(token);
    const body = page ? await core.bodyOf(page.id) : undefined;
    if (!page || !body?.db?.form.enabled) return 'This form isn’t open.';
    const o: Open = { page, body, db: body.db };
    const row = newRow(o.db, values, { id: FORM_AUTHOR }, core.newId(), core.now());
    if (typeof row === 'string') return row;
    o.db.rows.push(row);
    await runAutomations(o, row, { kind: 'rowAdded' }, FORM_AUTHOR);
    changed(o, FORM_AUTHOR, { rows: [row] });
    return null;
  }

  // The calendar behind a subscription link, or null when the link is gone or its owner can't sign in.
  async function calendarByLink(token: string): Promise<CalendarItem[] | null> {
    const userId = Object.hasOwn(index.calendarLinks, token) ? index.calendarLinks[token] : undefined;
    const who = userId ? core.deps.who(userId) : undefined;
    if (!userId || !who || who.inactive) return null;
    return (await calendarFor(userId)).items;
  }

  return Object.assign(handler, { runRepeats, publicForm, submitPublicForm, calendarByLink });
}
