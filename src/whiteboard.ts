// Whiteboards: a page kind whose body is a set of canvas pages, each holding shapes (boxes, ellipses, diamonds,
// triangles, sticky notes, text, frames, sections, freehand strokes, arrows, stamps, pictures, files, link cards, live
// databases and mind map ideas). Every change is a small op; the server and the
// client apply the same ops with the same checks, so what one person draws appears as is for everyone else.

export type ShapeKind =
  | 'rect' | 'ellipse' | 'diamond' | 'triangle' | 'sticky' | 'text' | 'frame' | 'section' | 'draw' | 'arrow'
  | 'stamp' | 'image' | 'file' | 'embed' | 'data' | 'mind';
export type Color = 'gray' | 'white' | 'black' | 'red' | 'orange' | 'yellow' | 'green' | 'teal' | 'blue' | 'violet' | 'pink' | 'none';
export type Font = 'body' | 'heading' | 'mono' | 'hand';
export type Size = 's' | 'm' | 'l' | 'xl';
export type Align = 'left' | 'center' | 'right';
// Where an arrow starts or ends: on a shape (it follows the shape) or at a free point.
export interface End { shape?: string; x: number; y: number }

export interface Shape {
  id: string;
  kind: ShapeKind;
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
  fill: Color;
  stroke: Color;
  font: Font;
  size: Size;
  bold: boolean;
  italic: boolean;
  align: Align;
  dashed: boolean;
  locked: boolean;
  // Stacking order: higher draws on top.
  z: number;
  // A link the shape opens.
  link?: string;
  // Freehand points, relative to x/y.
  points?: [number, number][];
  // Arrows: both ends, and whether the end has a head.
  from?: End;
  to?: End;
  head?: boolean;
  // Arrows: turns corners instead of going straight.
  elbow?: boolean;
  // Strokes: drawn with the highlighter.
  marker?: boolean;
  // Pictures, files and link cards: the address of the picture or file. Named `url` so that links to uploads are
  // renewed on the way out (server/links.ts).
  url?: string;
  // Files and link cards: the small line under the name (a size, a site).
  note?: string;
  // A live database: its page id.
  ref?: string;
  // Mind map ideas: the idea this one hangs from.
  parent?: string;
  // Shapes with the same group are picked and moved together.
  group?: string;
  // The task this note became: a row of a database.
  task?: { db: string; row: string };
}

export interface BoardPage { id: string; name: string; shapes: Record<string, Shape> }
export interface BoardDoc { pages: BoardPage[] }

export type BoardOp =
  | { op: 'put'; page: string; shape: Shape }
  | { op: 'patch'; page: string; id: string; patch: Partial<Shape> }
  | { op: 'remove'; page: string; ids: string[] }
  | { op: 'addPage'; page: string; name: string }
  | { op: 'renamePage'; page: string; name: string }
  | { op: 'removePage'; page: string };

export const BOARD_LIMITS = { pages: 20, shapes: 3000, text: 5000, points: 4000, opsPerBatch: 500, coord: 1_000_000, size: 100_000, pageName: 60, note: 200 } as const;

export const COLORS: Color[] = ['gray', 'white', 'black', 'red', 'orange', 'yellow', 'green', 'teal', 'blue', 'violet', 'pink', 'none'];
const KINDS: ShapeKind[] = ['rect', 'ellipse', 'diamond', 'triangle', 'sticky', 'text', 'frame', 'section', 'draw', 'arrow', 'stamp', 'image', 'file', 'embed', 'data', 'mind'];
// Kinds that carry what lies inside them.
export const isContainer = (k: ShapeKind): boolean => k === 'frame' || k === 'section';
const FONTS: Font[] = ['body', 'heading', 'mono', 'hand'];
const SIZES: Size[] = ['s', 'm', 'l', 'xl'];
const ALIGNS: Align[] = ['left', 'center', 'right'];
const ID_RE = /^[\w-]{1,64}$/;
const SPECIAL = new Set(['__proto__', 'constructor', 'prototype']);
export const okId = (v: unknown): v is string => typeof v === 'string' && ID_RE.test(v) && !SPECIAL.has(v);

