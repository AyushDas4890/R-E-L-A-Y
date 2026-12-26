// A whiteboard page: an endless canvas with boxes, ellipses, diamonds, sticky notes, text, frames, freehand
// strokes and arrows that stay joined to the shapes they connect. Several canvas pages per board, pan and zoom,
// a tool bar, a style bar over the selection, undo and redo, copy and paste, and everyone's cursor live. The
// canvas is SVG drawn here (Astryx has no drawing surface); the rules are in src/whiteboard.ts.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent, type ReactNode } from 'react';
import { useRelayCtx } from '../../ctx.ts';
import { useBoard } from '../../board-store.ts';
import { confirmDialog, promptDialog } from '../../dialogs.ts';
import { usePopover } from '../ui/Popover.tsx';
import { ShareMenu } from '../pages/ShareMenu.tsx';
import { Avatar } from '../Avatar.tsx';
import {
  arrowPoints, bounds, center, contains, defaults, intersects, type BoardDoc, type BoardOp, type Box, type Color, type End, type Font, type Shape, type ShapeKind, type Size,
} from '../../whiteboard.ts';
import '../../whiteboard.css';

type Tool = 'select' | 'hand' | 'text' | 'frame' | 'sticky' | 'draw' | 'arrow' | 'rect' | 'ellipse' | 'diamond';
type Cam = { x: number; y: number; z: number };
type Pt = { x: number; y: number };
type Handle = 'nw' | 'ne' | 'sw' | 'se';
type Drag =
  | { kind: 'pan'; sx: number; sy: number; cam: Cam }
  | { kind: 'move'; start: Pt; before: BoardDoc; orig: Record<string, Shape>; moved: boolean }
  | { kind: 'resize'; id: string; handle: Handle; before: BoardDoc; orig: Box }
  | { kind: 'marquee'; start: Pt; base: string[] }
  | { kind: 'create'; tool: Tool; start: Pt }
  | { kind: 'arrow'; from: End; start: Pt }
  | { kind: 'end'; id: string; which: 'from' | 'to'; before: BoardDoc }
  | { kind: 'draw'; points: [number, number][] };

const FILL: Record<Color, string> = {
  gray: '#d9d9d9', white: '#ffffff', black: '#2b2b2b', red: '#ffb8b8', orange: '#ffd3ab', yellow: '#fff0a1', green: '#c6ecc3',
  teal: '#b4e9e1', blue: '#bfd8ff', violet: '#dccbff', pink: '#ffc8e3', none: 'transparent',
};
const LINE: Record<Color, string> = {
  gray: '#9b9b9b', white: '#ffffff', black: 'var(--wb-ink)', red: '#e5484d', orange: '#f76b15', yellow: '#d99e00', green: '#30a46c',
  teal: '#12a594', blue: '#3e7bfa', violet: '#8e4ec6', pink: '#d6409f', none: 'transparent',
};
const PALETTE: Color[] = ['gray', 'white', 'black', 'red', 'orange', 'yellow', 'green', 'teal', 'blue', 'violet', 'pink', 'none'];
const FONT_SIZE: Record<Size, number> = { s: 14, m: 18, l: 26, xl: 38 };
const FONT_FAMILY: Record<Font, string> = {
  body: 'var(--wb-font, Inter, system-ui, sans-serif)', heading: 'var(--wb-font, Inter, system-ui, sans-serif)',
  mono: 'ui-monospace, SFMono-Regular, Menlo, monospace', hand: '"Segoe Print", "Bradley Hand", "Comic Sans MS", cursive',
};
const FONT_LABEL: Record<Font, string> = { body: 'Body', heading: 'Heading', mono: 'Mono', hand: 'Hand' };
const TEXTY = (k: ShapeKind) => k !== 'arrow' && k !== 'draw';
const BOXY = (k: ShapeKind) => k === 'rect' || k === 'ellipse' || k === 'diamond' || k === 'sticky';
const textColor = (s: Shape) => (s.kind === 'text' || s.kind === 'frame' || s.fill === 'none' ? LINE[s.stroke === 'none' ? 'black' : s.stroke] : s.fill === 'black' ? '#ffffff' : '#1c1c1c');
const KIND_LABEL: Record<ShapeKind, string> = { rect: 'Rectangle', ellipse: 'Ellipse', diamond: 'Diamond', sticky: 'Sticky note', text: 'Text', frame: 'Frame', draw: 'Drawing', arrow: 'Arrow' };
// Space between a shape's edge and its words: the same while they are typed, so nothing jumps.
const padOf = (k: ShapeKind) => (k === 'sticky' ? 16 : k === 'text' ? 2 : 10);
const MOD = typeof navigator !== 'undefined' && /mac|iphone|ipad/i.test(navigator.platform) ? '⌘' : 'Ctrl ';
const nid = () => globalThis.crypto.randomUUID();
const CREATE_TOOLS: Tool[] = ['rect', 'ellipse', 'diamond', 'sticky', 'text', 'frame'];
// The first things to put on an empty board.
const STARTERS: { kind: ShapeKind; label: string; key: string }[] = [
  { kind: 'sticky', label: 'Sticky note', key: 'N' }, { kind: 'text', label: 'Text', key: 'T' }, { kind: 'rect', label: 'Shape', key: 'R' }, { kind: 'frame', label: 'Frame', key: 'F' },
];

