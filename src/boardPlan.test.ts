// Mind maps, templates and the layouts that place things on a board by themselves.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { besideBox, clearSpot, sectionsFor, stickyGrid } from './boardLayout.ts';
import { BOARD_TEMPLATES, fromTemplate, templatesFor, templateSize } from './boardTemplates.ts';
import { embedFor, oneLink } from './boardEmbeds.ts';
import { layoutMind, mindBranch, mindLines, mindRoot, mindSide, mindSpot } from './mindmap.ts';
import { applyOps, BOARD_LIMITS, cleanShape, defaults, emptyBoard, intersects, type Shape } from './whiteboard.ts';

const ids = () => { let n = 0; return () => `n${(n += 1)}`; };
const idea = (id: string, parent: string | undefined, x: number, y: number): Shape => ({ ...defaults('mind'), id, x, y, z: 0, ...(parent ? { parent } : {}) }) as Shape;
const map = (...list: Shape[]) => Object.fromEntries(list.map((s) => [s.id, s]));

test('a mind map lays out to both sides without overlaps, and its first idea stays put', () => {
  const shapes = map(idea('root', undefined, 0, 0), idea('r1', 'root', 300, 0), idea('r2', 'root', 300, 1), idea('l1', 'root', -300, 0), idea('r1a', 'r1', 600, 0), idea('r1b', 'r1', 600, 1), idea('r1c', 'r1', 600, 2));
  const at = layoutMind(shapes, 'root');
  assert.equal(at.root, undefined);
  for (const [id, p] of Object.entries(at)) Object.assign(shapes[id], p);
  const list = Object.values(shapes);
  for (const a of list) for (const b of list) if (a !== b) assert.ok(!intersects(a, b), `${a.id} covers ${b.id}`);
  assert.ok(shapes.l1.x < 0 && shapes.r1.x > 0 && shapes.r1a.x > shapes.r1.x);
  assert.ok(shapes.r1.y < shapes.r2.y);
  assert.deepEqual(layoutMind(shapes, 'root'), {}, 'laid out already: nothing moves');
  assert.deepEqual(mindBranch(shapes, 'r1').sort(), ['r1', 'r1a', 'r1b', 'r1c']);
  assert.deepEqual([mindRoot(shapes, 'r1b'), mindSide(shapes, 'l1'), mindSide(shapes, 'r1b')], ['root', 'left', 'right']);
  assert.equal(mindLines(shapes).length, 6);
  // The next branch goes to the emptier side, a sibling right after the one it was made from.
  assert.ok(mindSpot(shapes, 'root', { w: 160, h: 48 }).x < 0);
  const spot = mindSpot(shapes, 'r1', { w: 160, h: 48 }, 'r1a');
  assert.ok(spot.y > shapes.r1a.y && spot.y < shapes.r1b.y);
});

test('ideas that hang from each other, or from something gone, don’t hang the page', () => {
  const loop = map(idea('a', 'b', 0, 0), idea('b', 'a', 300, 0), idea('c', 'gone', 0, 300));
  const root = mindRoot(loop, 'a');
  assert.ok(root === 'a' || root === 'b');
  layoutMind(loop, root);
  assert.equal(mindBranch(loop, 'a').length, 2);
  assert.equal(mindRoot(loop, 'c'), 'c');
  assert.equal(mindSide(loop, 'c'), 'right');
});

test('every template builds shapes the board accepts, at the place asked for', () => {
  for (const t of BOARD_TEMPLATES) {
    const list = fromTemplate(t, { x: 1000, y: 500 }, 7, ids());
    assert.ok(list.length <= BOARD_LIMITS.opsPerBatch);
    const doc = emptyBoard();
    assert.equal(applyOps(doc, list.map((shape) => ({ op: 'put', page: 'p1', shape }))).length, list.length, t.id);
    for (const s of list) assert.deepEqual(cleanShape(s), s, `${t.id}: ${s.kind} is changed by cleaning`);
    const solid = list.filter((s) => s.kind !== 'arrow');
    assert.deepEqual([Math.min(...solid.map((s) => s.x)), Math.min(...solid.map((s) => s.y))], [1000, 500]);
    assert.ok(templateSize(t).w > 0);
  }
});

test('a board’s title brings the templates that fit it to the front', () => {
  assert.equal(templatesFor('Sprint 12 retro').list[0].id, 'retro');
  assert.equal(templatesFor('Sprint 12 retro').fits, 1);
  assert.deepEqual([templatesFor('').fits, templatesFor('').list.length], [0, BOARD_TEMPLATES.length]);
});

test('notes are placed clear of what is there, and gathered into sections once each', () => {
  assert.deepEqual(clearSpot({ x: 0, y: 0 }, { w: 100, h: 100 }, [{ x: 0, y: 0, w: 200, h: 200 }]), { x: 0, y: 224 });
  const notes = stickyGrid(['a', 'b', 'c', 'd', 'e'], { x: 0, y: 0 }, 0, ids());
  for (const a of notes) for (const b of notes) if (a !== b) assert.ok(!intersects(a, b));
  const shapes = map(...notes);
  const { sections, moves } = sectionsFor([{ name: 'One', ids: ['n1', 'n2', 'gone'] }, { name: 'Two', ids: ['n2', 'n3'] }, { name: 'None', ids: ['gone'] }], shapes, { x: 0, y: 900 }, 0, ids());
  assert.deepEqual(sections.map((s) => s.text), ['One', 'Two']);
  assert.deepEqual(moves.map((m) => m.id), ['n1', 'n2', 'n3'], 'a note named twice stays in the first group');
  assert.ok(moves.every((m) => sections.some((s) => m.x >= s.x && m.y >= s.y && m.x + 200 <= s.x + s.w && m.y + 200 <= s.y + s.h)));
});

test('the next step of a flowchart lands beside the last, not on another shape', () => {
  const s = { x: 0, y: 0, w: 100, h: 60 };
  assert.deepEqual(besideBox(s, 'right', []), { x: 180, y: 0, w: 100, h: 60 });
  assert.deepEqual(besideBox(s, 'right', [{ x: 180, y: 0, w: 100, h: 60 }]), { x: 180, y: 84, w: 100, h: 60 });
  assert.deepEqual(besideBox(s, 'top', []), { x: 0, y: -140, w: 100, h: 60 });
});

test('links that play in a card, and those that stay a link', () => {
  const src = (l: string) => embedFor(l)?.src;
  assert.equal(src('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=3'), 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
  assert.equal(src('https://youtu.be/dQw4w9WgXcQ'), 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
  assert.equal(src('https://vimeo.com/123456789'), 'https://player.vimeo.com/video/123456789');
  assert.equal(src('https://www.figma.com/file/AbCdEfGhIjKl/Name?node-id=1-2'), 'https://embed.figma.com/design/AbCdEfGhIjKl?embed-host=relay&node-id=1-2');
  for (const l of ['https://youtube.com.evil.test/watch?v=dQw4w9WgXcQ', 'https://www.youtube.com/watch?v="><script>', 'https://example.com/', 'javascript:alert(1)', 'nope', '']) assert.equal(embedFor(l), null, l);
  assert.equal(oneLink(' https://a.test/x '), 'https://a.test/x');
  for (const l of ['see https://a.test', 'https://', 'ftp://a.test']) assert.equal(oneLink(l), null, l);
});