export const emptyBoard = (pageId = 'p1'): BoardDoc => ({ pages: [{ id: pageId, name: 'Page 1', shapes: {} }] });

// What a new shape of a kind looks like before anyone styles it.
export function defaults(kind: ShapeKind): Omit<Shape, 'id' | 'x' | 'y' | 'z'> {
  const base = { text: '', fill: 'gray' as Color, stroke: 'black' as Color, font: 'body' as Font, size: 'm' as Size, bold: false, italic: false, align: 'center' as Align, dashed: false, locked: false };
  switch (kind) {
    // Filled, without an outline, until someone gives them one.
    case 'rect': return { ...base, kind, w: 180, h: 110, stroke: 'none' };
    case 'ellipse': return { ...base, kind, w: 180, h: 120, stroke: 'none' };
    case 'diamond': return { ...base, kind, w: 160, h: 140, stroke: 'none' };
    case 'triangle': return { ...base, kind, w: 170, h: 150, stroke: 'none' };
    case 'sticky': return { ...base, kind, w: 200, h: 200, fill: 'yellow', stroke: 'none', align: 'left' };
    case 'text': return { ...base, kind, w: 220, h: 40, fill: 'none', stroke: 'none', align: 'left' };
    case 'frame': return { ...base, kind, w: 640, h: 420, fill: 'none', stroke: 'gray', text: 'Frame', align: 'left' };
    case 'section': return { ...base, kind, w: 640, h: 480, fill: 'blue', stroke: 'none', text: 'Section', align: 'left' };
    case 'stamp': return { ...base, kind, w: 56, h: 56, fill: 'none', stroke: 'none' };
    case 'image': return { ...base, kind, w: 360, h: 240, fill: 'none', stroke: 'none' };
    case 'file': return { ...base, kind, w: 280, h: 72, fill: 'white', stroke: 'none', align: 'left' };
    case 'embed': return { ...base, kind, w: 320, h: 240, fill: 'white', stroke: 'none', align: 'left' };
    case 'data': return { ...base, kind, w: 760, h: 440, fill: 'white', stroke: 'none', align: 'left' };
    case 'mind': return { ...base, kind, w: 160, h: 48, fill: 'white', stroke: 'violet' };
    case 'draw': return { ...base, kind, w: 1, h: 1, fill: 'none', points: [] };
    case 'arrow': return { ...base, kind, w: 0, h: 0, fill: 'none', head: true };
  }
}

const num = (v: unknown, lo: number, hi: number): number | null => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : null);
const pick = <T extends string>(v: unknown, list: readonly T[], fallback: T): T => (list.includes(v as T) ? (v as T) : fallback);

function cleanEnd(raw: unknown): End | undefined {
  const e = raw as Partial<End> | null;
  if (!e || typeof e !== 'object') return undefined;
  const x = num(e.x, -BOARD_LIMITS.coord, BOARD_LIMITS.coord);
  const y = num(e.y, -BOARD_LIMITS.coord, BOARD_LIMITS.coord);
  if (x === null || y === null) return undefined;
  return okId(e.shape) ? { shape: e.shape, x, y } : { x, y };
}

const cleanTask = (v: unknown): Shape['task'] => {
  const t = v as Shape['task'] | null;
  return t && typeof t === 'object' && okId(t.db) && okId(t.row) ? { db: t.db, row: t.row } : undefined;
};
const cleanLink = (v: unknown): string | undefined => (typeof v === 'string' && /^https?:\/\/\S+$/i.test(v) && v.length <= 2000 ? v : undefined);

