// Placing things on a whiteboard without anyone dragging them: notes in a grid, notes gathered into sections, and the
// next step of a flowchart.
import { defaults, intersects, type Box, type Color, type Shape, type ShapeKind } from './whiteboard.ts';

export type NewId = () => string;
const NOTE = 200;
const GAP = 24;
const HEAD = 56;
export const NOTE_COLORS: Color[] = ['yellow', 'blue', 'green', 'pink', 'orange', 'violet', 'teal', 'red'];

export const make = (kind: ShapeKind, newId: NewId, over: Partial<Shape>): Shape => ({ ...defaults(kind), id: newId(), x: 0, y: 0, z: 0, ...over, kind }) as Shape;

// The point new things grow down from: under what is already in the way of `at`, so nothing is covered.
export function clearSpot(at: { x: number; y: number }, size: { w: number; h: number }, taken: Box[]): { x: number; y: number } {
  let { x, y } = at;
  for (let i = 0; i < 200; i += 1) {
    const box = { x: x - GAP / 2, y: y - GAP / 2, w: size.w + GAP, h: size.h + GAP };
    const hit = taken.find((t) => intersects(box, t));
    if (!hit) break;
    y = hit.y + hit.h + GAP;
  }
  return { x, y };
}

const columnsFor = (n: number): number => Math.max(1, Math.min(5, Math.ceil(Math.sqrt(n))));
export const gridSize = (n: number): { w: number; h: number } => {
  const cols = columnsFor(n);
  return { w: cols * NOTE + (cols - 1) * GAP, h: Math.ceil(n / cols) * (NOTE + GAP) - GAP };
};

// One note per text, in a grid whose top left corner is `at`.
export function stickyGrid(texts: string[], at: { x: number; y: number }, z: number, newId: NewId, fill: Color = 'yellow'): Shape[] {
  const cols = columnsFor(texts.length);
  return texts.map((text, i) => make('sticky', newId, { text, fill, x: at.x + (i % cols) * (NOTE + GAP), y: at.y + Math.floor(i / cols) * (NOTE + GAP), z: z + i + 1 }));
}

export interface Grouped { sections: Shape[]; moves: { id: string; x: number; y: number }[] }

// A titled section per group, side by side, with the group's notes laid out inside. Notes keep their size and colour.
export function sectionsFor(groups: { name: string; ids: string[] }[], shapes: Record<string, Shape>, at: { x: number; y: number }, minZ: number, newId: NewId): Grouped {
  const out: Grouped = { sections: [], moves: [] };
  let x = at.x;
  const used = new Set<string>();
  for (const g of groups) {
    const notes = g.ids.filter((id) => Object.hasOwn(shapes, id) && !used.has(id)).map((id) => shapes[id]);
    if (!notes.length) continue;
    for (const n of notes) used.add(n.id);
    const cols = Math.min(3, columnsFor(notes.length));
    const cell = { w: Math.max(...notes.map((n) => n.w)), h: Math.max(...notes.map((n) => n.h)) };
    const w = cols * (cell.w + GAP) + GAP;
    const h = Math.ceil(notes.length / cols) * (cell.h + GAP) + GAP + HEAD;
    out.sections.push(make('section', newId, { text: g.name, x, y: at.y, w, h, z: minZ - 1, fill: NOTE_COLORS[(out.sections.length + 1) % NOTE_COLORS.length] }));
    notes.forEach((n, i) => out.moves.push({ id: n.id, x: x + GAP + (i % cols) * (cell.w + GAP), y: at.y + HEAD + GAP + Math.floor(i / cols) * (cell.h + GAP) }));
    x += w + GAP * 2;
  }
  return out;
}

export type Side = 'top' | 'right' | 'bottom' | 'left';

// Room for a copy of `s` beside it, moved along until it covers nothing: a click on a side's dot makes the next step.
export function besideBox(s: Box, side: Side, taken: Box[]): Box {
  const gap = 80;
  const across = side === 'left' || side === 'right';
  const box = {
    x: side === 'left' ? s.x - s.w - gap : side === 'right' ? s.x + s.w + gap : s.x,
    y: side === 'top' ? s.y - s.h - gap : side === 'bottom' ? s.y + s.h + gap : s.y,
    w: s.w, h: s.h,
  };
  for (let i = 0; i < 100 && taken.some((t) => intersects(box, t)); i += 1) {
    if (across) box.y += s.h + GAP;
    else box.x += s.w + GAP;
  }
  return box;
}
