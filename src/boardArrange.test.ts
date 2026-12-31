import { test } from 'node:test';
import assert from 'node:assert/strict';
import { arrange, findOnBoard, snapTo, unitsOf, withGroups, type Move } from './boardArrange.ts';
import { applyOps, cleanShape, defaults, emptyBoard, type Shape, type ShapeKind } from './whiteboard.ts';

const shape = (id: string, x: number, y: number, over: Partial<Shape> = {}, kind: ShapeKind = 'rect'): Shape => ({ ...defaults(kind), id, x, y, z: 0, w: 100, h: 50, ...over }) as Shape;
const board = (...list: Shape[]) => Object.fromEntries(list.map((s) => [s.id, s]));
const placed = (shapes: Record<string, Shape>, moves: Move[]) => Object.fromEntries(Object.values(shapes).map((s) => { const m = moves.find((q) => q.id === s.id); return [s.id, [s.x + (m?.dx ?? 0), s.y + (m?.dy ?? 0)]]; }));

test('lining up: every side, and a locked shape stays', () => {
  const s = board(shape('a', 0, 0), shape('b', 50, 100, { w: 200 }), shape('c', 500, 500, { locked: true }));
  const ids = ['a', 'b', 'c'];
  assert.deepEqual(placed(s, arrange('left', ids, s)), { a: [0, 0], b: [0, 100], c: [500, 500] });
  assert.deepEqual(placed(s, arrange('right', ids, s)).a, [150, 0]);
  assert.deepEqual(placed(s, arrange('center', ids, s)), { a: [75, 0], b: [25, 100], c: [500, 500] });
  assert.deepEqual(placed(s, arrange('bottom', ids, s)).a, [0, 100]);
  assert.deepEqual(arrange('left', ['a'], s), [], 'one shape has nothing to line up with');
});

test('even gaps: the outer two stay', () => {
  const s = board(shape('a', 0, 0), shape('b', 110, 0), shape('c', 400, 0));
  assert.deepEqual(placed(s, arrange('spreadH', ['c', 'a', 'b'], s)), { a: [0, 0], b: [200, 0], c: [400, 0] });
});

test('a tidy grid keeps the reading order and never overlaps', () => {
  const s = board(shape('a', 0, 0), shape('b', 90, 10, { w: 150 }), shape('c', 20, 45, { h: 90 }), shape('d', 130, 60));
  assert.deepEqual(placed(s, arrange('tidy', ['a', 'b', 'c', 'd'], s)), { a: [0, 0], b: [124, 0], c: [0, 74], d: [124, 74] });
});

test('groups and frames move as one, and arrows are left to follow', () => {
  const s = board(shape('a', 0, 0, { group: 'g' }), shape('b', 100, 100, { group: 'g' }), shape('f', 300, 0, { w: 400, h: 400 }, 'frame'), shape('in', 320, 20), shape('r', 0, 0, {}, 'arrow'));
  assert.deepEqual(withGroups(['a'], s), ['a', 'b']);
  const units = unitsOf(['a', 'b', 'f', 'in', 'r'], s);
  assert.deepEqual(units.map((u) => u.ids.sort()), [['f', 'in'], ['a', 'b']]);
  const at = placed(s, arrange('left', ['a', 'b', 'f', 'in'], s));
  assert.deepEqual([at.f, at.in, at.b], [[0, 0], [20, 20], [100, 100]]);
});

test('snapping: within reach it jumps and shows a line, out of reach it does not', () => {
  const other = { x: 0, y: 0, w: 100, h: 100 };
  const near = snapTo({ x: 3, y: 300, w: 60, h: 60 }, [other], 6);
  assert.deepEqual([near.dx, near.dy], [-3, 0]);
  assert.deepEqual(near.guides, [{ x1: 0, x2: 0, y1: 0, y2: 360 }]);
  const far = snapTo({ x: 220, y: 300, w: 60, h: 60 }, [other], 6);
  assert.deepEqual([far.dx, far.dy, far.guides], [0, 0, []]);
  const side = snapTo({ x: 40, y: 300, w: 57, h: 60 }, [other], 6, { x: [1], y: [] });
  assert.deepEqual([side.dx, side.dy], [3, 0], 'only the pulled side counts');
});

test('finding words on every page, this page first', () => {
  const doc = emptyBoard();
  applyOps(doc, [
    { op: 'addPage', page: 'p2', name: 'Later' },
    { op: 'put', page: 'p1', shape: shape('a', 0, 0, { text: 'Launch plan' }) },
    { op: 'put', page: 'p2', shape: shape('b', 0, 0, { text: 'plan the LAUNCH party' }) },
    { op: 'put', page: 'p2', shape: shape('c', 0, 0, { text: 'budget' }) },
  ]);
  assert.deepEqual(findOnBoard(doc, 'launch plan', 'p2').map((f) => f.id), ['b', 'a']);
  assert.deepEqual(findOnBoard(doc, '  ', 'p1'), []);
});

test('a group is kept with the shape, can be cleared, and a bad one is dropped', () => {
  assert.equal(cleanShape(shape('a', 0, 0, { group: 'g1' }))!.group, 'g1');
  assert.equal(cleanShape({ ...shape('a', 0, 0), group: '<x>' })!.group, undefined);
  const doc = emptyBoard();
  applyOps(doc, [{ op: 'put', page: 'p1', shape: shape('a', 0, 0) }, { op: 'patch', page: 'p1', id: 'a', patch: { group: 'g1' } }]);
  assert.equal(doc.pages[0].shapes.a.group, 'g1');
  applyOps(doc, [{ op: 'patch', page: 'p1', id: 'a', patch: { group: undefined } }]);
  assert.equal(doc.pages[0].shapes.a.group, undefined);
});
