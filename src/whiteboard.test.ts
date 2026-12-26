import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOps, arrowPoints, BOARD_LIMITS, boardText, cleanBoard, cleanShape, defaults, edgePoint, emptyBoard, inverseOps, type BoardDoc, type Shape } from './whiteboard.ts';

const shape = (id: string, over: Partial<Shape> = {}): Shape => ({ id, x: 0, y: 0, z: 0, ...defaults('rect'), ...over }) as Shape;

test('shapes are cleaned: bad kinds, ids and numbers are refused, the rest filled in', () => {
  assert.equal(cleanShape({ id: 'a', kind: 'blob', x: 0, y: 0 }), null);
  assert.equal(cleanShape({ id: '__proto__', kind: 'rect', x: 0, y: 0 }), null);
  assert.equal(cleanShape({ id: 'a', kind: 'rect', x: 'left', y: 0 }), null);
  const s = cleanShape({ id: 'a', kind: 'sticky', x: 5, y: 6, w: -3, fill: 'plaid', text: 'x'.repeat(9000), link: 'javascript:alert(1)' })!;
  assert.deepEqual([s.w, s.h, s.fill, s.text.length, s.link], [0, 200, 'yellow', BOARD_LIMITS.text, undefined]);
  const a = cleanShape({ id: 'r', kind: 'arrow', x: 0, y: 0, from: { shape: 'a', x: 1, y: 2 }, to: { x: 'no' } })!;
  assert.deepEqual(a.from, { shape: 'a', x: 1, y: 2 });
  assert.deepEqual(a.to, { x: 100, y: 0 }, 'a broken end falls back to a point');
  const d = cleanShape({ id: 'd', kind: 'draw', x: 0, y: 0, points: [[1, 2], [3, 'x'], [NaN, 1], [4.123, 5.678]] })!;
  assert.deepEqual(d.points, [[1, 2], [4.1, 5.7]]);
});

test('ops: put, patch, remove and pages, each checked on its own', () => {
  const doc = emptyBoard();
  const done = applyOps(doc, [
    { op: 'put', page: 'p1', shape: shape('a', { text: 'RELAY' }) },
    { op: 'put', page: 'p1', shape: shape('b', { x: 400, text: 'DEPLOYMENT' }) },
    { op: 'put', page: 'nope', shape: shape('c') },
    { op: 'patch', page: 'p1', id: 'a', patch: { x: 10, kind: 'ellipse', id: 'zz', fill: 'blue' } },
    { op: 'put', page: 'p1', shape: { ...shape('arrow'), kind: 'arrow', from: { shape: 'a', x: 0, y: 0 }, to: { shape: 'b', x: 0, y: 0 } } },
    { op: 'addPage', page: 'p2', name: '  Ideas  ' },
    { op: 'addPage', page: 'p2', name: 'Again' },
    { op: 'renamePage', page: 'p1', name: 'Plan' },
  ]);
  assert.deepEqual(done.map((o) => o.op), ['put', 'put', 'patch', 'put', 'addPage', 'renamePage']);
  const a = doc.pages[0].shapes.a;
  assert.deepEqual([a.x, a.kind, a.id, a.fill], [10, 'rect', 'a', 'blue'], 'kind and id never change');
  assert.deepEqual(done[2], { op: 'patch', page: 'p1', id: 'a', patch: { x: 10, fill: 'blue' } });
  assert.deepEqual(doc.pages.map((p) => p.name), ['Plan', 'Ideas']);
  // Removing a shape lets go of arrows pointing at it.
  applyOps(doc, [{ op: 'remove', page: 'p1', ids: ['b'] }]);
  assert.equal(doc.pages[0].shapes.arrow.to?.shape, undefined);
  assert.equal(doc.pages[0].shapes.arrow.from?.shape, 'a');
  // The last page stays.
  applyOps(doc, [{ op: 'removePage', page: 'p2' }, { op: 'removePage', page: 'p1' }]);
  assert.equal(doc.pages.length, 1);
});

