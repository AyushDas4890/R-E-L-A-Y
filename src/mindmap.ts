// Mind maps on a whiteboard: ideas (shapes of kind `mind`) that hang from one another by `parent`. The map lays itself
// out to both sides of its first idea. Side and order come from where ideas are, so dragging one reorders the map.
import type { Shape } from './whiteboard.ts';

type Shapes = Record<string, Shape>;
const GAP_X = 64;
const GAP_Y = 18;

const parentOf = (shapes: Shapes, s: Shape): Shape | undefined => {
  const p = s.parent && Object.hasOwn(shapes, s.parent) ? shapes[s.parent] : undefined;
  return p?.kind === 'mind' ? p : undefined;
};

// The first idea of the map this one belongs to. Two people can hang ideas from each other at the same moment, so
// every walk here stops at one it has been to.
export function mindRoot(shapes: Shapes, id: string): string {
  const seen = new Set<string>();
  let s = shapes[id];
  for (let up = s && parentOf(shapes, s); up && !seen.has(up.id); up = parentOf(shapes, s)) {
    seen.add(up.id);
    s = up;
  }
  return s?.id ?? id;
}

const kidsOf = (shapes: Shapes): Map<string, Shape[]> => {
  const kids = new Map<string, Shape[]>();
  for (const s of Object.values(shapes)) {
    if (s.kind !== 'mind' || !parentOf(shapes, s)) continue;
    kids.set(s.parent!, [...(kids.get(s.parent!) ?? []), s]);
  }
  for (const list of kids.values()) list.sort((a, b) => a.y - b.y || a.z - b.z);
  return kids;
};

// An idea and everything under it.
export function mindBranch(shapes: Shapes, id: string): string[] {
  const kids = kidsOf(shapes);
  const out = new Set([id]);
  for (const at of out) for (const k of kids.get(at) ?? []) out.add(k.id);
  return [...out];
}

const isLeft = (root: Shape, s: Shape): boolean => s.x + s.w / 2 < root.x + root.w / 2;

// Which side of the map an idea is on: that of the branch it hangs from.
export function mindSide(shapes: Shapes, id: string): 'left' | 'right' {
  const root = shapes[mindRoot(shapes, id)];
  const seen = new Set<string>();
  let s = shapes[id];
  while (s && s.parent !== root.id && parentOf(shapes, s) && !seen.has(s.id)) {
    seen.add(s.id);
    s = parentOf(shapes, s)!;
  }
  return s && s.id !== root.id && isLeft(root, s) ? 'left' : 'right';
}

// Where a new idea under `parentId` starts out, before the map is laid out: last on the emptier side for a branch,
// just after `after` for a sibling.
export function mindSpot(shapes: Shapes, parentId: string, size: { w: number; h: number }, after?: string): { x: number; y: number } {
  const parent = shapes[parentId];
  const kids = kidsOf(shapes).get(parentId) ?? [];
  const root = mindRoot(shapes, parentId);
  let left = mindSide(shapes, parentId) === 'left';
  if (after && Object.hasOwn(shapes, after)) left = mindSide(shapes, after) === 'left';
  else if (parentId === root) {
    const n = kids.filter((k) => isLeft(parent, k)).length;
    left = n < kids.length - n;
  }
  const side = kids.filter((k) => parentId !== root || isLeft(parent, k) === left);
  const prev = after ? shapes[after] : side.at(-1);
  return { x: left ? parent.x - GAP_X - size.w : parent.x + parent.w + GAP_X, y: prev ? prev.y + 0.5 : parent.y + parent.h / 2 - size.h / 2 };
}

// New places for the ideas of a map; the first idea stays where it is. Only what moves is returned.
export function layoutMind(shapes: Shapes, rootId: string): Record<string, { x: number; y: number }> {
  const root = shapes[rootId];
  if (!root) return {};
  const kids = kidsOf(shapes);
  const out: Record<string, { x: number; y: number }> = {};
  const seen = new Set([rootId]);
  const under = (s: Shape): Shape[] => (kids.get(s.id) ?? []).filter((k) => !seen.has(k.id));
  const heights = new Map<string, number>();
  const measure = (s: Shape): number => {
    seen.add(s.id);
    const list = under(s);
    for (const k of list) seen.add(k.id);
    const inner = list.reduce((n, k) => n + measure(k), 0) + GAP_Y * Math.max(0, list.length - 1);
    const h = Math.max(s.h, inner);
    heights.set(s.id, h);
    return h;
  };
  const first = under(root);
  for (const k of first) seen.add(k.id);
  for (const k of first) measure(k);
  const place = (list: Shape[], from: Shape, x: number, w: number, left: boolean, mid: number) => {
    const total = list.reduce((n, k) => n + heights.get(k.id)!, 0) + GAP_Y * Math.max(0, list.length - 1);
    let y = mid - total / 2;
    for (const k of list) {
      const h = heights.get(k.id)!;
      const kx = left ? x - GAP_X - k.w : x + w + GAP_X;
      const at = { x: Math.round(kx), y: Math.round(y + h / 2 - k.h / 2) };
      if (Math.abs(at.x - k.x) > 0.5 || Math.abs(at.y - k.y) > 0.5) out[k.id] = at;
      place((kids.get(k.id) ?? []).filter((c) => heights.has(c.id) && c.parent === k.id && c.id !== from.id), k, kx, k.w, left, y + h / 2);
      y += h + GAP_Y;
    }
  };
  const mid = root.y + root.h / 2;
  place(first.filter((k) => isLeft(root, k)), root, root.x, root.w, true, mid);
  place(first.filter((k) => !isLeft(root, k)), root, root.x, root.w, false, mid);
  return out;
}

// The curves that join ideas, as SVG paths.
export function mindLines(shapes: Shapes): { id: string; d: string; color: Shape['stroke'] }[] {
  const out: { id: string; d: string; color: Shape['stroke'] }[] = [];
  for (const s of Object.values(shapes)) {
    const p = s.kind === 'mind' ? parentOf(shapes, s) : undefined;
    if (!p) continue;
    const left = isLeft(p, s);
    const x1 = left ? p.x : p.x + p.w;
    const x2 = left ? s.x + s.w : s.x;
    const y1 = p.y + p.h / 2;
    const y2 = s.y + s.h / 2;
    const bend = (x1 + x2) / 2;
    out.push({ id: s.id, d: `M${x1} ${y1} C${bend} ${y1} ${bend} ${y2} ${x2} ${y2}`, color: s.stroke });
  }
  return out;
}