// Small line icons for the bars, drawn here so the board needs nothing else.
const ICON: Record<string, ReactNode> = {
  select: <path d="M5 3l14 7-6 2-2 6z" />,
  hand: <path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V12M11 11V4.5a1.5 1.5 0 0 1 3 0V12M14 11.5V6a1.5 1.5 0 0 1 3 0v8a6 6 0 0 1-6 6h-1a6 6 0 0 1-5-2.7l-2.6-4a1.5 1.5 0 0 1 2.5-1.6L8 14" />,
  text: <path d="M5 5h14M12 5v14M9 19h6" />,
  frame: <path d="M8 3v18M16 3v18M3 8h18M3 16h18" />,
  sticky: <path d="M4 4h16v10l-6 6H4zM14 20v-6h6" />,
  draw: <path d="M4 20l4-1 11-11a2 2 0 0 0-3-3L5 16zM14 6l3 3" />,
  arrow: <path d="M5 19L19 5M10 5h9v9" />,
  rect: <rect x="4" y="5" width="16" height="14" rx="2" />,
  ellipse: <ellipse cx="12" cy="12" rx="9" ry="7" />,
  diamond: <path d="M12 3l9 9-9 9-9-9z" />,
  undo: <path d="M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3" />,
  redo: <path d="M15 14l5-5-5-5M20 9H10a6 6 0 0 0 0 12h3" />,
  bold: <path d="M7 4h6a4 4 0 0 1 0 8H7zM7 12h7a4 4 0 0 1 0 8H7z" />,
  italic: <path d="M10 4h8M6 20h8M14 4l-4 16" />,
  link: <path d="M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1" />,
  alignLeft: <path d="M4 6h16M4 12h10M4 18h14" />,
  alignCenter: <path d="M4 6h16M7 12h10M5 18h14" />,
  alignRight: <path d="M4 6h16M10 12h10M6 18h14" />,
  lock: <path d="M6 11h12v9H6zM8 11V8a4 4 0 0 1 8 0v3" />,
  unlock: <path d="M6 11h12v9H6zM8 11V8a4 4 0 0 1 7.5-2" />,
  dashed: <path d="M3 12h3M9 12h3M15 12h3M21 12h0" />,
  more: <path d="M5 12h.01M12 12h.01M19 12h.01" strokeWidth={3} />,
  plus: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M5 12h14" />,
  fit: <path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" />,
  chevron: <path d="M6 9l6 6 6-6" />,
  share: <path d="M12 3v12M7 8l5-5 5 5M5 14v6h14v-6" />,
};
const Svg = ({ n, size = 18 }: { n: string; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>{ICON[n]}</svg>
);

function Btn({ label, icon, on, onClick, disabled, children, className }: { label: string; icon?: string; on?: boolean; onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void; disabled?: boolean; children?: ReactNode; className?: string }) {
  return (
    <button type="button" className={`wb-btn${on ? ' on' : ''}${className ? ` ${className}` : ''}`} aria-label={label} title={label} aria-pressed={on === undefined ? undefined : on} disabled={disabled} onClick={onClick}>
      {icon && <Svg n={icon} />}{children}
    </button>
  );
}

const smooth = (pts: [number, number][]): string => {
  if (!pts.length) return '';
  if (pts.length < 3) return `M${pts[0][0]} ${pts[0][1]}${pts.slice(1).map((p) => ` L${p[0]} ${p[1]}`).join('')}`;
  let d = `M${pts[0][0]} ${pts[0][1]}`;
  for (let i = 1; i < pts.length - 1; i += 1) {
    const mx = (pts[i][0] + pts[i + 1][0]) / 2;
    const my = (pts[i][1] + pts[i + 1][1]) / 2;
    d += ` Q${pts[i][0]} ${pts[i][1]} ${mx} ${my}`;
  }
  const last = pts[pts.length - 1];
  return `${d} L${last[0]} ${last[1]}`;
};

export function WhiteboardView({ pageId }: { pageId: string }) {
  const { snap, send } = useRelayCtx();
  const b = useBoard(pageId);
  const editable = (b.level === 'edit' || b.level === 'full') && !b.meta?.locked && !b.meta?.trashedAt;
  const [pageKey, setPageKey] = useState<string | null>(null);
  const page = b.doc?.pages.find((p) => p.id === pageKey) ?? b.doc?.pages[0];
  const shapes = page?.shapes ?? {};
  const [cam, setCam] = useState<Cam>({ x: 0, y: 0, z: 1 });
  const camRef = useRef(cam);
  camRef.current = cam;
  const [tool, setTool] = useState<Tool>('select');
  const [shapeTool, setShapeTool] = useState<'rect' | 'ellipse' | 'diamond'>('rect');
  const [selected, setSelected] = useState<string[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [ghost, setGhost] = useState<{ box?: Box; line?: { a: Pt; b: Pt }; points?: [number, number][] } | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [menu, setMenu] = useState<'pages' | 'tools' | 'shapes' | 'fill' | 'line' | 'font' | 'more' | 'zoom' | null>(null);
  const [spaceDown, setSpaceDown] = useState(false);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const drag = useRef<Drag | null>(null);
  const pointers = useRef(new Map<number, Pt>());
  const pinch = useRef<{ dist: number; mid: Pt; cam: Cam } | null>(null);
  const clipboard = useRef<Shape[]>([]);
  const lastCursor = useRef(0);
  // The shape the last press landed on: with the pointer captured, a double-click's own target is the canvas.
  const downOn = useRef<string | null>(null);
  const fitted = useRef<string | null>(null);
  // The board when text editing began, so one undo takes back the words and the height they grew the shape to.
  const editBefore = useRef<BoardDoc | null>(null);
  const styleRef = useRef<HTMLDivElement | null>(null);
  const [styleW, setStyleW] = useState(0);
  useLayoutEffect(() => { const w = styleRef.current?.offsetWidth ?? 0; if (w && w !== styleW) setStyleW(w); });
  const share = usePopover();
  const [title, setTitle] = useState('');
  useEffect(() => setTitle(b.meta?.title ?? ''), [b.meta?.title]);

  const sorted = useMemo(() => Object.values(shapes).sort((a, c) => a.z - c.z), [shapes]);
  const sel = selected.filter((id) => Object.hasOwn(shapes, id));
  const selShapes = sel.map((id) => shapes[id]);
  const maxZ = sorted.length ? sorted[sorted.length - 1].z : 0;
  const minZ = sorted.length ? sorted[0].z : 0;

  const toWorld = (clientX: number, clientY: number): Pt => {
    const r = svgRef.current?.getBoundingClientRect();
    const c = camRef.current;
    return { x: (clientX - (r?.left ?? 0) - c.x) / c.z, y: (clientY - (r?.top ?? 0) - c.y) / c.z };
  };

  // The view starts fitted to what is on the page (or with the origin near the top left of an empty one).
  const fitTo = (list: Shape[]) => {
    const r = svgRef.current?.getBoundingClientRect();
    if (!r) return;
    if (!list.length) return setCam({ x: r.width / 2 - 300, y: r.height / 2 - 200, z: 1 });
    const bs = list.map((s) => bounds(s, shapes));
    const x1 = Math.min(...bs.map((q) => q.x));
    const y1 = Math.min(...bs.map((q) => q.y));
    const x2 = Math.max(...bs.map((q) => q.x + q.w));
    const y2 = Math.max(...bs.map((q) => q.y + q.h));
    const z = Math.min(2, Math.max(0.1, Math.min((r.width - (r.width < 640 ? 40 : 160)) / Math.max(1, x2 - x1), (r.height - 220) / Math.max(1, y2 - y1))));
    setCam({ x: r.width / 2 - ((x1 + x2) / 2) * z, y: r.height / 2 - ((y1 + y2) / 2) * z - 20, z });
  };
  useEffect(() => {
    if (!page || fitted.current === page.id) return;
    fitted.current = page.id;
    fitTo(Object.values(page.shapes));
    // Only when a page is first shown.
  }, [page?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const zoomAt = (factor: number, sx?: number, sy?: number) => {
    const r = svgRef.current?.getBoundingClientRect();
    const c = camRef.current;
    const px = sx ?? (r ? r.width / 2 : 0);
    const py = sy ?? (r ? r.height / 2 : 0);
    const z = Math.min(8, Math.max(0.1, c.z * factor));
    setCam({ z, x: px - ((px - c.x) / c.z) * z, y: py - ((py - c.y) / c.z) * z });
  };

  // Wheel: scroll pans, ctrl/cmd (or a trackpad pinch) zooms around the pointer. Not passive, so the page itself
  // doesn't scroll or zoom.
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-e.deltaY * 0.01), e.clientX - r.left, e.clientY - r.top);
      else setCam((c) => ({ ...c, x: c.x - e.deltaX, y: c.y - e.deltaY }));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  });

  const op = (ops: BoardOp[], before?: BoardDoc) => page && b.change(ops, before);
  const patch = (ids: string[], p: Partial<Shape>) => page && b.change(ids.filter((id) => !shapes[id]?.locked || 'locked' in p).map((id) => ({ op: 'patch' as const, page: page.id, id, patch: p })));

  // The shape under a point, for joining arrows: the topmost one that isn't a line, frames only if nothing else is.
  const shapeAt = (p: Pt, except?: string): Shape | undefined => {
    const hits = [...sorted].reverse().filter((s) => s.id !== except && s.kind !== 'arrow' && s.kind !== 'draw' && intersects({ x: p.x, y: p.y, w: 0, h: 0 }, bounds(s, shapes)));
    return hits.find((s) => s.kind !== 'frame') ?? hits[0];
  };
  const endAt = (p: Pt, except?: string): End => {
    const s = shapeAt(p, except);
    return s ? { shape: s.id, x: p.x, y: p.y } : { x: p.x, y: p.y };
  };

  const startEdit = (s: Shape) => {
    if (!editable || s.locked || !TEXTY(s.kind)) return;
    setSelected([s.id]);
    editBefore.current = structuredClone(b.docRef.current);
    setEditing(s.id);
    setDraft(s.text);
  };
  const commitEdit = () => {
    if (!editing || !page) return;
    const s = shapes[editing];
    setEditing(null);
    if (!s) return;
    if (s.kind === 'text' && !draft.trim()) return op([{ op: 'remove', page: page.id, ids: [s.id] }]);
    if (draft === s.text) return;
    const was = editBefore.current?.pages.find((p) => p.id === page.id)?.shapes[s.id];
    op([{ op: 'patch', page: page.id, id: s.id, patch: { text: draft, ...(was && was.h !== s.h ? { h: s.h } : {}) } }], editBefore.current ?? undefined);
  };

  const create = (kind: ShapeKind, box: Box | null, at: Pt) => {
    if (!page) return;
    const d = defaults(kind);
    const w = box && box.w > 8 ? box.w : d.w;
    const h = box && box.h > 8 ? box.h : d.h;
    const x = box && box.w > 8 ? box.x : at.x - w / 2;
    const y = box && box.h > 8 ? box.y : at.y - h / 2;
    const shape: Shape = { ...d, id: nid(), x, y, w, h, z: kind === 'frame' ? minZ - 1 : maxZ + 1 };
    op([{ op: 'put', page: page.id, shape }]);
    setTool('select');
    setSelected([shape.id]);
    if (kind === 'text' || kind === 'sticky') { editBefore.current = structuredClone(b.docRef.current); setEditing(shape.id); setDraft(''); }
  };
  // In the middle of what is showing: from the empty board's buttons, and Enter with a tool picked.
  const createHere = (kind: ShapeKind) => {
    const r = svgRef.current?.getBoundingClientRect();
    if (r) create(kind, null, toWorld(r.left + r.width / 2, r.top + r.height / 2));
  };

  const sendCursor = (p: Pt) => {
    if (!page || Date.now() - lastCursor.current < 80) return;
    lastCursor.current = Date.now();
    b.cursor(page.id, p.x, p.y);
  };

  // --- Pointer handling on the canvas ---
  const onDown = (e: RPointerEvent<SVGSVGElement>) => {
    if (!page) return;
    // Keys go to the board once someone works on it (the title field, if it had focus, saves on blur).
    if (!editing) wrapRef.current?.focus({ preventScroll: true });
    setMenu(null);
    svgRef.current?.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) {
      // Two fingers: pinch to zoom and pan, whatever the tool.
      const [a, c] = [...pointers.current.values()];
      pinch.current = { dist: Math.hypot(a.x - c.x, a.y - c.y), mid: { x: (a.x + c.x) / 2, y: (a.y + c.y) / 2 }, cam: camRef.current };
      drag.current = null;
      setGhost(null);
      return;
    }
    if (editing) commitEdit();
    const p = toWorld(e.clientX, e.clientY);
    const target = (e.target as Element).closest('[data-handle],[data-dot],[data-end],[data-shape]');
    downOn.current = target?.getAttribute('data-shape') ?? null;
    if (tool === 'hand' || spaceDown || e.button === 1) {
      drag.current = { kind: 'pan', sx: e.clientX, sy: e.clientY, cam: camRef.current };
      return;
    }
    if (!editable) {
      const id = target?.getAttribute('data-shape');
      setSelected(id ? [id] : []);
      drag.current = id ? null : { kind: 'pan', sx: e.clientX, sy: e.clientY, cam: camRef.current };
      return;
    }
    if (tool === 'draw') {
      drag.current = { kind: 'draw', points: [[p.x, p.y]] };
      setGhost({ points: [[p.x, p.y]] });
      return;
    }
    if (tool === 'arrow') {
      drag.current = { kind: 'arrow', from: endAt(p), start: p };
      return;
    }
    if (CREATE_TOOLS.includes(tool)) {
      drag.current = { kind: 'create', tool, start: p };
      return;
    }
    // Select tool.
    const handle = target?.getAttribute('data-handle') as Handle | null;
    if (handle && sel.length === 1) {
      drag.current = { kind: 'resize', id: sel[0], handle, before: structuredClone(b.docRef.current!), orig: { x: shapes[sel[0]].x, y: shapes[sel[0]].y, w: shapes[sel[0]].w, h: shapes[sel[0]].h } };
      return;
    }
    const dot = target?.getAttribute('data-dot');
    if (dot && shapes[dot]) {
      const c = center(shapes[dot]);
      drag.current = { kind: 'arrow', from: { shape: dot, x: c.x, y: c.y }, start: p };
      return;
    }
    const end = target?.getAttribute('data-end') as 'from' | 'to' | null;
    if (end && sel.length === 1 && shapes[sel[0]]?.kind === 'arrow') {
      drag.current = { kind: 'end', id: sel[0], which: end, before: structuredClone(b.docRef.current!) };
      return;
    }
    const id = target?.getAttribute('data-shape');
    if (id && shapes[id]) {
      const next = e.shiftKey ? (sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id]) : sel.includes(id) ? sel : [id];
      setSelected(next);
      // What moves: the selection, and everything inside a selected frame.
      const moving = new Set(next.filter((x) => !shapes[x].locked));
      for (const x of next) {
        if (shapes[x].kind !== 'frame' || shapes[x].locked) continue;
        const fb = bounds(shapes[x], shapes);
        for (const s of sorted) if (s.id !== x && !s.locked && contains(fb, bounds(s, shapes))) moving.add(s.id);
      }
      const orig = Object.fromEntries([...moving].map((x) => [x, structuredClone(shapes[x])]));
      drag.current = { kind: 'move', start: p, before: structuredClone(b.docRef.current!), orig, moved: false };
      return;
    }
    drag.current = { kind: 'marquee', start: p, base: e.shiftKey ? sel : [] };
    if (!e.shiftKey) setSelected([]);
  };

  const onMove = (e: RPointerEvent<SVGSVGElement>) => {
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch.current && pointers.current.size === 2) {
      const [a, c] = [...pointers.current.values()];
      const dist = Math.hypot(a.x - c.x, a.y - c.y);
      const mid = { x: (a.x + c.x) / 2, y: (a.y + c.y) / 2 };
      const r = svgRef.current!.getBoundingClientRect();
      const p0 = pinch.current;
      const z = Math.min(8, Math.max(0.1, p0.cam.z * (dist / Math.max(1, p0.dist))));
      const wx = (p0.mid.x - r.left - p0.cam.x) / p0.cam.z;
      const wy = (p0.mid.y - r.top - p0.cam.y) / p0.cam.z;
      setCam({ z, x: mid.x - r.left - wx * z, y: mid.y - r.top - wy * z });
      return;
    }
    const p = toWorld(e.clientX, e.clientY);
    sendCursor(p);
    const d = drag.current;
    if (!d || !page) return;
    if (d.kind === 'pan') return setCam({ ...d.cam, x: d.cam.x + e.clientX - d.sx, y: d.cam.y + e.clientY - d.sy });
    if (d.kind === 'draw') {
      const last = d.points[d.points.length - 1];
      if (Math.hypot(p.x - last[0], p.y - last[1]) * camRef.current.z < 2) return;
      d.points.push([p.x, p.y]);
      return setGhost({ points: [...d.points] });
    }
    if (d.kind === 'create' || d.kind === 'marquee') {
      const box = { x: Math.min(d.start.x, p.x), y: Math.min(d.start.y, p.y), w: Math.abs(p.x - d.start.x), h: Math.abs(p.y - d.start.y) };
      setGhost({ box });
      if (d.kind === 'marquee') {
        const inside = sorted.filter((s) => intersects(box, bounds(s, shapes))).map((s) => s.id);
        setSelected([...new Set([...d.base, ...inside])]);
      }
      return;
    }
    if (d.kind === 'arrow') {
      const from = d.from.shape && shapes[d.from.shape] ? center(shapes[d.from.shape]) : d.from;
      return setGhost({ line: { a: from, b: p } });
    }
    if (d.kind === 'end') {
      const a = shapes[d.id];
      if (!a) return;
      return b.preview([{ op: 'patch', page: page.id, id: d.id, patch: { [d.which]: endAt(p, undefined) } }]);
    }
    if (d.kind === 'move') {
      const dx = p.x - d.start.x;
      const dy = p.y - d.start.y;
      if (!d.moved && Math.hypot(dx, dy) * camRef.current.z < 3) return;
      d.moved = true;
      b.preview(Object.values(d.orig).map((s) => ({ op: 'patch' as const, page: page.id, id: s.id, patch: moved(s, dx, dy) })));
      return;
    }
    if (d.kind === 'resize') {
      const o = d.orig;
      let x1 = o.x, y1 = o.y, x2 = o.x + o.w, y2 = o.y + o.h;
      if (d.handle.includes('w')) x1 = Math.min(p.x, x2 - 16);
      if (d.handle.includes('e')) x2 = Math.max(p.x, x1 + 16);
      if (d.handle.includes('n')) y1 = Math.min(p.y, y2 - 16);
      if (d.handle.includes('s')) y2 = Math.max(p.y, y1 + 16);
      if (e.shiftKey) {
        const ratio = o.w / Math.max(1, o.h);
        const w = x2 - x1;
        const h = w / ratio;
        if (d.handle.includes('n')) y1 = y2 - h; else y2 = y1 + h;
      }
      b.preview([{ op: 'patch', page: page.id, id: d.id, patch: { x: x1, y: y1, w: x2 - x1, h: y2 - y1 } }]);
    }
  };

  // A shape moved by (dx, dy): arrows move only their free ends (joined ends follow their shapes), strokes and
  // boxes move their corner.
  const moved = (s: Shape, dx: number, dy: number): Partial<Shape> => {
    if (s.kind !== 'arrow') return { x: s.x + dx, y: s.y + dy };
    const shift = (e: End | undefined) => (e && !e.shape ? { x: e.x + dx, y: e.y + dy } : e);
    return { x: s.x + dx, y: s.y + dy, from: shift(s.from), to: shift(s.to) };
  };

  const onUp = (e: RPointerEvent<SVGSVGElement>) => {
    pointers.current.delete(e.pointerId);
    if (pinch.current) {
      if (pointers.current.size < 2) pinch.current = null;
      return;
    }
    const d = drag.current;
    drag.current = null;
    setGhost(null);
    if (!d || !page) return;
    // The system took the pointer away (a notification, a gesture): nothing new is placed.
    if (e.type === 'pointercancel' && (d.kind === 'draw' || d.kind === 'create' || d.kind === 'arrow')) return;
    const p = toWorld(e.clientX, e.clientY);
    if (d.kind === 'draw') {
      if (d.points.length < 2) return;
      const xs = d.points.map((q) => q[0]);
      const ys = d.points.map((q) => q[1]);
      const ox = Math.min(...xs);
      const oy = Math.min(...ys);
      const shape: Shape = { ...defaults('draw'), id: nid(), x: ox, y: oy, z: maxZ + 1, w: Math.max(...xs) - ox, h: Math.max(...ys) - oy, points: d.points.map(([x, y]) => [x - ox, y - oy]) };
      return op([{ op: 'put', page: page.id, shape }]);
    }
    if (d.kind === 'create') {
      const box = { x: Math.min(d.start.x, p.x), y: Math.min(d.start.y, p.y), w: Math.abs(p.x - d.start.x), h: Math.abs(p.y - d.start.y) };
      return create(d.tool as ShapeKind, box.w > 8 || box.h > 8 ? box : null, p);
    }
    if (d.kind === 'arrow') {
      if (Math.hypot(p.x - d.start.x, p.y - d.start.y) * camRef.current.z < 8) return;
      const to = endAt(p, d.from.shape);
      const shape: Shape = { ...defaults('arrow'), id: nid(), x: d.from.x, y: d.from.y, z: maxZ + 1, from: d.from, to };
      op([{ op: 'put', page: page.id, shape }]);
      setTool('select');
      return setSelected([shape.id]);
    }
    if (d.kind === 'end' || d.kind === 'resize') {
      const id = d.id;
      const s = b.docRef.current?.pages.find((x) => x.id === page.id)?.shapes[id];
      if (!s) return;
      const fields: Partial<Shape> = d.kind === 'end' ? { [d.which]: s[d.which] } : { x: s.x, y: s.y, w: s.w, h: s.h };
      return op([{ op: 'patch', page: page.id, id, patch: fields }], d.before);
    }
    if (d.kind === 'move' && d.moved) {
      const now = b.docRef.current?.pages.find((x) => x.id === page.id)?.shapes ?? {};
      const ops: BoardOp[] = Object.keys(d.orig).filter((id) => now[id]).map((id) => ({ op: 'patch', page: page.id, id, patch: moved(d.orig[id], now[id].x - d.orig[id].x, now[id].y - d.orig[id].y) }));
      op(ops, d.before);
    }
  };

  const onDouble = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!editable || !page || tool !== 'select') return;
    const id = downOn.current;
    if (id && shapes[id]) return startEdit(shapes[id]);
    // Double-click on empty canvas: a text box there.
    create('text', null, toWorld(e.clientX, e.clientY));
  };

  // --- Commands ---
  const remove = () => { if (page && sel.length) { op([{ op: 'remove', page: page.id, ids: sel }]); setSelected([]); } };
  const clone = (list: Shape[], dx: number, dy: number): Shape[] => {
    const ids = new Map(list.map((s) => [s.id, nid()]));
    let z = maxZ;
    return list.map((s) => {
      const c = structuredClone(s);
      c.id = ids.get(s.id)!;
      c.x += dx;
      c.y += dy;
      c.z = (z += 1);
      c.locked = false;
      if (c.kind === 'arrow') {
        const re = (e: End | undefined): End | undefined => (e ? (e.shape && ids.has(e.shape) ? { ...e, shape: ids.get(e.shape), x: e.x + dx, y: e.y + dy } : { x: e.x + dx, y: e.y + dy }) : e);
        c.from = re(c.from);
        c.to = re(c.to);
      }
      return c;
    });
  };
  const paste = (list: Shape[]) => {
    if (!page || !list.length) return;
    const copies = clone(list, 24, 24);
    op(copies.map((shape) => ({ op: 'put' as const, page: page.id, shape })));
    setSelected(copies.map((s) => s.id));
    clipboard.current = copies;
  };
  const reorder = (front: boolean) => {
    if (!page) return;
    let z = front ? maxZ : minZ;
    op(selShapes.map((s) => ({ op: 'patch' as const, page: page.id, id: s.id, patch: { z: front ? (z += 1) : (z -= 1) } })));
  };

  // Keys: tools by letter, delete, undo/redo, copy/paste/duplicate, select all, nudge, zoom.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (editing || t.closest('input, textarea, [contenteditable="true"]') || !wrapRef.current?.contains(t) && t !== document.body) return;
      // Space, Enter and arrows on a button or in a menu belong to it.
      if ((e.key === ' ' || e.key === 'Enter' || e.key.startsWith('Arrow')) && t.closest('button, a, [role="menu"]')) return;
      const mod = e.ctrlKey || e.metaKey;
      if (e.key === ' ' && !spaceDown) { setSpaceDown(true); e.preventDefault(); return; }
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) b.redo(); else b.undo(); return; }
      if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); b.redo(); return; }
      if (mod && e.key.toLowerCase() === 'a') { e.preventDefault(); setSelected(sorted.map((s) => s.id)); return; }
      if (mod && e.key.toLowerCase() === 'c') { clipboard.current = selShapes.map((s) => structuredClone(s)); return; }
      if (mod && e.key.toLowerCase() === 'x' && editable) { clipboard.current = selShapes.map((s) => structuredClone(s)); remove(); return; }
      if (mod && e.key.toLowerCase() === 'v' && editable) { e.preventDefault(); paste(clipboard.current); return; }
      if (mod && e.key.toLowerCase() === 'd' && editable) { e.preventDefault(); paste(selShapes); return; }
      if (mod && (e.key === '=' || e.key === '+')) { e.preventDefault(); zoomAt(1.2); return; }
      if (mod && e.key === '-') { e.preventDefault(); zoomAt(1 / 1.2); return; }
      if (mod && e.key === '0') { e.preventDefault(); zoomAt(1 / camRef.current.z); return; }
      if (mod) return;
      if ((e.key === 'Delete' || e.key === 'Backspace') && editable) { e.preventDefault(); remove(); return; }
      if (e.key === 'Escape' && menu) { setMenu(null); return; }
      if (e.key === 'Enter' && editable && CREATE_TOOLS.includes(tool)) { e.preventDefault(); createHere(tool as ShapeKind); return; }
      if (e.key === 'Escape') { setSelected([]); setTool('select'); setMenu(null); return; }
      if (e.key === 'Enter' && sel.length === 1) { e.preventDefault(); startEdit(shapes[sel[0]]); return; }
      if (e.key.startsWith('Arrow') && sel.length && editable && page) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        op(selShapes.filter((s) => !s.locked).map((s) => ({ op: 'patch' as const, page: page.id, id: s.id, patch: moved(s, dx, dy) })));
        return;
      }
      if (e.shiftKey && e.key === '!') { fitTo(sorted); return; }
      const byKey: Record<string, Tool> = { v: 'select', h: 'hand', t: 'text', f: 'frame', n: 'sticky', p: 'draw', a: 'arrow', r: 'rect', o: 'ellipse', d: 'diamond' };
      const next = byKey[e.key.toLowerCase()];
      if (next && (editable || next === 'select' || next === 'hand')) {
        setTool(next);
        if (next === 'rect' || next === 'ellipse' || next === 'diamond') setShapeTool(next);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => { if (e.key === ' ') setSpaceDown(false); };
    window.addEventListener('keydown', onKey);
    // Released in another window: the key's release never arrives.
    const onBlur = () => setSpaceDown(false);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('keyup', onKeyUp); window.removeEventListener('blur', onBlur); };
  });

  // --- Pages ---
  const addPage = () => {
    if (!b.doc) return;
    const id = nid();
    b.change([{ op: 'addPage', page: id, name: `Page ${b.doc.pages.length + 1}` }]);
    setPageKey(id);
    setSelected([]);
    setMenu(null);
  };
  const renamePage = async () => {
    if (!page) return;
    setMenu(null);
    const name = await promptDialog({ title: 'Rename this page', label: 'Page name', defaultValue: page.name, confirmLabel: 'Rename' });
    if (name?.trim()) b.change([{ op: 'renamePage', page: page.id, name: name.trim() }]);
  };
  const editLink = async (s: Shape) => {
    if (!page) return;
    const url = await promptDialog({
      title: s.link ? 'Edit link' : 'Add a link', label: 'Link', defaultValue: s.link ?? '', placeholder: 'https://', message: s.link ? 'Leave it empty to remove the link.' : undefined, confirmLabel: 'Save',
      validate: (v) => (!v.trim() || /^https?:\/\/\S+$/i.test(v.trim()) ? '' : 'Links start with http:// or https://'),
    });
    if (url !== null) patch([s.id], { link: url.trim() || undefined });
  };
  const removePage = async () => {
    if (!page || !b.doc || b.doc.pages.length < 2) return;
    setMenu(null);
    if (!(await confirmDialog({ title: `Delete “${page.name}”?`, message: 'Everything on it goes too. This can’t be undone.', confirmLabel: 'Delete page', danger: true }))) return;
    b.change([{ op: 'removePage', page: page.id }]);
    setPageKey(null);
    setSelected([]);
  };

  if (b.gone) return <div className="wb-empty"><p><b>This whiteboard isn’t available any more.</b></p></div>;
  if (!b.doc || !page) return <div className="wb-empty" aria-busy="true"><p className="muted">Opening the whiteboard…</p></div>;

  // The selection's box on the canvas and on screen, for its handles and the style bar.
  const selBox = selShapes.length ? (() => {
    const bs = selShapes.map((s) => bounds(s, shapes));
    const x = Math.min(...bs.map((q) => q.x));
    const y = Math.min(...bs.map((q) => q.y));
    return { x, y, w: Math.max(...bs.map((q) => q.x + q.w)) - x, h: Math.max(...bs.map((q) => q.y + q.h)) - y };
  })() : null;
  const one = selShapes.length === 1 ? selShapes[0] : null;
  const z = cam.z;
  const others = Object.values(b.cursors).filter((c) => c.page === page.id && c.userId !== snap.me);
  const viewers = [...new Set(Object.values(b.cursors).map((c) => c.userId))].filter((id) => id !== snap.me && snap.users[id]);
  const kinds = new Set(selShapes.map((s) => s.kind));
  // A frame's title keeps one look, so it has no type controls.
  const anyTexty = selShapes.some((s) => TEXTY(s.kind) && s.kind !== 'frame');
  const allLocked = selShapes.length > 0 && selShapes.every((s) => s.locked);
  const first = selShapes[0];

  const renderText = (s: Shape) => {
    if (editing === s.id) return null;
    const pad = padOf(s.kind);
    const vertical = s.kind === 'sticky' || s.kind === 'text' ? 'flex-start' : 'center';
    if (s.kind === 'frame') {
      return <text x={s.x + 2} y={s.y - 8} className="wb-frame-title" style={{ fontSize: 13 }}>{s.text || 'Frame'}</text>;
    }
    if (!s.text) return null;
    return (
      <foreignObject x={s.x} y={s.y} width={Math.max(1, s.w)} height={Math.max(1, s.h)} pointerEvents="none">
        <div className="wb-text" style={{
          padding: pad, justifyContent: vertical, textAlign: s.align, color: textColor(s), fontFamily: FONT_FAMILY[s.font],
          fontSize: FONT_SIZE[s.size] * (s.font === 'heading' ? 1.25 : 1), fontWeight: s.bold || s.font === 'heading' ? 700 : 400, fontStyle: s.italic ? 'italic' : 'normal',
        }}>{s.text}</div>
      </foreignObject>
    );
  };

  const renderShape = (s: Shape) => {
    const fill = FILL[s.fill];
    const stroke = LINE[s.stroke];
    const dash = s.dashed ? `${8} ${6}` : undefined;
    const common = { style: { fill, stroke, strokeDasharray: dash }, strokeWidth: s.stroke === 'none' ? 0 : 2 };
    let body: ReactNode;
    switch (s.kind) {
      case 'rect': body = <rect x={s.x} y={s.y} width={s.w} height={s.h} rx={12} {...common} />; break;
      case 'ellipse': body = <ellipse cx={s.x + s.w / 2} cy={s.y + s.h / 2} rx={s.w / 2} ry={s.h / 2} {...common} />; break;
      case 'diamond': body = <polygon points={`${s.x + s.w / 2},${s.y} ${s.x + s.w},${s.y + s.h / 2} ${s.x + s.w / 2},${s.y + s.h} ${s.x},${s.y + s.h / 2}`} {...common} />; break;
      case 'sticky': body = <rect x={s.x} y={s.y} width={s.w} height={s.h} rx={4} className="wb-sticky" style={{ fill }} />; break;
      case 'text': body = <rect x={s.x} y={s.y} width={s.w} height={s.h} style={{ fill: 'transparent' }} />; break;
      case 'frame': body = <rect x={s.x} y={s.y} width={s.w} height={s.h} rx={6} className="wb-frame" style={{ fill: s.fill === 'none' ? 'var(--wb-frame)' : fill, stroke: s.stroke === 'none' ? 'transparent' : LINE[s.stroke], strokeDasharray: dash }} />; break;
      case 'draw': body = (
        <g>
          <path d={smooth((s.points ?? []).map(([x, y]) => [x + s.x, y + s.y]))} className="wb-hit" />
          <path d={smooth((s.points ?? []).map(([x, y]) => [x + s.x, y + s.y]))} style={{ fill: 'none', stroke: stroke === 'transparent' ? LINE.black : stroke, strokeDasharray: dash }} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />
        </g>
      ); break;
      case 'arrow': {
        const p = arrowPoints(s, shapes);
        const color = s.stroke === 'none' ? LINE.black : stroke;
        body = (
          <g style={{ color }}>
            <line x1={p.x1} y1={p.y1} x2={p.x2} y2={p.y2} className="wb-hit" />
            <line x1={p.x1} y1={p.y1} x2={p.x2} y2={p.y2} style={{ stroke: 'currentColor', strokeDasharray: dash }} strokeWidth={3} strokeLinecap="round" markerEnd={s.head ? 'url(#wb-head)' : undefined} />
          </g>
        );
        break;
      }
    }
    return (
      <g key={s.id} data-shape={s.id} className={`wb-shape wb-${s.kind}${s.locked ? ' locked' : ''}`}
        tabIndex={0} role="button" aria-pressed={sel.includes(s.id)} aria-label={`${KIND_LABEL[s.kind]}${s.text ? `: ${s.text.slice(0, 80)}` : ''}${s.locked ? ', locked' : ''}`}
        onFocus={(e) => { if (e.currentTarget.matches(':focus-visible')) setSelected([s.id]); }} onPointerEnter={() => setHover(s.id)} onPointerLeave={() => setHover((h) => (h === s.id ? null : h))}>
        {body}
        {renderText(s)}
        {s.link && s.kind !== 'arrow' && s.kind !== 'draw' && (
          <a href={s.link} target="_blank" rel="noopener noreferrer" aria-label={`Open ${s.link}`} onPointerDown={(e) => e.stopPropagation()}>
            <circle cx={s.x + s.w - 4} cy={s.y + 4} r={11 / z} className="wb-linkdot" />
            <path d={`M${s.x + s.w - 4 - 4 / z} ${s.y + 4 + 4 / z} L${s.x + s.w - 4 + 4 / z} ${s.y + 4 - 4 / z}`} className="wb-linkmark" strokeWidth={2 / z} />
          </a>
        )}
      </g>
    );
  };

  // Connection dots on the sides of a box: drag one to draw an arrow that stays joined.
  const dotsFor = (s: Shape) => {
    if (!editable || s.locked || s.kind === 'arrow' || s.kind === 'draw' || s.kind === 'frame') return null;
    const r = 5 / z;
    const gap = 14 / z;
    const pts = [[s.x + s.w / 2, s.y - gap], [s.x + s.w + gap, s.y + s.h / 2], [s.x + s.w / 2, s.y + s.h + gap], [s.x - gap, s.y + s.h / 2]];
    return pts.map(([x, y], i) => <circle key={i} data-dot={s.id} cx={x} cy={y} r={r} className="wb-dot" />);
  };

  // The style bar sits above the selection, or below it when the title row is in the way, and never leaves the
  // canvas. (On a phone the stylesheet docks it over the tools instead.)
  const stylePlace = (box: Box) => {
    const W = svgRef.current?.clientWidth ?? 800;
    const H = svgRef.current?.clientHeight ?? 600;
    const half = Math.min(styleW, W - 16) / 2 + 8;
    const above = box.y * z + cam.y - 28;
    const below = (box.y + box.h) * z + cam.y + 28 + 48;
    return { left: Math.max(half, Math.min(W - half, (box.x + box.w / 2) * z + cam.x)), top: above >= 112 ? Math.min(above, H - 76) : below <= H - 76 ? Math.max(112, below) : 112 };
  };

  // In the tool bar, and on a phone in the title row, where they fit.
  const undoRedo = (
    <>
      <Btn label={`Undo (${MOD}Z)`} icon="undo" disabled={!b.canUndo} onClick={b.undo} />
      <Btn label={`Redo (${MOD}Shift Z)`} icon="redo" disabled={!b.canRedo} onClick={b.redo} />
    </>
  );
  // Picking a tool that is already picked, from the keyboard, places one in the middle of the view.
  const pickTool = (t: Tool) => (e: React.MouseEvent) => {
    setMenu(null);
    if (e.detail === 0 && tool === t && CREATE_TOOLS.includes(t)) createHere(t as ShapeKind);
    else setTool(t);
  };

  const editingShape = editing ? shapes[editing] : undefined;
  const ghostShape = ghost?.box && drag.current?.kind === 'create' ? (drag.current as { tool: Tool }).tool : null;

  return (
    <div className={`wb${spaceDown || tool === 'hand' ? ' panning' : ''}`} ref={wrapRef} tabIndex={-1}>
      <header className="wb-top">
        <div className="wb-top-left">
          <input className="wb-title" aria-label="Whiteboard title" value={title} placeholder="Untitled whiteboard" disabled={!editable}
            onChange={(e) => setTitle(e.target.value)} onBlur={() => { if (b.meta && title !== b.meta.title) send({ t: 'pageUpdate', id: pageId, patch: { title } }); }}
            onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
          <div className="wb-pages">
            <button type="button" className="wb-page-btn" aria-haspopup="menu" aria-expanded={menu === 'pages'} onClick={() => setMenu(menu === 'pages' ? null : 'pages')}>
              {page.name} <Svg n="chevron" size={14} />
            </button>
            {menu === 'pages' && (
              <div className="wb-menu" role="menu" aria-label="Pages">
                {b.doc.pages.map((p) => (
                  <button key={p.id} type="button" role="menuitemradio" aria-checked={p.id === page.id} className={p.id === page.id ? 'on' : ''} onClick={() => { setPageKey(p.id); setSelected([]); setMenu(null); }}>{p.name}</button>
                ))}
                {editable && <hr />}
                {editable && <button type="button" role="menuitem" onClick={addPage}>Add a page</button>}
                {editable && <button type="button" role="menuitem" onClick={() => void renamePage()}>Rename this page</button>}
                {editable && b.doc.pages.length > 1 && <button type="button" role="menuitem" className="danger" onClick={() => void removePage()}>Delete this page</button>}
              </div>
            )}
          </div>
          {!editable && <span className="wb-readonly">{b.meta?.locked ? 'Locked' : 'View only'}</span>}
        </div>
        <div className="wb-top-right">
          <div className="wb-viewers" aria-label="Also here">
            {viewers.slice(0, 5).map((id) => <span key={id} title={snap.users[id]?.name}><Avatar user={snap.users[id]} size={24} /></span>)}
          </div>
          {editable && <span className="wb-undo phone">{undoRedo}</span>}
          <button type="button" className="wb-share" onClick={share.toggle}><Svg n="share" size={16} /> <span>Share</span></button>
        </div>
      </header>

      <svg ref={svgRef} className={`wb-canvas tool-${tool}`} role="application" aria-label={`Whiteboard canvas, ${page.name}. Tab goes from shape to shape.`}
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onDoubleClick={onDouble}>
        <defs>
          <pattern id="wb-grid" width={24 * z} height={24 * z} patternUnits="userSpaceOnUse" x={cam.x % (24 * z)} y={cam.y % (24 * z)}>
            <circle cx={1} cy={1} r={1} className="wb-grid-dot" />
          </pattern>
          <marker id="wb-head" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
            <path d="M0 0 L10 5 L0 10 z" fill="context-stroke" style={{ fill: 'currentColor' }} />
          </marker>
        </defs>
        <rect className="wb-bg" width="100%" height="100%" fill="url(#wb-grid)" />
        <g transform={`translate(${cam.x} ${cam.y}) scale(${z})`}>
          {sorted.map(renderShape)}
          {ghost?.points && <path d={smooth(ghost.points)} style={{ fill: 'none', stroke: LINE.black }} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />}
          {ghost?.line && <line x1={ghost.line.a.x} y1={ghost.line.a.y} x2={ghost.line.b.x} y2={ghost.line.b.y} className="wb-ghost-line" strokeWidth={3 / z} markerEnd="url(#wb-head)" style={{ color: 'var(--wb-accent)' }} />}
          {ghost?.box && (ghostShape === 'ellipse'
            ? <ellipse cx={ghost.box.x + ghost.box.w / 2} cy={ghost.box.y + ghost.box.h / 2} rx={ghost.box.w / 2} ry={ghost.box.h / 2} className="wb-ghost" strokeWidth={1.5 / z} />
            : <rect x={ghost.box.x} y={ghost.box.y} width={ghost.box.w} height={ghost.box.h} className={ghostShape ? 'wb-ghost' : 'wb-marquee'} strokeWidth={1.5 / z} />)}
          {selBox && !editing && (
            <g className="wb-selection" pointerEvents="none">
              <rect x={selBox.x - 4 / z} y={selBox.y - 4 / z} width={selBox.w + 8 / z} height={selBox.h + 8 / z} strokeWidth={1.5 / z} />
            </g>
          )}
          {one && one.kind !== 'arrow' && one.kind !== 'draw' && !one.locked && editable && !editing && (['nw', 'ne', 'sw', 'se'] as Handle[]).map((h) => (
            <rect key={h} data-handle={h} className={`wb-handle h-${h}`} width={10 / z} height={10 / z} strokeWidth={1.5 / z}
              x={(h.includes('w') ? one.x - 4 / z : one.x + one.w + 4 / z) - 5 / z} y={(h.includes('n') ? one.y - 4 / z : one.y + one.h + 4 / z) - 5 / z} />
          ))}
          {one?.kind === 'arrow' && editable && !one.locked && (() => {
            const p = arrowPoints(one, shapes);
            return (['from', 'to'] as const).map((w) => <circle key={w} data-end={w} className="wb-handle round" cx={w === 'from' ? p.x1 : p.x2} cy={w === 'from' ? p.y1 : p.y2} r={6 / z} strokeWidth={1.5 / z} />);
          })()}
          {tool === 'select' && !drag.current && !editing && [...new Set([...(one ? [one.id] : []), ...(hover ? [hover] : [])])].map((id) => shapes[id] && <g key={`dots-${id}`}>{dotsFor(shapes[id])}</g>)}
          {editingShape && (
            <foreignObject {...(editingShape.kind === 'frame'
              ? { x: editingShape.x - 4, y: editingShape.y - 32, width: Math.max(200, Math.min(editingShape.w, 480)), height: 28 }
              : { x: editingShape.x, y: editingShape.y, width: Math.max(40, editingShape.w), height: Math.max(30, editingShape.h) })}>
              {editingShape.kind === 'frame' ? (
                <input className="wb-frame-edit" autoFocus aria-label="Frame title" value={draft} onFocus={(e) => e.target.select()} onChange={(e) => setDraft(e.target.value)}
                  onPointerDown={(e) => e.stopPropagation()} onBlur={commitEdit}
                  onKeyDown={(e) => { if (e.key === 'Escape' || e.key === 'Enter') { e.preventDefault(); commitEdit(); wrapRef.current?.focus(); } }} />
              ) : <div className={`wb-edit${editingShape.kind === 'sticky' || editingShape.kind === 'text' ? '' : ' mid'}`}><textarea className="wb-editor" autoFocus aria-label="Shape text" value={draft} rows={1}
                style={{ padding: padOf(editingShape.kind), textAlign: editingShape.align, color: textColor(editingShape), fontFamily: FONT_FAMILY[editingShape.font],
                  fontSize: FONT_SIZE[editingShape.size] * (editingShape.font === 'heading' ? 1.25 : 1), fontWeight: editingShape.bold || editingShape.font === 'heading' ? 700 : 400, fontStyle: editingShape.italic ? 'italic' : 'normal' }}
                onChange={(e) => {
                  setDraft(e.target.value);
                  // Text boxes follow what is typed; notes and rectangles grow when it no longer fits.
                  if ((editingShape.kind === 'text' || editingShape.kind === 'sticky' || editingShape.kind === 'rect') && page) {
                    const h = Math.max(editingShape.kind === 'text' ? 40 : editingShape.h, e.target.scrollHeight);
                    if (Math.abs(h - editingShape.h) > 2) b.preview([{ op: 'patch', page: page.id, id: editingShape.id, patch: { h } }]);
                  }
                }}
                onPointerDown={(e) => e.stopPropagation()}
                onBlur={commitEdit}
                onKeyDown={(e) => { if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) { e.preventDefault(); commitEdit(); wrapRef.current?.focus(); } }} /></div>}
            </foreignObject>
          )}
          {others.map((c) => (
            <g key={c.userId} transform={`translate(${c.x} ${c.y}) scale(${1 / z})`} className="wb-cursor" pointerEvents="none">
              <path d="M0 0 L0 16 L4.5 12 L8 19 L10.5 18 L7 11 L13 11 Z" />
              <foreignObject x={14} y={14} width={160} height={24}><span className="wb-cursor-name">{c.name}</span></foreignObject>
            </g>
          ))}
        </g>
      </svg>

      {sorted.length === 0 && !ghost && (editable ? (
        <section className="wb-start" aria-label="Start this page">
          <h2>Add the first thing</h2>
          <div className="wb-start-row">
            {STARTERS.map((s) => <button key={s.kind} type="button" onClick={() => createHere(s.kind)}><Svg n={s.kind} size={22} />{s.label}<kbd>{s.key}</kbd></button>)}
          </div>
          <p>Double-click anywhere to write.</p>
          <p>Drag from the dots around a shape to connect it to another.</p>
          <p className="wb-fine">Scroll to move around, hold {MOD.trim()} and scroll to zoom.</p>
          <p className="wb-coarse">Move and zoom with two fingers.</p>
        </section>
      ) : <p className="wb-hint">Nothing on this page yet.</p>)}

      {selBox && editable && !editing && !drag.current && (
        <div className="wb-style" role="toolbar" aria-label="Style" ref={styleRef} style={stylePlace(selBox)}>
          {allLocked ? (
            <Btn label="Unlock" icon="unlock" onClick={() => patch(sel, { locked: false })} />
          ) : (
            <>
              {one && BOXY(one.kind) && (
                <div className="wb-pop">
                  <Btn label="Shape" icon={one.kind} onClick={() => setMenu(menu === 'shapes' ? null : 'shapes')} />
                  {menu === 'shapes' && (
                    <div className="wb-menu row" role="menu" aria-label="Change shape">
                      {(['rect', 'ellipse', 'diamond', 'sticky'] as ShapeKind[]).map((k) => (
                        <Btn key={k} label={{ rect: 'Rectangle', ellipse: 'Ellipse', diamond: 'Diamond', sticky: 'Sticky note' }[k as string] ?? k} icon={k} on={one.kind === k}
                          onClick={() => { op([{ op: 'put', page: page.id, shape: { ...one, kind: k, fill: k === 'sticky' && one.fill === 'gray' ? 'yellow' : one.fill } }]); setMenu(null); }} />
                      ))}
                    </div>
                  )}
                </div>
              )}
              {anyTexty && (
                <div className="wb-pop">
                  <button type="button" className="wb-btn wide" aria-label="Font" onClick={() => setMenu(menu === 'font' ? null : 'font')}>{FONT_LABEL[first.font]} · {first.size.toUpperCase()}</button>
                  {menu === 'font' && (
                    <div className="wb-menu" role="menu" aria-label="Font">
                      {(['body', 'heading', 'mono', 'hand'] as Font[]).map((f) => <button key={f} type="button" role="menuitemradio" aria-checked={first.font === f} className={first.font === f ? 'on' : ''} style={{ fontFamily: FONT_FAMILY[f] }} onClick={() => patch(sel, { font: f })}>{FONT_LABEL[f]}</button>)}
                      <hr />
                      <div className="wb-sizes">
                        {(['s', 'm', 'l', 'xl'] as Size[]).map((sz) => <button key={sz} type="button" className={first.size === sz ? 'on' : ''} aria-pressed={first.size === sz} onClick={() => patch(sel, { size: sz })}>{sz.toUpperCase()}</button>)}
                      </div>
                    </div>
                  )}
                </div>
              )}
              {anyTexty && <Btn label="Bold" icon="bold" on={first.bold} onClick={() => patch(sel, { bold: !first.bold })} />}
              {anyTexty && <Btn label="Italic" icon="italic" on={first.italic} onClick={() => patch(sel, { italic: !first.italic })} />}
              {one && TEXTY(one.kind) && <Btn label={one.link ? `Link: ${one.link}` : 'Add a link'} icon="link" on={!!one.link} onClick={() => void editLink(one)} />}
              {anyTexty && <Btn label={`Align ${first.align}`} icon={first.align === 'left' ? 'alignLeft' : first.align === 'right' ? 'alignRight' : 'alignCenter'}
                onClick={() => patch(sel, { align: first.align === 'left' ? 'center' : first.align === 'center' ? 'right' : 'left' })} />}
              <span className="wb-sep" />
              {selShapes.some((s) => s.kind !== 'arrow' && s.kind !== 'draw' && s.kind !== 'text') && (
                <div className="wb-pop">
                  <button type="button" className="wb-btn" aria-label="Fill colour" title="Fill colour" onClick={() => setMenu(menu === 'fill' ? null : 'fill')}>
                    <span className={`wb-swatch${first.fill === 'none' ? ' none' : ''}`} style={{ background: FILL[first.fill] }} />
                  </button>
                  {menu === 'fill' && <Swatches label="Fill colour" colors={PALETTE} fill current={first.fill} onPick={(c) => patch(sel, { fill: c })} />}
                </div>
              )}
              <div className="wb-pop">
                <button type="button" className="wb-btn" aria-label={kinds.has('text') && kinds.size === 1 ? 'Text colour' : 'Line colour'} title={kinds.has('text') && kinds.size === 1 ? 'Text colour' : 'Line colour'} onClick={() => setMenu(menu === 'line' ? null : 'line')}>
                  <span className={`wb-swatch ring${first.stroke === 'none' ? ' none' : ''}`} style={{ borderColor: LINE[first.stroke] }} />
                </button>
                {menu === 'line' && <Swatches label="Line colour" colors={PALETTE} current={first.stroke} onPick={(c) => patch(sel, { stroke: c })} />}
              </div>
              {selShapes.some((s) => s.kind !== 'text' && s.kind !== 'sticky') && <Btn label="Dashed line" icon="dashed" on={first.dashed} onClick={() => patch(sel, { dashed: !first.dashed })} />}
              {one?.kind === 'arrow' && <Btn label={one.head ? 'Remove arrowhead' : 'Add arrowhead'} icon="arrow" on={one.head} onClick={() => patch([one.id], { head: !one.head })} />}
              <span className="wb-sep" />
              <Btn label="Lock" icon="lock" onClick={() => patch(sel, { locked: true })} />
              <div className="wb-pop">
                <Btn label="More" icon="more" onClick={() => setMenu(menu === 'more' ? null : 'more')} />
                {menu === 'more' && (
                  <div className="wb-menu" role="menu" aria-label="More">
                    <button type="button" role="menuitem" onClick={() => { paste(selShapes); setMenu(null); }}>Duplicate <kbd>{MOD}D</kbd></button>
                    <button type="button" role="menuitem" onClick={() => { reorder(true); setMenu(null); }}>Bring to front</button>
                    <button type="button" role="menuitem" onClick={() => { reorder(false); setMenu(null); }}>Send to back</button>
                    <hr />
                    <button type="button" role="menuitem" className="danger" onClick={() => { remove(); setMenu(null); }}>Delete <kbd>Del</kbd></button>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}

      <nav className="wb-tools" aria-label="Tools">
        <Btn label="Select (V)" icon="select" on={tool === 'select'} onClick={pickTool('select')} />
        <Btn label="Hand (H)" icon="hand" on={tool === 'hand'} onClick={pickTool('hand')} />
        {editable && (
          <>
            <span className="wb-sep" />
            <Btn label="Text (T)" icon="text" on={tool === 'text'} onClick={pickTool('text')} />
            <Btn label="Frame (F)" icon="frame" on={tool === 'frame'} onClick={pickTool('frame')} />
            <Btn label="Sticky note (N)" icon="sticky" on={tool === 'sticky'} onClick={pickTool('sticky')} />
            <Btn label="Pen (P)" icon="draw" on={tool === 'draw'} onClick={pickTool('draw')} />
            <Btn label="Arrow (A)" icon="arrow" on={tool === 'arrow'} onClick={pickTool('arrow')} />
            <div className="wb-pop up">
              <Btn label="Shapes (R, O, D)" icon={shapeTool} on={tool === shapeTool} onClick={pickTool(shapeTool)} />
              <button type="button" className="wb-more-shapes" aria-label="More shapes" aria-expanded={menu === 'tools'} onClick={() => setMenu(menu === 'tools' ? null : 'tools')}><Svg n="chevron" size={12} /></button>
              {menu === 'tools' && (
                <div className="wb-menu row up" role="menu" aria-label="Shapes">
                  {(['rect', 'ellipse', 'diamond'] as const).map((k) => <Btn key={k} label={{ rect: 'Rectangle (R)', ellipse: 'Ellipse (O)', diamond: 'Diamond (D)' }[k]} icon={k} on={shapeTool === k} onClick={() => { setShapeTool(k); setTool(k); setMenu(null); }} />)}
                </div>
              )}
            </div>
            <span className="wb-undo wide"><span className="wb-sep" />{undoRedo}</span>
          </>
        )}
      </nav>

      <div className="wb-zoom" role="group" aria-label="Zoom">
        <Btn label="Zoom out" icon="minus" onClick={() => zoomAt(1 / 1.2)} />
        <div className="wb-pop up">
          <button type="button" className="wb-btn wide" aria-label="Zoom options" onClick={() => setMenu(menu === 'zoom' ? null : 'zoom')}>{Math.round(z * 100)}%</button>
          {menu === 'zoom' && (
            <div className="wb-menu up right" role="menu" aria-label="Zoom options">
              <button type="button" role="menuitem" onClick={() => { fitTo(sorted); setMenu(null); }}>Zoom to fit <kbd>Shift 1</kbd></button>
              {[0.5, 1, 2].map((v) => <button key={v} type="button" role="menuitem" onClick={() => { zoomAt(v / z); setMenu(null); }}>{v * 100}%</button>)}
            </div>
          )}
        </div>
        <Btn label="Zoom in" icon="plus" onClick={() => zoomAt(1.2)} />
      </div>

      {share.isOpen && b.meta && <ShareMenu pageId={pageId} meta={b.meta} level={b.level} anchor={share.anchor} onClose={share.close} />}
    </div>
  );
}

function Swatches({ label, colors, current, fill, onPick }: { label: string; colors: Color[]; current: Color; fill?: boolean; onPick: (c: Color) => void }) {
  return (
    <div className="wb-menu swatches" role="menu" aria-label={label}>
      {colors.map((c) => (
        <button key={c} type="button" role="menuitemradio" aria-checked={current === c} aria-label={c === 'none' ? 'None' : c} title={c === 'none' ? 'None' : c} className={current === c ? 'on' : ''} onClick={() => onPick(c)}>
          <span className={`wb-swatch${fill ? '' : ' ring'}${c === 'none' ? ' none' : ''}`} style={fill ? { background: FILL[c] } : { borderColor: LINE[c] }} />
        </button>
      ))}
    </div>
  );
}
