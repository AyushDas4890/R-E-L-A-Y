// Putting things on a whiteboard in order: groups, lining up, even gaps, a tidy grid, the guides a drag snaps to, and
// finding words. Everything here works on plain shapes, so the view and the tests share it.
import { bounds, carried, isContainer, type BoardDoc, type Box, type Shape } from './whiteboard.ts';
import { mindBranch } from './mindmap.ts';

type Shapes = Record<string, Shape>;
export type Arrange = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom' | 'spreadH' | 'spreadV' | 'tidy';
export interface Move { id: string; dx: number; dy: number }
export interface Guide { x1: number; y1: number; x2: number; y2: number }
interface Unit { ids: string[]; box: Box }

const GAP = 24;

export function around(boxes: Box[]): Box {
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
}

// These shapes and everything grouped with them.
export function withGroups(ids: string[], shapes: Shapes): string[] {
  const groups = new Set(ids.map((id) => shapes[id]?.group).filter(Boolean));
  if (!groups.size) return ids;
  return [...new Set([...ids, ...Object.values(shapes).filter((s) => s.group && groups.has(s.group)).map((s) => s.id)])];
}

// What moves as one: a group, a frame with what is in it, a mind map, or a single shape. Arrows are left out, since
// they follow what they join; so is anything locked.
export function unitsOf(ids: string[], shapes: Shapes): Unit[] {
  const taken = new Set<string>();
  const out: Unit[] = [];
  const list = ids.map((id) => shapes[id]).filter((s) => s && !s.locked && s.kind !== 'arrow' && !(s.kind === 'mind' && s.parent && shapes[s.parent]));
  // Frames and sections first, so that what lies in one goes with it.
  list.sort((a, b) => Number(isContainer(b.kind)) - Number(isContainer(a.kind)) || b.w * b.h - a.w * a.h);
  for (const s of list) {
    if (taken.has(s.id)) continue;
    const whole = withGroups([s.id], shapes).flatMap((id) => (shapes[id].kind === 'mind' ? mindBranch(shapes, id) : [id]));
    const solid = whole.filter((id) => shapes[id].kind !== 'arrow' && !shapes[id].locked);
    const all = carried(whole, shapes).filter((id) => !taken.has(id));
    for (const id of all) taken.add(id);
    out.push({ ids: all, box: around(solid.map((id) => bounds(shapes[id], shapes))) });
  }
  return out;
}

// Rows as an eye reads them: what starts above the middle of a row's first one is in that row.
function rowsOf(units: Unit[]): Unit[][] {
  const rows: Unit[][] = [];
  for (const u of [...units].sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x)) {
    const row = rows.at(-1);
    if (row && u.box.y < row[0].box.y + row[0].box.h / 2) row.push(u);
    else rows.push([u]);
  }
  return rows.map((r) => r.sort((a, b) => a.box.x - b.box.x));
}

export function arrange(how: Arrange, ids: string[], shapes: Shapes): Move[] {
  const units = unitsOf(ids, shapes);
  if (units.length < 2) return [];
  const all = around(units.map((u) => u.box));
  const moves: Move[] = [];
  const to = (u: Unit, x: number, y: number) => {
    const dx = x - u.box.x;
    const dy = y - u.box.y;
    if (dx || dy) for (const id of u.ids) moves.push({ id, dx, dy });
  };
  if (how === 'spreadH' || how === 'spreadV') {
    const [at, size] = how === 'spreadH' ? (['x', 'w'] as const) : (['y', 'h'] as const);
    // The outer two stay; the ones between get equal gaps.
    const line = [...units].sort((a, b) => a.box[at] - b.box[at] || a.box[size] - b.box[size]);
    const first = line[0].box[at];
    const last = line.at(-1)!.box;
    const gap = (last[at] + last[size] - first - line.reduce((n, u) => n + u.box[size], 0)) / (line.length - 1);
    let next = first;
    for (const u of line) {
      to(u, at === 'x' ? next : u.box.x, at === 'y' ? next : u.box.y);
      next += u.box[size] + gap;
    }
    return moves;
  }
  if (how === 'tidy') {
    const rows = rowsOf(units);
    const cols = Math.max(...rows.map((r) => r.length));
    const flat = rows.flat();
    const widths = Array.from({ length: cols }, (_, c) => Math.max(0, ...flat.filter((_u, i) => i % cols === c).map((u) => u.box.w)));
    let y = all.y;
    for (let i = 0; i < flat.length; i += cols) {
      const row = flat.slice(i, i + cols);
      let x = all.x;
      row.forEach((u, c) => { to(u, x, y); x += widths[c] + GAP; });
      y += Math.max(...row.map((u) => u.box.h)) + GAP;
    }
    return moves;
  }
  for (const u of units) {
    const { w, h } = u.box;
    const x = how === 'left' ? all.x : how === 'center' ? all.x + (all.w - w) / 2 : how === 'right' ? all.x + all.w - w : u.box.x;
    const y = how === 'top' ? all.y : how === 'middle' ? all.y + (all.h - h) / 2 : how === 'bottom' ? all.y + all.h - h : u.box.y;
    to(u, x, y);
  }
  return moves;
}