// A whole shape from a client or from storage, or null when it can't be one.
export function cleanShape(raw: unknown): Shape | null {
  const s = raw as Partial<Shape> | null;
  if (!s || typeof s !== 'object' || !okId(s.id) || !KINDS.includes(s.kind as ShapeKind)) return null;
  const d = defaults(s.kind as ShapeKind);
  const x = num(s.x, -BOARD_LIMITS.coord, BOARD_LIMITS.coord);
  const y = num(s.y, -BOARD_LIMITS.coord, BOARD_LIMITS.coord);
  if (x === null || y === null) return null;
  const shape: Shape = {
    id: s.id, kind: s.kind as ShapeKind, x, y,
    w: num(s.w, 0, BOARD_LIMITS.size) ?? d.w, h: num(s.h, 0, BOARD_LIMITS.size) ?? d.h,
    text: typeof s.text === 'string' ? s.text.slice(0, BOARD_LIMITS.text) : d.text,
    fill: pick(s.fill, COLORS, d.fill), stroke: pick(s.stroke, COLORS, d.stroke), font: pick(s.font, FONTS, d.font), size: pick(s.size, SIZES, d.size),
    bold: s.bold === true, italic: s.italic === true, align: pick(s.align, ALIGNS, d.align), dashed: s.dashed === true, locked: s.locked === true,
    z: num(s.z, -1e9, 1e9) ?? 0,
  };
  const link = cleanLink(s.link);
  if (link) shape.link = link;
  const url = cleanLink(s.url);
  if (url) shape.url = url;
  if (typeof s.note === 'string' && s.note.trim()) shape.note = s.note.trim().slice(0, BOARD_LIMITS.note);
  if (okId(s.group)) shape.group = s.group;
  const task = cleanTask(s.task);
  if (task) shape.task = task;
  if (shape.kind === 'mind' && okId(s.parent) && s.parent !== s.id) shape.parent = s.parent;
  if (shape.kind === 'data') {
    // Without a database there is nothing to show.
    if (!okId(s.ref)) return null;
    shape.ref = s.ref;
  }
  if (shape.kind === 'draw') {
    if (s.marker === true) shape.marker = true;
    shape.points = (Array.isArray(s.points) ? s.points : [])
      .slice(0, BOARD_LIMITS.points)
      .filter((p): p is [number, number] => Array.isArray(p) && p.length === 2 && p.every((n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= BOARD_LIMITS.size))
      .map(([px, py]) => [Math.round(px * 10) / 10, Math.round(py * 10) / 10]);
  }
  if (shape.kind === 'arrow') {
    shape.from = cleanEnd(s.from) ?? { x, y };
    shape.to = cleanEnd(s.to) ?? { x: x + 100, y };
    shape.head = s.head !== false;
    if (s.elbow === true) shape.elbow = true;
  }
  return shape;
}

// The fields a patch may change; anything else (id, kind) is ignored.
const PATCHABLE: (keyof Shape)[] = ['x', 'y', 'w', 'h', 'text', 'fill', 'stroke', 'font', 'size', 'bold', 'italic', 'align', 'dashed', 'locked', 'z', 'link', 'points', 'from', 'to', 'head', 'elbow', 'url', 'note', 'parent', 'group', 'task'];

export function cleanPatch(raw: unknown): Partial<Shape> | null {
  if (!raw || typeof raw !== 'object') return null;
  const out: Partial<Shape> = {};
  for (const k of PATCHABLE) if (Object.hasOwn(raw, k)) (out as Record<string, unknown>)[k] = (raw as Record<string, unknown>)[k];
  return Object.keys(out).length ? out : null;
}

function pageOf(doc: BoardDoc, id: unknown): BoardPage | undefined {
  return typeof id === 'string' ? doc.pages.find((p) => p.id === id) : undefined;
}

// Applies ops in order. Each op is checked on its own; one that can't apply is skipped. Returns the ops that took
// effect, in the clean form others should apply (so what the server sends on is exactly what it stored). A locked
// shape takes no change but the one that unlocks it, and can't be removed.
export function applyOps(doc: BoardDoc, ops: unknown[]): BoardOp[] {
  const done: BoardOp[] = [];
  for (const raw of ops.slice(0, BOARD_LIMITS.opsPerBatch)) {
    const o = raw as Partial<BoardOp> & Record<string, unknown>;
    if (!o || typeof o !== 'object') continue;
    if (o.op === 'addPage') {
      const name = typeof o.name === 'string' ? o.name.trim().slice(0, BOARD_LIMITS.pageName) : '';
      if (!okId(o.page) || pageOf(doc, o.page) || doc.pages.length >= BOARD_LIMITS.pages) continue;
      const clean = name || `Page ${doc.pages.length + 1}`;
      doc.pages.push({ id: o.page, name: clean, shapes: {} });
      done.push({ op: 'addPage', page: o.page, name: clean });
      continue;
    }
    const page = pageOf(doc, o.page);
    if (!page) continue;
    if (o.op === 'renamePage') {
      const name = typeof o.name === 'string' ? o.name.trim().slice(0, BOARD_LIMITS.pageName) : '';
      if (!name) continue;
      page.name = name;
      done.push({ op: 'renamePage', page: page.id, name });
    } else if (o.op === 'removePage') {
      if (doc.pages.length <= 1) continue;
      doc.pages = doc.pages.filter((p) => p !== page);
      done.push({ op: 'removePage', page: page.id });
    } else if (o.op === 'put') {
      const shape = cleanShape(o.shape);
      if (!shape) continue;
      if (!Object.hasOwn(page.shapes, shape.id) && Object.keys(page.shapes).length >= BOARD_LIMITS.shapes) continue;
      page.shapes[shape.id] = shape;
      done.push({ op: 'put', page: page.id, shape });
    } else if (o.op === 'patch') {
      const id = typeof o.id === 'string' ? o.id : '';
      const before = Object.hasOwn(page.shapes, id) ? page.shapes[id] : undefined;
      const patch = cleanPatch(o.patch);
      if (!before || !patch) continue;
      // A locked shape only takes the patch that unlocks it.
      if (before.locked && !(patch.locked === false && Object.keys(patch).length === 1)) continue;
      const shape = cleanShape({ ...before, ...patch, id: before.id, kind: before.kind });
      if (!shape) continue;
      page.shapes[id] = shape;
      // A field that was cleared goes out as null: undefined would be lost on the way.
      const applied: Partial<Shape> = {};
      for (const k of Object.keys(patch) as (keyof Shape)[]) (applied as Record<string, unknown>)[k] = shape[k] ?? null;
      done.push({ op: 'patch', page: page.id, id, patch: applied });
    } else if (o.op === 'remove') {
      const ids = (Array.isArray(o.ids) ? o.ids : []).filter((id): id is string => typeof id === 'string' && Object.hasOwn(page.shapes, id) && !page.shapes[id].locked);
      if (!ids.length) continue;
      for (const id of ids) delete page.shapes[id];
      // Arrows that pointed at a removed shape keep their place but stop following it.
      for (const s of Object.values(page.shapes)) {
        if (s.kind !== 'arrow') continue;
        if (s.from?.shape && ids.includes(s.from.shape)) s.from = { x: s.from.x, y: s.from.y };
        if (s.to?.shape && ids.includes(s.to.shape)) s.to = { x: s.to.x, y: s.to.y };
      }
      done.push({ op: 'remove', page: page.id, ids });
    }
  }
  return done;
}

export function cleanBoard(raw: unknown): BoardDoc {
  const pages = Array.isArray((raw as BoardDoc | null)?.pages) ? (raw as BoardDoc).pages : [];
  const out: BoardDoc = { pages: [] };
  const seen = new Set<string>();
  for (const p of pages.slice(0, BOARD_LIMITS.pages)) {
    if (!p || !okId(p.id) || seen.has(p.id)) continue;
    seen.add(p.id);
    const shapes: Record<string, Shape> = {};
    for (const s of Object.values(p.shapes && typeof p.shapes === 'object' ? p.shapes : {}).slice(0, BOARD_LIMITS.shapes)) {
      const c = cleanShape(s);
      if (c) shapes[c.id] = c;
    }
    out.pages.push({ id: p.id, name: typeof p.name === 'string' && p.name.trim() ? p.name.trim().slice(0, BOARD_LIMITS.pageName) : `Page ${out.pages.length + 1}`, shapes });
  }
  return out.pages.length ? out : emptyBoard();
}

// The ops that undo `ops`, given the document as it was before them. Used for undo on the client.
export function inverseOps(before: BoardDoc, ops: BoardOp[]): BoardOp[] {
  const out: BoardOp[] = [];
  const shapeBefore = (page: string, id: string) => before.pages.find((p) => p.id === page)?.shapes[id];
  for (const o of ops) {
    if (o.op === 'put') {
      const prev = shapeBefore(o.page, o.shape.id);
      out.unshift(prev ? { op: 'put', page: o.page, shape: structuredClone(prev) } : { op: 'remove', page: o.page, ids: [o.shape.id] });
    } else if (o.op === 'patch') {
      const prev = shapeBefore(o.page, o.id);
      if (!prev) continue;
      const back: Partial<Shape> = {};
      for (const k of Object.keys(o.patch) as (keyof Shape)[]) (back as Record<string, unknown>)[k] = structuredClone(prev[k]) ?? null;
      out.unshift({ op: 'patch', page: o.page, id: o.id, patch: back });
    } else if (o.op === 'remove') {
      // Arrows let go of a removed shape, so they take hold again once it is back (this runs after the puts below).
      for (const s of Object.values(before.pages.find((p) => p.id === o.page)?.shapes ?? {})) {
        if (s.kind !== 'arrow' || s.locked || o.ids.includes(s.id)) continue;
        if ((s.from?.shape && o.ids.includes(s.from.shape)) || (s.to?.shape && o.ids.includes(s.to.shape))) out.unshift({ op: 'patch', page: o.page, id: s.id, patch: structuredClone({ from: s.from, to: s.to }) });
      }
      for (const id of o.ids) {
        const prev = shapeBefore(o.page, id);
        if (prev) out.unshift({ op: 'put', page: o.page, shape: structuredClone(prev) });
      }
    } else if (o.op === 'addPage') {
      out.unshift({ op: 'removePage', page: o.page });
    } else if (o.op === 'renamePage') {
      const prev = before.pages.find((p) => p.id === o.page);
      if (prev) out.unshift({ op: 'renamePage', page: o.page, name: prev.name });
    }
    // Removing a page is not undone here: the view asks before doing it.
  }
  return out;
}

// --- Geometry the view and the tests share ---

export interface Box { x: number; y: number; w: number; h: number }
export const center = (b: Box) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });

