// Sub-items: tasks inside tasks. A database that turns them on gets two linked relation properties to itself,
// "Parent item" (one row at most) and "Sub-items" (the rows inside it); DbData.subItems names them. Pure, so the
// client (nesting, counts) and the server (no loops, one parent) share it. Tests: src/subItems.test.ts.
import type { DbData, PropValue, Row, SubItems } from './types.ts';

// The pair, while both properties still exist and are relations. A database copied or edited by hand may name
// properties that are gone; then sub-items are simply off.
export function subItemsOf(db: DbData): SubItems | undefined {
  const s = db.subItems;
  if (!s) return undefined;
  const ok = (id: string) => db.props.some((p) => p.id === id && p.type === 'relation');
  return ok(s.parent) && ok(s.children) ? s : undefined;
}

const ids = (v: PropValue | undefined): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
export const parentOf = (row: Row, s: SubItems): string | undefined => ids(row.props[s.parent])[0];

// Whether putting `child` under `parent` would make a loop: the parent is the child itself or sits somewhere
// below it. Walks up from the parent; a chain longer than the row count is a loop already, so it stops.
export function wouldLoop(rows: Row[], s: SubItems, child: string, parent: string): boolean {
  const byId = new Map(rows.map((r) => [r.id, r]));
  let at: string | undefined = parent;
  for (let steps = 0; at && steps <= rows.length; steps++) {
    if (at === child) return true;
    const r = byId.get(at);
    at = r ? parentOf(r, s) : undefined;
  }
  return false;
}

// Cleans the values a row edit asks for, before they are saved: a row has one parent at most, and neither end
// of the pair may close a loop. Returns the values to keep and how many links were dropped.
export function checkSubItems(db: DbData, rowId: string, values: Record<string, PropValue>): { values: Record<string, PropValue>; dropped: number } {
  const s = subItemsOf(db);
  if (!s) return { values, dropped: 0 };
  const out = { ...values };
  let dropped = 0;
  if (Object.hasOwn(out, s.parent)) {
    const want = ids(out[s.parent]);
    const first = want.find((p) => p !== rowId && !wouldLoop(db.rows, s, rowId, p));
    dropped += want.length - (first ? 1 : 0);
    out[s.parent] = first ? [first] : [];
  }
  if (Object.hasOwn(out, s.children)) {
    const want = ids(out[s.children]);
    const keep = want.filter((c) => c !== rowId && !wouldLoop(db.rows, s, c, rowId));
    dropped += want.length - keep.length;
    out[s.children] = keep;
  }
  return { values: out, dropped };
}

export interface Nested { row: Row; depth: number; kids: number }

// The rows in the order given, with each row's sub-items right under it, as deep as they go. A row whose
// parent is not in the list (filtered out, or in the trash) shows at the top level. Folded rows hide what is
// inside them.
export function nestRows(rows: Row[], s: SubItems, folded: ReadonlySet<string> = new Set()): Nested[] {
  const inList = new Set(rows.map((r) => r.id));
  const under = new Map<string, Row[]>();
  const roots: Row[] = [];
  for (const r of rows) {
    const p = parentOf(r, s);
    if (p && p !== r.id && inList.has(p)) {
      const list = under.get(p) ?? [];
      list.push(r);
      under.set(p, list);
    } else roots.push(r);
  }
  const out: Nested[] = [];
  const seen = new Set<string>();
  const walk = (r: Row, depth: number) => {
    if (seen.has(r.id)) return;
    seen.add(r.id);
    const kids = under.get(r.id) ?? [];
    out.push({ row: r, depth, kids: kids.length });
    if (!folded.has(r.id)) for (const k of kids) walk(k, depth + 1);
  };
  for (const r of roots) walk(r, 0);
  // Rows caught in a loop saved before loops were refused still show, at the top level.
  for (const r of rows) if (!seen.has(r.id) && !isHiddenByFold(r, s, folded, rows)) walk(r, 0);
  return out;
}

function isHiddenByFold(row: Row, s: SubItems, folded: ReadonlySet<string>, rows: Row[]): boolean {
  const byId = new Map(rows.map((r) => [r.id, r]));
  let p = parentOf(row, s);
  for (let i = 0; p && i <= rows.length; i++) {
    if (folded.has(p)) return true;
    const r = byId.get(p);
    p = r ? parentOf(r, s) : undefined;
  }
  return false;
}

// How many of a row's sub-items are done: a status in the "done" group, or else a ticked checkbox.
export function progressOf(db: DbData, row: Row): { done: number; total: number } | null {
  const s = subItemsOf(db);
  if (!s) return null;
  const kids = ids(row.props[s.children]).map((id) => db.rows.find((r) => r.id === id && r.trashedAt === undefined)).filter((r): r is Row => !!r);
  if (!kids.length) return null;
  const status = db.props.find((p) => p.type === 'status');
  const check = db.props.find((p) => p.type === 'checkbox');
  const isDone = (r: Row): boolean => {
    if (status) {
      const opt = status.options?.find((o) => o.id === r.props[status.id]);
      return opt?.group === 'done';
    }
    return check ? r.props[check.id] === true : false;
  };
  return { done: kids.filter(isDone).length, total: kids.length };
}