test('a locked shape takes only the change that unlocks it', () => {
  const doc = emptyBoard();
  applyOps(doc, [{ op: 'put', page: 'p1', shape: shape('a', { locked: true }) }]);
  assert.deepEqual(applyOps(doc, [{ op: 'patch', page: 'p1', id: 'a', patch: { x: 50 } }, { op: 'remove', page: 'p1', ids: ['a'] }]), []);
  assert.deepEqual(applyOps(doc, [{ op: 'patch', page: 'p1', id: 'a', patch: { locked: false, x: 5 } }]), [], 'not together with other changes');
  assert.equal(applyOps(doc, [{ op: 'patch', page: 'p1', id: 'a', patch: { locked: false } }]).length, 1);
  assert.equal(applyOps(doc, [{ op: 'patch', page: 'p1', id: 'a', patch: { x: 50 } }]).length, 1);
});

test('undo: the inverse ops bring the board back', () => {
  const doc: BoardDoc = emptyBoard();
  applyOps(doc, [{ op: 'put', page: 'p1', shape: shape('a', { text: 'one' }) }, { op: 'put', page: 'p1', shape: shape('b') }]);
  const before = structuredClone(doc);
  const done = applyOps(doc, [
    { op: 'patch', page: 'p1', id: 'a', patch: { text: 'two', x: 30 } },
    { op: 'remove', page: 'p1', ids: ['b'] },
    { op: 'put', page: 'p1', shape: shape('c') },
    { op: 'addPage', page: 'p2', name: 'More' },
  ]);
  applyOps(doc, inverseOps(before, done));
  assert.deepEqual(doc, before);
});

test('arrows meet the outline of the shapes they join', () => {
  const box = shape('a', { x: 0, y: 0, w: 100, h: 100 });
  assert.deepEqual(edgePoint(box, 200, 50), { x: 100, y: 50 });
  const round = shape('e', { kind: 'ellipse', x: 0, y: 0, w: 100, h: 50 });
  assert.deepEqual(edgePoint(round, 50, 200), { x: 50, y: 50 });
  const right = shape('b', { x: 300, y: 0, w: 100, h: 100 });
  const arrow = { ...shape('r'), kind: 'arrow' as const, from: { shape: 'a', x: 0, y: 0 }, to: { shape: 'b', x: 0, y: 0 } };
  assert.deepEqual(arrowPoints(arrow, { a: box, b: right }), { x1: 100, y1: 50, x2: 300, y2: 50 });
});

test('stored boards are cleaned, and their text can be searched', () => {
  const doc = cleanBoard({ pages: [{ id: 'p1', name: 'Plan', shapes: { a: { id: 'a', kind: 'rect', x: 0, y: 0, text: 'RELAY' }, b: { id: 'b', kind: 'bad' } } }, { id: 'p1' }, { id: 'bad id!' }] });
  assert.equal(doc.pages.length, 1);
  assert.deepEqual(Object.keys(doc.pages[0].shapes), ['a']);
  assert.equal(boardText(doc), 'Plan\nRELAY');
  assert.deepEqual(cleanBoard(null), emptyBoard());
});

test('undoing a delete joins the arrows back to the shape', () => {
  const doc = emptyBoard();
  applyOps(doc, [
    { op: 'put', page: 'p1', shape: shape('a') },
    { op: 'put', page: 'p1', shape: shape('b', { x: 400 }) },
    { op: 'put', page: 'p1', shape: { ...defaults('arrow'), id: 'r', x: 0, y: 0, z: 1, from: { shape: 'a', x: 90, y: 55 }, to: { shape: 'b', x: 490, y: 55 } } },
  ]);
  const before = structuredClone(doc);
  const done = applyOps(doc, [{ op: 'remove', page: 'p1', ids: ['b'] }]);
  assert.equal(doc.pages[0].shapes.r.to?.shape, undefined);
  applyOps(doc, inverseOps(before, done));
  assert.deepEqual(doc.pages[0].shapes.r.to, { shape: 'b', x: 490, y: 55 });
  assert.equal(doc.pages[0].shapes.r.from?.shape, 'a');
});