// Where a shape can be pulled to resize it: a corner changes both sizes, a side only its own.
export type Handle = 'n' | 'e' | 's' | 'w' | 'nw' | 'ne' | 'sw' | 'se';
const MIN_SIDE = 16;

// A box after its handle was pulled by (dx, dy). The opposite side stays put. `keep` holds the proportions, which
// only a corner can do.
export function resizeBox(o: Box, handle: Handle, dx: number, dy: number, keep = false): Box {
  let x1 = o.x, y1 = o.y, x2 = o.x + o.w, y2 = o.y + o.h;
  if (handle.includes('w')) x1 = Math.min(x1 + dx, x2 - MIN_SIDE);
  if (handle.includes('e')) x2 = Math.max(x2 + dx, x1 + MIN_SIDE);
  if (handle.includes('n')) y1 = Math.min(y1 + dy, y2 - MIN_SIDE);
  if (handle.includes('s')) y2 = Math.max(y2 + dy, y1 + MIN_SIDE);
  if (keep && handle.length === 2) {
    const h = ((x2 - x1) * Math.max(1, o.h)) / Math.max(1, o.w);
    if (handle.includes('n')) y1 = y2 - h; else y2 = y1 + h;
  }
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

// Where a line from a shape's centre towards (tx, ty) leaves its outline, so arrows meet edges, not centres.
export function edgePoint(s: Shape, tx: number, ty: number): { x: number; y: number } {
  const c = center(s);
  const dx = tx - c.x;
  const dy = ty - c.y;
  if (!dx && !dy) return c;
  const rx = Math.max(s.w / 2, 1);
  const ry = Math.max(s.h / 2, 1);
  let t: number;
  if (s.kind === 'triangle') {
    // The top half's sides are slanted, the bottom is flat.
    // Towards a slanted side from the middle, the outline is where |x| / rx = (y + ry) / (2 ry).
    const slant = Math.abs(dx) / rx - dy / (2 * ry);
    t = Math.min(dy > 0 ? ry / dy : Infinity, slant > 0 ? 0.5 / slant : Infinity);
  } else if (s.kind === 'ellipse') t = 1 / Math.sqrt((dx * dx) / (rx * rx) + (dy * dy) / (ry * ry));
  else if (s.kind === 'diamond') t = 1 / (Math.abs(dx) / rx + Math.abs(dy) / ry);
  else t = Math.min(rx / Math.abs(dx || 1e-9), ry / Math.abs(dy || 1e-9));
  return { x: c.x + dx * t, y: c.y + dy * t };
}

// An arrow's two points as drawn: ends on shapes follow them and meet their outlines.
export function arrowPoints(a: Shape, shapes: Record<string, Shape>): { x1: number; y1: number; x2: number; y2: number } {
  const from = a.from ?? { x: a.x, y: a.y };
  const to = a.to ?? { x: a.x + 100, y: a.y };
  const fs = from.shape && Object.hasOwn(shapes, from.shape) ? shapes[from.shape] : undefined;
  const ts = to.shape && Object.hasOwn(shapes, to.shape) ? shapes[to.shape] : undefined;
  const aim1 = ts ? center(ts) : to;
  const aim2 = fs ? center(fs) : from;
  const p1 = fs ? edgePoint(fs, aim1.x, aim1.y) : from;
  const p2 = ts ? edgePoint(ts, aim2.x, aim2.y) : to;
  return { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y };
}

// The corners an arrow goes through as drawn. An elbow leaves and arrives square to the sides that face each other.
export function arrowRoute(a: Shape, shapes: Record<string, Shape>): [number, number][] {
  const p = arrowPoints(a, shapes);
  if (!a.elbow) return [[p.x1, p.y1], [p.x2, p.y2]];
  const at = (e: End | undefined, x: number, y: number): { s?: Shape; b: Box } => {
    const s = e?.shape && Object.hasOwn(shapes, e.shape) ? shapes[e.shape] : undefined;
    return { s, b: s ? { x: s.x, y: s.y, w: s.w, h: s.h } : { x, y, w: 0, h: 0 } };
  };
  const from = at(a.from, p.x1, p.y1);
  const to = at(a.to, p.x2, p.y2);
  const c1 = center(from.b);
  const c2 = center(to.b);
  const across = Math.abs(c2.x - c1.x) - (from.b.w + to.b.w) / 2 >= Math.abs(c2.y - c1.y) - (from.b.h + to.b.h) / 2;
  const FAR = 1e6;
  const leave = (e: { s?: Shape; b: Box }, c: { x: number; y: number }, dir: number) => (e.s ? edgePoint(e.s, across ? c.x + dir * FAR : c.x, across ? c.y : c.y + dir * FAR) : c);
  const dir = (across ? c2.x - c1.x : c2.y - c1.y) < 0 ? -1 : 1;
  const s = leave(from, c1, dir);
  const e = leave(to, c2, -dir);
  if (across) {
    const mid = (s.x + e.x) / 2;
    return Math.abs(s.y - e.y) < 1 ? [[s.x, s.y], [e.x, e.y]] : [[s.x, s.y], [mid, s.y], [mid, e.y], [e.x, e.y]];
  }
  const mid = (s.y + e.y) / 2;
  return Math.abs(s.x - e.x) < 1 ? [[s.x, s.y], [e.x, e.y]] : [[s.x, s.y], [s.x, mid], [e.x, mid], [e.x, e.y]];
}

// Where an arrow's label sits: the middle of the line, or of an elbow's middle part.
export function routeMiddle(route: [number, number][]): { x: number; y: number } {
  const i = Math.floor((route.length - 1) / 2);
  return { x: (route[i][0] + route[i + 1][0]) / 2, y: (route[i][1] + route[i + 1][1]) / 2 };
}

// Whether a freehand stroke passes within `r` of a point (the eraser).
export function strokeNear(s: Shape, x: number, y: number, r: number): boolean {
  const pts = s.points ?? [];
  const reach = r + (s.marker ? 10 : 1.5);
  for (let i = 0; i < pts.length; i += 1) {
    const [ax, ay] = [pts[i][0] + s.x, pts[i][1] + s.y];
    const [bx, by] = i + 1 < pts.length ? [pts[i + 1][0] + s.x, pts[i + 1][1] + s.y] : [ax, ay];
    const len = (bx - ax) ** 2 + (by - ay) ** 2;
    const t = len ? Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / len)) : 0;
    if (Math.hypot(ax + t * (bx - ax) - x, ay + t * (by - ay) - y) <= reach) return true;
  }
  return false;
}

