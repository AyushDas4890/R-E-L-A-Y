// Whiteboards: a page kind whose body is a set of canvas pages, each holding shapes (boxes, ellipses, diamonds,
// sticky notes, text, frames, freehand strokes and arrows). Every change is a small op; the server and the
// client apply the same ops with the same checks, so what one person draws appears as is for everyone else.

export type ShapeKind = 'rect' | 'ellipse' | 'diamond' | 'sticky' | 'text' | 'frame' | 'draw' | 'arrow';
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

export const BOARD_LIMITS = { pages: 20, shapes: 3000, text: 5000, points: 4000, opsPerBatch: 500, coord: 1_000_000, size: 100_000, pageName: 60 } as const;

export const COLORS: Color[] = ['gray', 'white', 'black', 'red', 'orange', 'yellow', 'green', 'teal', 'blue', 'violet', 'pink', 'none'];
const KINDS: ShapeKind[] = ['rect', 'ellipse', 'diamond', 'sticky', 'text', 'frame', 'draw', 'arrow'];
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
    case 'sticky': return { ...base, kind, w: 200, h: 200, fill: 'yellow', stroke: 'none', align: 'left' };
    case 'text': return { ...base, kind, w: 220, h: 40, fill: 'none', stroke: 'none', align: 'left' };
    case 'frame': return { ...base, kind, w: 640, h: 420, fill: 'none', stroke: 'gray', text: 'Frame', align: 'left' };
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
  if (shape.kind === 'draw') {
    shape.points = (Array.isArray(s.points) ? s.points : [])
      .slice(0, BOARD_LIMITS.points)
      .filter((p): p is [number, number] => Array.isArray(p) && p.length === 2 && p.every((n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= BOARD_LIMITS.size))
      .map(([px, py]) => [Math.round(px * 10) / 10, Math.round(py * 10) / 10]);
  }
  if (shape.kind === 'arrow') {
    shape.from = cleanEnd(s.from) ?? { x, y };
    shape.to = cleanEnd(s.to) ?? { x: x + 100, y };
    shape.head = s.head !== false;
  }
  return shape;
}

// The fields a patch may change; anything else (id, kind) is ignored.
const PATCHABLE: (keyof Shape)[] = ['x', 'y', 'w', 'h', 'text', 'fill', 'stroke', 'font', 'size', 'bold', 'italic', 'align', 'dashed', 'locked', 'z', 'link', 'points', 'from', 'to', 'head'];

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
      const applied: Partial<Shape> = {};
      for (const k of Object.keys(patch) as (keyof Shape)[]) (applied as Record<string, unknown>)[k] = shape[k];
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
      for (const k of Object.keys(o.patch) as (keyof Shape)[]) (back as Record<string, unknown>)[k] = structuredClone(prev[k]);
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

// Where a line from a shape's centre towards (tx, ty) leaves its outline, so arrows meet edges, not centres.
export function edgePoint(s: Shape, tx: number, ty: number): { x: number; y: number } {
  const c = center(s);
  const dx = tx - c.x;
  const dy = ty - c.y;
  if (!dx && !dy) return c;
  const rx = Math.max(s.w / 2, 1);
  const ry = Math.max(s.h / 2, 1);
  let t: number;
  if (s.kind === 'ellipse') t = 1 / Math.sqrt((dx * dx) / (rx * rx) + (dy * dy) / (ry * ry));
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

// The box a shape covers on the canvas (arrows and strokes by their points).
export function bounds(s: Shape, shapes: Record<string, Shape>): Box {
  if (s.kind === 'arrow') {
    const p = arrowPoints(s, shapes);
    return { x: Math.min(p.x1, p.x2), y: Math.min(p.y1, p.y2), w: Math.abs(p.x2 - p.x1), h: Math.abs(p.y2 - p.y1) };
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
export const boardText = (doc: BoardDoc): string => doc.pages.flatMap((p) => [p.name, ...Object.values(p.shapes).map((s) => s.text)]).filter(Boolean).join('\n');