// How far a dragged box should jump to line up with the others, and the lines that show it. `edges` limits which of
// its sides may jump (0 near, 0.5 middle, 1 far), for resizing.
export function snapTo(box: Box, others: Box[], reach: number, edges: { x: number[]; y: number[] } = { x: [0, 0.5, 1], y: [0, 0.5, 1] }): { dx: number; dy: number; guides: Guide[] } {
  const near = (at: 'x' | 'y', size: 'w' | 'h'): number => {
    let best = Infinity;
    for (const o of others) for (const e of edges[at]) for (const f of [0, 0.5, 1]) {
      const d = o[at] + o[size] * f - (box[at] + box[size] * e);
      if (Math.abs(d) < Math.abs(best)) best = d;
    }
    return Math.abs(best) <= reach ? best : 0;
  };
  const dx = near('x', 'w');
  const dy = near('y', 'h');
  // Where each of its lines is once it has jumped.
  const xs = edges.x.map((e) => box.x + box.w * e + dx);
  const ys = edges.y.map((e) => box.y + box.h * e + dy);
  const now = { x: box.x + dx, y: box.y + dy, w: box.w, h: box.h };
  const guides = new Map<string, Guide>();
  const same = (a: number, b: number) => Math.abs(a - b) < 0.01;
  const add = (key: string, g: Guide) => {
    const was = guides.get(key);
    guides.set(key, was ? { x1: Math.min(was.x1, g.x1), y1: Math.min(was.y1, g.y1), x2: Math.max(was.x2, g.x2), y2: Math.max(was.y2, g.y2) } : g);
  };
  for (const o of others) for (const f of [0, 0.5, 1]) {
    const x = o.x + o.w * f;
    const y = o.y + o.h * f;
    if (xs.some((v) => same(v, x))) add(`x${x.toFixed(1)}`, { x1: x, x2: x, y1: Math.min(o.y, now.y), y2: Math.max(o.y + o.h, now.y + now.h) });
    if (ys.some((v) => same(v, y))) add(`y${y.toFixed(1)}`, { y1: y, y2: y, x1: Math.min(o.x, now.x), x2: Math.max(o.x + o.w, now.x + now.w) });
  }
  return { dx, dy, guides: [...guides.values()] };
}

export interface Found { id: string; page: string; pageName: string; shape: Shape }

// Shapes with these words, on every page, in reading order; the page being looked at comes first.
export function findOnBoard(doc: BoardDoc, words: string, here: string, limit = 50): Found[] {
  const parts = words.toLowerCase().split(/\s+/).filter(Boolean);
  if (!parts.length) return [];
  const pages = [...doc.pages].sort((a, b) => Number(b.id === here) - Number(a.id === here));
  return pages.flatMap((p) => Object.values(p.shapes)
    .filter((s) => { const t = `${s.text} ${s.note ?? ''} ${s.link ?? ''}`.toLowerCase(); return s.kind !== 'stamp' && parts.every((w) => t.includes(w)); })
    .sort((a, b) => a.y - b.y || a.x - b.x)
    .map((shape) => ({ id: shape.id, page: p.id, pageName: p.name, shape }))).slice(0, limit);
}