// Everything that moves with some shapes: they themselves, and what lies inside a frame or section among them.
export function carried(ids: string[], shapes: Record<string, Shape>): string[] {
  const out = new Set(ids.filter((id) => Object.hasOwn(shapes, id) && !shapes[id].locked));
  for (const id of [...out]) {
    if (!isContainer(shapes[id].kind)) continue;
    const outer = bounds(shapes[id], shapes);
    for (const s of Object.values(shapes)) if (s.id !== id && !s.locked && contains(outer, bounds(s, shapes))) out.add(s.id);
  }
  return [...out];
}

// The order frames are presented in: rows from top to bottom, each from left to right.
export function slides(shapes: Record<string, Shape>): Shape[] {
  const list = Object.values(shapes).filter((s) => isContainer(s.kind)).sort((a, b) => a.y - b.y || a.x - b.x);
  // A section inside a frame is part of that slide, not one of its own.
  const top = list.filter((s) => !list.some((o) => o.id !== s.id && contains(o, s) && !contains(s, o)));
  const rows: Shape[][] = [];
  for (const s of top) {
    const row = rows.find((r) => s.y < r[0].y + r[0].h / 2);
    if (row) row.push(s);
    else rows.push([s]);
  }
  return rows.flatMap((r) => r.sort((a, b) => a.x - b.x));
}

// The box a shape covers on the canvas (arrows and strokes by their points).
export function bounds(s: Shape, shapes: Record<string, Shape>): Box {
  if (s.kind === 'arrow') {
    const route = arrowRoute(s, shapes);
    const xs = route.map((p) => p[0]);
    const ys = route.map((p) => p[1]);
    return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
  }
  if (s.kind === 'draw' && s.points?.length) {
    const xs = s.points.map((p) => p[0]);
    const ys = s.points.map((p) => p[1]);
    return { x: s.x + Math.min(...xs), y: s.y + Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
  }
  return { x: s.x, y: s.y, w: s.w, h: s.h };
}

export const intersects = (a: Box, b: Box): boolean => a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;
export const contains = (outer: Box, inner: Box): boolean => inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;

// The text of every shape on every page, for search.
export const boardText = (doc: BoardDoc): string => doc.pages.flatMap((p) => [p.name, ...Object.values(p.shapes).filter((s) => s.kind !== 'stamp').map((s) => s.text)]).filter(Boolean).join('\n');
