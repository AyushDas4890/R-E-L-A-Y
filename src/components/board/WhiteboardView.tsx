// A whiteboard page: an endless canvas with shapes, sticky notes, text, frames, freehand strokes and arrows that stay
// joined to the shapes they connect, plus pictures, links, live databases and mind maps. Several canvas pages per board,
// pan and zoom, two bars (BoardBars.tsx), a style bar over the selection, undo and redo, copy and paste, everyone's
// cursor live, following someone's view and presenting. The canvas is SVG drawn here (Astryx has no drawing surface);
// the rules are in src/whiteboard.ts, src/mindmap.ts and src/boardSession.ts.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent, type ReactNode } from 'react';
import { useRelayCtx } from '../../ctx.ts';
import { useBoard } from '../../board-store.ts';
import type { AiTask } from '../../boardAi.ts';
import { oneLink, siteOf } from '../../boardEmbeds.ts';
import { besideBox, clearSpot, gridSize, make, sectionsFor, stickyGrid, type Side } from '../../boardLayout.ts';
import { REACTIONS, readSpot, spotAnchor } from '../../boardSession.ts';
import { fromTemplate, templatesFor, templateSize, type BoardTemplate } from '../../boardTemplates.ts';
import { confirmDialog, promptDialog, toast } from '../../dialogs.ts';
import { layoutMind, mindBranch, mindLines, mindRoot, mindSpot } from '../../mindmap.ts';
import type { ServerEvent } from '../../types.ts';
import { usePopover } from '../ui/Popover.tsx';
import { ShareMenu } from '../pages/ShareMenu.tsx';
import { CommentsPanel } from '../pages/SidePanels.tsx';
import { Avatar } from '../Avatar.tsx';
import {
  applyOps, arrowPoints, arrowRoute, bounds, carried, center, cleanShape, defaults, intersects, isContainer, routeMiddle, slides, strokeNear,
  type BoardDoc, type BoardOp, type Box, type Color, type End, type Font, type Shape, type ShapeKind, type Size,
  resizeBox, type Handle,
} from '../../whiteboard.ts';
import { arrange, around, snapTo, withGroups, type Arrange, type Guide } from '../../boardArrange.ts';
import { BoardBadges } from './BoardBadges.tsx';
import { MainBar, SecondBar, SHAPE_TOOLS, TemplateList, TimeUp, TOOL_BY_KEY, VoteBanner, type LiveKind, type Open, type ShapeTool, type Tool } from './BoardBars.tsx';
import { BoardCard } from './BoardCards.tsx';
import { BoardContext, BoardFind, BoardKeys } from './BoardHelp.tsx';
import { Btn, corners, FILL, FONT_FAMILY, FONT_LABEL, FONT_SIZE, KIND_LABEL, LINE, MARK, MOD, nid, PALETTE, smooth, Svg, Swatches, textColor } from './boardLook.tsx';
import { BoardAiPanel, BoardHistoryPanel } from './BoardPanels.tsx';
import '../../whiteboard.css';

type Cam = { x: number; y: number; z: number };
type Pt = { x: number; y: number };
type Drag =
  // `tap`: the frame or section it began on, picked when the press turns out not to be a drag.
  | { kind: 'pan'; sx: number; sy: number; cam: Cam; tap?: string; right?: boolean }
  | { kind: 'move'; start: Pt; before: BoardDoc; orig: Record<string, Shape>; moved: boolean; copied?: boolean }
  | { kind: 'resize'; id: string; handle: Handle; start: Pt; before: BoardDoc; orig: Box }
  | { kind: 'marquee'; start: Pt; base: string[]; tap?: string }
  | { kind: 'comment' }
  | { kind: 'create'; tool: Tool; start: Pt }
  // `side`: started on a shape's dot, where a press without a drag makes the next step.
  | { kind: 'arrow'; from: End; start: Pt; side?: Side }
  | { kind: 'end'; id: string; which: 'from' | 'to'; before: BoardDoc }
  | { kind: 'draw'; points: [number, number][]; marker: boolean }
  | { kind: 'erase'; ids: Set<string> };
type Menu = 'pages' | 'shapes' | 'fill' | 'line' | 'font' | 'more' | 'zoom' | 'react' | 'tasks' | 'arrange' | null;

const WORDS: ShapeKind[] = ['rect', 'ellipse', 'diamond', 'triangle', 'sticky', 'text', 'frame', 'section', 'mind', 'arrow'];
const TEXTY = (k: ShapeKind) => WORDS.includes(k);
// Kinds whose words can be styled: a frame's title and an arrow's label keep one look.
const STYLED = (k: ShapeKind) => TEXTY(k) && !isContainer(k) && k !== 'arrow';
const BOXY = (k: ShapeKind) => k === 'rect' || k === 'ellipse' || k === 'diamond' || k === 'triangle' || k === 'sticky';
const CARD = (k: ShapeKind) => k === 'image' || k === 'file' || k === 'embed' || k === 'data';
// Pictures and stamps keep their proportions.
const FIXED = (k: ShapeKind) => k === 'image' || k === 'stamp';
// Space between a shape's edge and its words: the same while they are typed, so nothing jumps.
const padOf = (k: ShapeKind) => (k === 'sticky' ? 16 : k === 'text' ? 2 : 10);
// Where a shape's words go: all of it, except in a triangle, which is wide only further down.
const wordBox = (s: Shape): Box => (s.kind === 'triangle' ? { x: s.x + s.w * 0.18, y: s.y + s.h * 0.4, w: s.w * 0.64, h: s.h * 0.6 } : { x: s.x, y: s.y, w: s.w, h: s.h });
const CREATE_TOOLS: Tool[] = ['rect', 'ellipse', 'diamond', 'triangle', 'sticky', 'text', 'frame', 'section', 'mind'];
const MAX_FILE = 10 * 1024 * 1024;
// How near a drag must come to jump into line, in pixels on screen.
const SNAP = 6;
const LABEL: Box = { x: 0, y: 0, w: 180, h: 34 };
// Shapes on the clipboard, so that they can go from one board to another.
const CLIP = 'text/x-relay-board';
// The first things to put on an empty board.
const STARTERS: { kind: ShapeKind; label: string; key: string }[] = [
  { kind: 'sticky', label: 'Sticky note', key: 'N' }, { kind: 'text', label: 'Text', key: 'T' }, { kind: 'rect', label: 'Shape', key: 'R' }, { kind: 'mind', label: 'Mind map', key: 'B' },
];
const sizeOf = (bytes: number): string => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);
export function WhiteboardView({ pageId, onOpen }: { pageId: string; onOpen: (id: string) => void }) {
  const { snap, send, listen } = useRelayCtx();
  const b = useBoard(pageId);
  // An earlier version being looked at, in place of the board as it is.
  const [seen, setSeen] = useState<{ id: string; board: BoardDoc } | null>(null);
  const doc = seen?.board ?? b.doc;
  const canEdit = (b.level === 'edit' || b.level === 'full') && !b.meta?.trashedAt;
  const editable = canEdit && !b.meta?.locked && !seen;
  const canTalk = (canEdit || b.level === 'comment') && !b.meta?.trashedAt && !seen;
  const [pageKey, setPageKey] = useState<string | null>(null);
  const page = doc?.pages.find((p) => p.id === pageKey) ?? doc?.pages[0];
  const shapes = page?.shapes ?? {};
  const [cam, setCam] = useState<Cam>({ x: 0, y: 0, z: 1 });
  const camRef = useRef(cam);
  camRef.current = cam;
  const [tool, setTool] = useState<Tool>('select');
  const [shapeTool, setShapeTool] = useState<ShapeTool>('rect');
  const [ink, setInk] = useState<{ draw: Color; marker: Color }>({ draw: 'black', marker: 'yellow' });
  const [stamp, setStamp] = useState('👍');
  // What is open from one of the bars, and the panel beside the board.
  const [open, setOpen] = useState<Open>(null);
  const [panel, setPanel] = useState<'comments' | 'ai' | 'history' | null>(null);
  // What the next comment is pinned to, and the thread opened from its pin.
  const [about, setAbout] = useState<string | null>(null);
  const [thread, setThread] = useState<string | null>(null);
  const [erasing, setErasing] = useState<Set<string> | null>(null);
  // The slide on screen while presenting.
  const [show, setShow] = useState<number | null>(null);
  const [uploads, setUploads] = useState<Record<string, Shape>>({});
  const links = useRef(new Map<string, { page: string; shape: string }>());
  // Databases asked for, and the canvas page each is for.
  const wantedData = useRef<{ page: string; at: number }[]>([]);
  // A plan just sent to become tasks: its new list goes on the board.
  const planned = useRef<string | null>(null);
  const copied = useRef<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [ghost, setGhost] = useState<{ box?: Box; line?: { a: Pt; b: Pt }; points?: [number, number][]; marker?: boolean } | null>(null);
  // The lines a drag snapped to.
  const [guides, setGuides] = useState<Guide[]>([]);
  const [context, setContext] = useState<Pt | null>(null);
  // When the right button was let go (Infinity while it is down). It opens the menu by itself, since the browser's own
  // event comes on the press on some systems and on the release on others.
  const rightAt = useRef(0);
  const [finding, setFinding] = useState(false);
  const [keys, setKeys] = useState(false);
  // The look of a shape, copied to put on others.
  const style = useRef<Partial<Shape> | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [menu, setMenuNow] = useState<Menu>(null);
  const setMenu = (m: Menu) => { setMenuNow(m); if (m) setOpen(null); };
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
  const one = selShapes.length === 1 ? selShapes[0] : null;
  // Selected things with words that aren't tasks yet.
  const worded = selShapes.filter((s) => STYLED(s.kind) && s.text.trim() && !s.task);
  const maxZ = sorted.length ? sorted[sorted.length - 1].z : 0;
  const minZ = sorted.length ? sorted[0].z : 0;

  const toWorld = (clientX: number, clientY: number): Pt => {
    const r = svgRef.current?.getBoundingClientRect();
    const c = camRef.current;
    return { x: (clientX - (r?.left ?? 0) - c.x) / c.z, y: (clientY - (r?.top ?? 0) - c.y) / c.z };
  };

  // The view starts fitted to what is on the page (or with the origin near the top left of an empty one).
  const fitTo = (list: Shape[], among = shapes, closest = 2) => {
    const r = svgRef.current?.getBoundingClientRect();
    if (!r) return;
    if (!list.length) return setCam({ x: r.width / 2 - 300, y: r.height / 2 - 200, z: 1 });
    const bs = list.map((s) => bounds(s, among));
    const x1 = Math.min(...bs.map((q) => q.x));
    const y1 = Math.min(...bs.map((q) => q.y));
    const x2 = Math.max(...bs.map((q) => q.x + q.w));
    const y2 = Math.max(...bs.map((q) => q.y + q.h));
    const z = Math.min(closest, Math.max(0.1, Math.min((r.width - (r.width < 640 ? 40 : 180)) / Math.max(1, x2 - x1), (r.height - 220) / Math.max(1, y2 - y1))));
    setCam({ x: r.width / 2 - ((x1 + x2) / 2) * z, y: r.height / 2 - ((y1 + y2) / 2) * z - 20, z });
  };
  useEffect(() => {
    if (!page || fitted.current === page.id) return;
    fitted.current = page.id;
    // A board with one note on it opens at its real size, not blown up.
    fitTo(Object.values(page.shapes), shapes, 1);
    // Only when a page is first shown.
  }, [page?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Exactly this box, as large as it goes: a slide, or what someone who is followed looks at.
  const showBox = (box: Box, pad = 0) => {
    const r = svgRef.current?.getBoundingClientRect();
    if (!r || !r.width || !r.height) return;
    const z = Math.min(8, Math.max(0.05, Math.min((r.width - pad * 2) / Math.max(1, box.w), (r.height - pad * 2) / Math.max(1, box.h))));
    setCam({ z, x: r.width / 2 - (box.x + box.w / 2) * z, y: r.height / 2 - (box.y + box.h / 2) * z });
  };
  // Moving the view oneself ends following.
  const { leader, follow } = b;
  const letGo = useCallback(() => { if (leader) follow(null); }, [leader, follow]);
  useEffect(() => {
    if (!b.look) return;
    fitted.current = b.look.page;
    setPageKey(b.look.page);
    showBox(b.look);
    // Only when they moved.
  }, [b.look]); // eslint-disable-line react-hooks/exhaustive-deps

  // To those who follow: what is on screen here, at most ten times a second, the last one always.
  const shareTimer = useRef<number | null>(null);
  const shareNow = useRef(() => {});
  shareNow.current = () => {
    const r = svgRef.current?.getBoundingClientRect();
    if (r && page && r.width > 0 && r.height > 0) b.share({ page: page.id, x: -cam.x / cam.z, y: -cam.y / cam.z, w: r.width / cam.z, h: r.height / cam.z });
  };
  useEffect(() => {
    if (!b.followers.length || shareTimer.current !== null) return;
    shareTimer.current = window.setTimeout(() => { shareTimer.current = null; shareNow.current(); }, 100);
  }, [cam, page?.id, b.followers]);
  useEffect(() => () => { if (shareTimer.current !== null) window.clearTimeout(shareTimer.current); }, []);

  // --- Presenting ---
  const deck = useMemo(() => slides(shapes), [shapes]);
  const slide = show === null ? null : deck[Math.min(show, deck.length - 1)] ?? null;
  useEffect(() => {
    if (show !== null && !deck.length) setShow(null);
  }, [show, deck.length]);
  const slideBox = slide ? `${slide.x} ${slide.y} ${slide.w} ${slide.h}` : '';
  useLayoutEffect(() => {
    if (!slide || !svgRef.current) return;
    const el = svgRef.current;
    const fit = () => showBox(slide, 28);
    fit();
    // The window grows to the whole screen a moment after it was asked to.
    const seenSize = new ResizeObserver(fit);
    seenSize.observe(el);
    return () => seenSize.disconnect();
  }, [slideBox]); // eslint-disable-line react-hooks/exhaustive-deps
  const present = () => {
    if (!deck.length) return toast('Put a frame around what you want to show first. Each frame is a slide.');
    letGo();
    setSelected([]);
    setPanel(null);
    setMenu(null);
    setTool('select');
    // Start with the frame that is selected.
    setShow(Math.max(0, deck.findIndex((s) => selected.includes(s.id))));
    // Without full screen (some phones, some settings) it still presents, inside the window.
    wrapRef.current?.requestFullscreen?.().catch(() => undefined);
  };
  const stopShow = () => {
    setShow(null);
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
  };
  useEffect(() => {
    const onFull = () => { if (!document.fullscreenElement) setShow(null); };
    document.addEventListener('fullscreenchange', onFull);
    return () => document.removeEventListener('fullscreenchange', onFull);
  }, []);
  const step = (by: number) => setShow((n) => (n === null ? n : Math.max(0, Math.min(deck.length - 1, n + by))));

  const zoomAt = (factor: number, sx?: number, sy?: number) => {
    letGo();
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
      // A live database scrolls by itself.
      if (!e.ctrlKey && !e.metaKey && (e.target as Element).closest('.wb-live')) return;
      e.preventDefault();
      if (show !== null) return;
      const r = el.getBoundingClientRect();
      // Some browsers count a mouse wheel in lines or pages, and not all turn it sideways for Shift.
      const unit = e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? r.height : 1;
      const [wx, wy] = e.shiftKey && !e.deltaX ? [e.deltaY * unit, 0] : [e.deltaX * unit, e.deltaY * unit];
      if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-e.deltaY * unit * 0.01), e.clientX - r.left, e.clientY - r.top);
      else { letGo(); setCam((c) => ({ ...c, x: c.x - wx, y: c.y - wy })); }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  });

  const op = (ops: BoardOp[], before?: BoardDoc) => page && b.change(ops, before);
  const patch = (ids: string[], p: Partial<Shape>) => page && b.change(ids.filter((id) => !shapes[id]?.locked || 'locked' in p).map((id) => ({ op: 'patch' as const, page: page.id, id, patch: p })));

  // The shape under a point, for joining arrows: the topmost one that isn't a line, frames only if nothing else is.
  const shapeAt = (p: Pt, except?: string): Shape | undefined => {
    const hits = [...sorted].reverse().filter((s) => s.id !== except && s.kind !== 'arrow' && s.kind !== 'draw' && intersects({ x: p.x, y: p.y, w: 0, h: 0 }, bounds(s, shapes)));
    return hits.find((s) => !isContainer(s.kind)) ?? hits[0];
  };
  const endAt = (p: Pt, except?: string): End => {
    const s = shapeAt(p, except);
    return s ? { shape: s.id, x: p.x, y: p.y } : { x: p.x, y: p.y };
  };

  // Changes to a mind map, followed by the moves that lay it out again.
  const laidOut = (ops: BoardOp[], ids: string[]): BoardOp[] => {
    if (!page || !b.docRef.current) return ops;
    const next = structuredClone(b.docRef.current);
    applyOps(next, ops);
    const after = next.pages.find((p) => p.id === page.id)?.shapes ?? {};
    const roots = new Set(ids.filter((id) => after[id]?.kind === 'mind').map((id) => mindRoot(after, id)));
    return [...ops, ...[...roots].flatMap((root) => Object.entries(layoutMind(after, root)).filter(([id]) => !after[id].locked).map(([id, at]) => ({ op: 'patch' as const, page: page.id, id, patch: at })))];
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
    const alone = s.kind === 'text' || (s.kind === 'mind' && s.parent && mindBranch(shapes, s.id).length === 1);
    if (alone && !draft.trim()) return op(laidOut([{ op: 'remove', page: page.id, ids: [s.id] }], s.parent ? [s.parent] : []));
    if (draft === s.text) return;
    const was = editBefore.current?.pages.find((p) => p.id === page.id)?.shapes[s.id];
    op(laidOut([{ op: 'patch', page: page.id, id: s.id, patch: { text: draft, ...(was && was.h !== s.h ? { h: s.h } : {}) } }], [s.id]), editBefore.current ?? undefined);
  };

  const create = (kind: ShapeKind, box: Box | null, at: Pt) => {
    if (!page) return;
    const d = defaults(kind);
    const w = box && box.w > 8 ? box.w : d.w;
    const h = box && box.h > 8 ? box.h : d.h;
    const x = box && box.w > 8 ? box.x : at.x - w / 2;
    const y = box && box.h > 8 ? box.y : at.y - h / 2;
    const shape: Shape = { ...d, id: nid(), x, y, w, h, z: isContainer(kind) ? minZ - 1 : maxZ + 1 };
    op([{ op: 'put', page: page.id, shape }]);
    setTool('select');
    setSelected([shape.id]);
    if (kind === 'text' || kind === 'sticky' || kind === 'mind') write(shape.id);
  };
  // Starts typing in a shape that was just made.
  const write = (id: string) => {
    editBefore.current = structuredClone(b.docRef.current);
    setSelected([id]);
    setEditing(id);
    setDraft('');
  };
  // The next idea of a mind map: under `parent`, or beside `after`.
  const addIdea = (parent: Shape, after?: string, side?: 'left' | 'right') => {
    if (!page) return;
    const { w, h } = defaults('mind');
    const spot = mindSpot(shapes, parent.id, { w, h }, after);
    if (side && !parent.parent) {
      spot.x = side === 'left' ? parent.x - w - 64 : parent.x + parent.w + 64;
      spot.y = Math.max(parent.y, ...Object.values(shapes).filter((s) => s.parent === parent.id).map((s) => s.y)) + 1;
    }
    // A branch keeps its colour; each new branch takes the next one.
    const branches = Object.values(shapes).filter((s) => s.parent === parent.id).length;
    const stroke = parent.parent ? parent.stroke : (['blue', 'green', 'orange', 'pink', 'teal', 'red'] as Color[])[branches % 6];
    const shape = make('mind', nid, { parent: parent.id, ...spot, stroke, z: maxZ + 1 });
    op(laidOut([{ op: 'put', page: page.id, shape }], [shape.id]));
    write(shape.id);
  };
  // A press on a shape's dot: a copy of it beside, joined to it. The way a flowchart grows.
  const nextStep = (from: Shape, side: Side) => {
    if (!page) return;
    if (from.kind === 'mind') return addIdea(from, undefined, side === 'left' ? 'left' : 'right');
    const box = besideBox(from, side, sorted.filter((s) => s.kind !== 'arrow' && s.kind !== 'draw' && !isContainer(s.kind)).map((s) => bounds(s, shapes)));
    const { link: _link, task: _task, url: _url, note: _note, ...look } = from;
    const shape: Shape = { ...look, kind: BOXY(from.kind) || from.kind === 'text' ? from.kind : 'rect', ...box, id: nid(), text: '', locked: false, z: maxZ + 1 };
    const arrow = make('arrow', nid, { from: { shape: from.id, ...center(from) }, to: { shape: shape.id, ...center(box) }, elbow: from.kind !== 'sticky', z: maxZ + 2 });
    op([{ op: 'put', page: page.id, shape }, { op: 'put', page: page.id, shape: arrow }]);
    write(shape.id);
  };
  // The middle of what is showing, and room near it for something this large.
  const middle = (): Pt => {
    const r = svgRef.current?.getBoundingClientRect();
    return r ? toWorld(r.left + r.width / 2, r.top + r.height / 2) : { x: 0, y: 0 };
  };
  const roomFor = (size: { w: number; h: number }): Pt => {
    const c = middle();
    return clearSpot({ x: Math.round(c.x - size.w / 2), y: Math.round(c.y - size.h / 2) }, size, sorted.filter((s) => s.kind !== 'draw').map((s) => bounds(s, shapes)));
  };
  // Adds ready-made shapes, selects them and brings them into view.
  const addAll = (list: Shape[], more: BoardOp[] = []) => {
    if (!page || !list.length) return;
    op([...list.map((shape) => ({ op: 'put' as const, page: page.id, shape })), ...more]);
    setTool('select');
    setSelected(list.length > 1 && list.some((s) => isContainer(s.kind)) ? [] : list.map((s) => s.id));
    const all = { ...shapes, ...Object.fromEntries(list.map((s) => [s.id, s])) };
    letGo();
    fitTo(list, all);
  };
  const applyTemplate = (t: BoardTemplate) => addAll(fromTemplate(t, sorted.length ? roomFor(templateSize(t)) : { x: 0, y: 0 }, maxZ, nid));

  // --- Links, pictures, files and databases ---
  const addLink = (link: string, at?: Pt) => {
    if (!page) return;
    const d = defaults('embed');
    const spot = at ? { x: at.x - d.w / 2, y: at.y - d.h / 2 } : roomFor(d);
    const shape = make('embed', nid, { ...spot, link, text: siteOf(link), z: maxZ + 1 });
    op([{ op: 'put', page: page.id, shape }]);
    setTool('select');
    setSelected([shape.id]);
    links.current.set(link, { page: page.id, shape: shape.id });
    send({ t: 'unfurl', url: link });
  };
  const askLink = async () => {
    const url = await promptDialog({ title: 'Add a link', label: 'Link', placeholder: 'https://', confirmLabel: 'Add', validate: (v) => (oneLink(v) ? '' : 'Links start with http:// or https://') });
    const link = oneLink(url ?? '');
    if (link) addLink(link);
  };
  const addFiles = (files: File[], at?: Pt) => {
    if (!page || !editable) return;
    const from = at ?? middle();
    files.slice(0, 10).forEach((file, i) => {
      if (file.size > MAX_FILE) return toast(`${file.name} is too large (limit 10 MB).`, 'error');
      const reader = new FileReader();
      reader.onerror = () => toast(`${file.name} could not be read.`, 'error');
      reader.onload = () => {
        const dataUrl = String(reader.result);
        const place = (kind: 'image' | 'file', w: number, h: number) => {
          const shape = make(kind, nid, { text: file.name, w, h, x: from.x - w / 2 + i * 32, y: from.y - h / 2 + i * 32, z: maxZ + 1 + i, ...(kind === 'file' ? { note: sizeOf(file.size) } : {}) });
          setUploads((u) => ({ ...u, [shape.id]: shape }));
          send({ t: 'pageUpload', id: pageId, blockId: shape.id, file: { name: file.name, type: file.type, size: file.size, dataUrl } });
          // The server says why an upload failed, but not which: a place that nothing came for is taken away.
          window.setTimeout(() => setUploads(({ [shape.id]: _late, ...rest }) => rest), 60_000);
        };
        const d = defaults('file');
        if (!/^image\//.test(file.type)) return place('file', d.w, d.h);
        const img = new Image();
        img.onload = () => {
          const k = Math.min(1, 480 / Math.max(img.naturalWidth, img.naturalHeight, 1));
          place('image', Math.max(24, Math.round(img.naturalWidth * k)), Math.max(24, Math.round(img.naturalHeight * k)));
        };
        // Not a picture this browser can show: a file like any other.
        img.onerror = () => place('file', d.w, d.h);
        img.src = dataUrl;
      };
      reader.readAsDataURL(file);
    });
    setTool('select');
  };
  const addData = (ref: string, onPage = page?.id) => {
    if (!onPage) return;
    const { w, h } = defaults('data');
    const shape = make('data', nid, { ref, ...roomFor({ w, h }), z: maxZ + 1 });
    b.change([{ op: 'put', page: onPage, shape }]);
    if (onPage !== page?.id) return;
    setTool('select');
    setSelected([shape.id]);
    letGo();
    fitTo([shape], { [shape.id]: shape });
  };
  const newData = (kind: LiveKind) => {
    if (!page) return;
    wantedData.current.push({ page: page.id, at: Date.now() });
    send({ t: 'dbCreate', parentId: pageId, title: { table: 'Tasks', board: 'Kanban', timeline: 'Timeline' }[kind], preset: kind === 'timeline' ? 'projects' : 'tasks', layout: kind });
  };
  const templates = useMemo(() => templatesFor(b.meta?.title ?? ''), [b.meta?.title]);
  const showOpen = (o: Open) => { setOpen(o); if (o) setMenuNow(null); };
  const databases = useMemo(() => snap.pages.filter((n) => n.kind === 'database' && !n.trashed).sort((x, y) => y.editedAt - x.editedAt), [snap.pages]);

  // Answers from the server that end up on the board.
  const hear = useRef<(ev: ServerEvent) => void>(() => {});
  hear.current = (ev) => {
    if (ev.t === 'pageCreated') {
      // One that was refused is never answered: a page made later is not it.
      wantedData.current = wantedData.current.filter((w) => Date.now() - w.at < 10_000);
      const want = wantedData.current.shift();
      return want && addData(ev.id, want.page);
    }
    if (ev.t === 'pageUploaded' && ev.id === pageId && uploads[ev.blockId]) {
      const { [ev.blockId]: shape, ...rest } = uploads;
      setUploads(rest);
      if (page) b.change([{ op: 'put', page: page.id, shape: { ...shape, url: ev.url } }]);
      return;
    }
    if (ev.t === 'linkPreview' && links.current.has(ev.url)) {
      const to = links.current.get(ev.url)!;
      links.current.delete(ev.url);
      const v = ev.preview;
      if (v) b.change([{ op: 'patch', page: to.page, id: to.shape, patch: { text: v.title.slice(0, 200), note: v.site || siteOf(ev.url), ...(v.image ? { url: v.image } : {}) } }]);
      return;
    }
    if (ev.t === 'boardTasks' && ev.id === pageId) {
      if (planned.current) addData(ev.dbId, planned.current);
      planned.current = null;
      toast(`${ev.count} ${ev.count === 1 ? 'task' : 'tasks'} made.`, 'info', 8000, { label: 'Open', onClick: () => onOpen(ev.dbId) });
    }
  };
  useEffect(() => listen((ev) => hear.current(ev)), [listen]);

  // --- Relay AI's answers, once accepted ---
  const addIdeas = (notes: string[]) => addAll(stickyGrid(notes, roomFor(gridSize(notes.length)), maxZ, nid));
  const addSummary = (text: string) => {
    const lines = text.split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(l.length / 62)), 0);
    const size = { w: 480, h: lines * 19 + 44 };
    addAll([make('rect', nid, { ...roomFor(size), ...size, text, fill: 'white', stroke: 'gray', align: 'left', size: 's', z: maxZ + 1 })]);
  };
  const addGroups = (groups: { name: string; ids: string[] }[]) => {
    const at0 = sectionsFor(groups, shapes, { x: 0, y: 0 }, minZ, nid).sections;
    if (!at0.length || !page) return;
    const size = { w: Math.max(...at0.map((s) => s.x + s.w)), h: Math.max(...at0.map((s) => s.h)) };
    const { sections, moves } = sectionsFor(groups, shapes, roomFor(size), minZ, nid);
    addAll(sections, moves.filter((m) => !shapes[m.id].locked).map(({ id, x, y }) => ({ op: 'patch', page: page.id, id, patch: { x, y } })));
  };
  const addPlan = (goal: string, tasks: AiTask[], as: 'tasks' | 'notes') => {
    if (!page) return;
    if (as === 'tasks') {
      planned.current = page.id;
      return send({ t: 'boardTasks', id: pageId, page: page.id, dbId: null, items: tasks.map((t) => ({ title: t.title, priority: t.priority })) });
    }
    const size = gridSize(tasks.length);
    const at = roomFor({ w: size.w, h: size.h + 80 });
    addAll([...(goal ? [make('text', nid, { ...at, text: goal, w: Math.max(480, size.w), h: 64, font: 'heading', z: maxZ + 1 })] : []), ...stickyGrid(tasks.map((t) => t.title), { x: at.x, y: at.y + (goal ? 80 : 0) }, maxZ + 1, nid, 'green')]);
  };
  const makeTasks = (dbId: string | null) => {
    if (!page) return;
    setMenu(null);
    send({ t: 'boardTasks', id: pageId, page: page.id, dbId, items: worded.map((s) => ({ title: s.text, shape: s.id })) });
  };

  // --- Comments ---
  const commentOn = (anchor: string) => {
    setTool('select');
    setThread(null);
    setAbout(anchor);
    setPanel('comments');
  };
  const goTo = (id: string) => {
    const spot = readSpot(id);
    const at = spot?.page ?? doc?.pages.find((p) => Object.hasOwn(p.shapes, id))?.id;
    const target = at && doc?.pages.find((p) => p.id === at);
    if (!target) return;
    letGo();
    fitted.current = at;
    setPageKey(at);
    if (!spot) setSelected([id]);
    const box = spot ? { x: spot.x - 300, y: spot.y - 200, w: 600, h: 400 } : bounds(target.shapes[id], target.shapes);
    const r = svgRef.current?.getBoundingClientRect();
    const z = Math.min(1.5, Math.max(0.3, camRef.current.z));
    if (r) setCam({ z, x: r.width / 2 - (box.x + box.w / 2) * z, y: r.height / 2 - (box.y + box.h / 2) * z });
  };
  const anchorWords = (id: string): string => {
    if (readSpot(id)) return 'a spot on the board';
    const s = doc?.pages.find((p) => Object.hasOwn(p.shapes, id))?.shapes[id];
    return s ? s.text.slice(0, 80) || KIND_LABEL[s.kind].toLowerCase() : 'something deleted';
  };
  // In the middle of what is showing: from the empty board's buttons, and Enter with a tool picked.
  const createHere = (kind: ShapeKind) => {
    create(kind, null, middle());
  };

  const sendCursor = (p: Pt) => {
    if (!page || Date.now() - lastCursor.current < 80) return;
    lastCursor.current = Date.now();
    b.cursor(page.id, p.x, p.y);
  };

  const erase = (ids: Set<string>, p: Pt) => {
    for (const s of sorted) if (s.kind === 'draw' && !s.locked && strokeNear(s, p.x, p.y, 8 / camRef.current.z)) ids.add(s.id);
    setErasing(new Set(ids));
  };

  // --- Pointer handling on the canvas ---
  const onDown = (e: RPointerEvent<SVGSVGElement>) => {
    if (!page) return;
    // Keys go to the board once someone works on it (the title field, if it had focus, saves on blur).
    if (!editing) wrapRef.current?.focus({ preventScroll: true });
    setMenuNow(null);
    setOpen(null);
    if (show !== null) return;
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
    if (e.button === 2) {
      // The right button moves the view from anywhere, over shapes too; without a drag it opens the menu.
      rightAt.current = Infinity;
      drag.current = { kind: 'pan', sx: e.clientX, sy: e.clientY, cam: camRef.current, right: true };
      return;
    }
    if (tool === 'hand' || spaceDown || e.button === 1) {
      drag.current = { kind: 'pan', sx: e.clientX, sy: e.clientY, cam: camRef.current };
      return;
    }
    if (tool === 'comment' && canTalk) {
      // Placed on release: the press itself still moves the focus to the board, away from the comment box.
      drag.current = { kind: 'comment' };
      return;
    }
    if (!editable) {
      const id = target?.getAttribute('data-shape');
      setSelected(id ? [id] : []);
      drag.current = id ? null : { kind: 'pan', sx: e.clientX, sy: e.clientY, cam: camRef.current };
      return;
    }
    if (tool === 'draw' || tool === 'marker') {
      drag.current = { kind: 'draw', points: [[p.x, p.y]], marker: tool === 'marker' };
      setGhost({ points: [[p.x, p.y]], marker: tool === 'marker' });
      return;
    }
    if (tool === 'eraser') {
      const d = { kind: 'erase' as const, ids: new Set<string>() };
      drag.current = d;
      erase(d.ids, p);
      return;
    }
    if (tool === 'stamp') {
      const d = defaults('stamp');
      op([{ op: 'put', page: page.id, shape: make('stamp', nid, { text: stamp, x: p.x - d.w / 2, y: p.y - d.h / 2, z: maxZ + 1 }) }]);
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
      drag.current = { kind: 'resize', id: sel[0], handle, start: p, before: structuredClone(b.docRef.current!), orig: { x: shapes[sel[0]].x, y: shapes[sel[0]].y, w: shapes[sel[0]].w, h: shapes[sel[0]].h } };
      return;
    }
    const dot = target?.getAttribute('data-dot');
    if (dot && shapes[dot]) {
      const c = center(shapes[dot]);
      drag.current = { kind: 'arrow', from: { shape: dot, x: c.x, y: c.y }, start: p, side: target?.getAttribute('data-side') as Side };
      return;
    }
    const end = target?.getAttribute('data-end') as 'from' | 'to' | null;
    if (end && sel.length === 1 && shapes[sel[0]]?.kind === 'arrow') {
      drag.current = { kind: 'end', id: sel[0], which: end, before: structuredClone(b.docRef.current!) };
      return;
    }
    const id = target?.getAttribute('data-shape');
    // The empty inside of a frame or section is a place to move around in like the rest of the board, until it is
    // selected. Its title and its edge always move it.
    const inside = id && shapes[id] && isContainer(shapes[id].kind) && !sel.includes(id) && !onEdge(shapes[id], p) ? id : undefined;
    if (id && shapes[id] && !inside) {
      const whole = withGroups([id], shapes);
      const next = e.shiftKey ? (sel.includes(id) ? sel.filter((x) => !whole.includes(x)) : [...new Set([...sel, ...whole])]) : sel.includes(id) ? sel : whole;
      setSelected(next);
      // What moves: the selection, everything inside a selected frame or section, and what hangs from an idea.
      const moving = new Set(carried(next, shapes));
      for (const x of [...moving]) if (shapes[x].kind === 'mind') for (const y of mindBranch(shapes, x)) if (!shapes[y].locked) moving.add(y);
      const orig = Object.fromEntries([...moving].map((x) => [x, structuredClone(shapes[x])]));
      drag.current = { kind: 'move', start: p, before: structuredClone(b.docRef.current!), orig, moved: false };
      return;
    }
    // Dragging the board itself moves the view; with Shift it picks what is in a box.
    if (e.shiftKey) {
      drag.current = { kind: 'marquee', start: p, base: sel, tap: inside };
      return;
    }
    drag.current = { kind: 'pan', sx: e.clientX, sy: e.clientY, cam: camRef.current, tap: inside };
    setSelected([]);
  };

  // On the title or the edge of a frame or section.
  const onEdge = (s: Shape, p: Pt): boolean => {
    const near = 8 / camRef.current.z;
    return p.y < s.y + (s.kind === 'section' ? 44 : near) || p.y > s.y + s.h - near || p.x < s.x + near || p.x > s.x + s.w - near;
  };

  const onMove = (e: RPointerEvent<SVGSVGElement>) => {
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch.current && pointers.current.size === 2) {
      const [a, c] = [...pointers.current.values()];
      const dist = Math.hypot(a.x - c.x, a.y - c.y);
      const mid = { x: (a.x + c.x) / 2, y: (a.y + c.y) / 2 };
      const r = svgRef.current!.getBoundingClientRect();
      const p0 = pinch.current;
      letGo();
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
    if (d.kind === 'erase') return erase(d.ids, p);
    if (d.kind === 'pan') {
      // A hand that shakes while clicking doesn't move the board.
      if (camRef.current === d.cam && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 3) return;
      letGo();
    }
    if (d.kind === 'pan') return setCam({ ...d.cam, x: d.cam.x + e.clientX - d.sx, y: d.cam.y + e.clientY - d.sy });
    if (d.kind === 'draw') {
      const last = d.points[d.points.length - 1];
      if (Math.hypot(p.x - last[0], p.y - last[1]) * camRef.current.z < 2) return;
      d.points.push([p.x, p.y]);
      return setGhost({ points: [...d.points], marker: d.marker });
    }
    if (d.kind === 'create' || d.kind === 'marquee') {
      const box = { x: Math.min(d.start.x, p.x), y: Math.min(d.start.y, p.y), w: Math.abs(p.x - d.start.x), h: Math.abs(p.y - d.start.y) };
      setGhost({ box });
      if (d.kind === 'marquee') {
        const inside = sorted.filter((s) => intersects(box, bounds(s, shapes))).map((s) => s.id);
        setSelected(withGroups([...new Set([...d.base, ...inside])], shapes));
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
      let dx = p.x - d.start.x;
      let dy = p.y - d.start.y;
      if (!d.moved && Math.hypot(dx, dy) * camRef.current.z < 3) return;
      if (!d.moved && e.altKey) {
        // With Alt held, copies are dragged away and the originals stay.
        const from = Object.values(d.orig).sort((a, c) => a.z - c.z);
        const copies = clone(from, 0, 0);
        const now = new Map(from.map((s, i) => [s.id, copies[i].id]));
        d.copied = true;
        d.orig = Object.fromEntries(copies.map((s) => [s.id, s]));
        b.preview(copies.map((shape) => ({ op: 'put' as const, page: page.id, shape: structuredClone(shape) })));
        setSelected(sel.flatMap((id) => now.get(id) ?? []));
      }
      d.moved = true;
      // Shift keeps to one direction.
      const only = e.shiftKey ? (Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y') : null;
      if (only === 'x') dy = 0;
      if (only === 'y') dx = 0;
      const solid = Object.values(d.orig).filter((s) => s.kind !== 'arrow' && s.kind !== 'draw');
      if (solid.length && !e.ctrlKey && !e.metaKey) {
        const box = around(solid);
        const every = [0, 0.5, 1];
        const near = snapTo({ ...box, x: box.x + dx, y: box.y + dy }, inSight(d.orig), SNAP / camRef.current.z, { x: only === 'y' ? [] : every, y: only === 'x' ? [] : every });
        dx += near.dx;
        dy += near.dy;
        setGuides(near.guides);
      } else setGuides([]);
      b.preview(Object.values(d.orig).map((s) => ({ op: 'patch' as const, page: page.id, id: s.id, patch: moved(s, dx, dy) })));
      return;
    }
    if (d.kind === 'resize') {
      const keep = e.shiftKey !== FIXED(shapes[d.id]?.kind);
      const dx = p.x - d.start.x;
      const dy = p.y - d.start.y;
      let box = resizeBox(d.orig, d.handle, dx, dy, keep);
      if (!keep && !e.ctrlKey && !e.metaKey) {
        const side = (near: string, far: string) => (d.handle.includes(near) ? [0] : d.handle.includes(far) ? [1] : []);
        const at = snapTo(box, inSight({ [d.id]: true }), SNAP / camRef.current.z, { x: side('w', 'e'), y: side('n', 's') });
        box = resizeBox(d.orig, d.handle, dx + at.dx, dy + at.dy);
        setGuides(at.guides);
      } else setGuides([]);
      b.preview([{ op: 'patch', page: page.id, id: d.id, patch: { ...box } }]);
    }
  };

  // What a drag can line up with: the boxes on screen, apart from those being dragged.
  const inSight = (dragged: Record<string, unknown>): Box[] => {
    const r = svgRef.current?.getBoundingClientRect();
    const c = camRef.current;
    const view = { x: -c.x / c.z, y: -c.y / c.z, w: (r?.width ?? 0) / c.z, h: (r?.height ?? 0) / c.z };
    return sorted.filter((s) => !Object.hasOwn(dragged, s.id) && s.kind !== 'arrow' && s.kind !== 'draw' && s.kind !== 'stamp' && intersects(view, s));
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
    setGuides([]);
    setErasing(null);
    if (!d || !page) return;
    // The system took the pointer away (a notification, a gesture): nothing new is placed.
    if (e.type === 'pointercancel' && (d.kind === 'draw' || d.kind === 'create' || d.kind === 'arrow' || d.kind === 'erase')) return;
    if (d.kind === 'pan') {
      if (d.right) {
        rightAt.current = Date.now();
        if (camRef.current === d.cam && e.type !== 'pointercancel') menuAt(e.clientX, e.clientY, downOn.current);
        return;
      }
      if (d.tap && camRef.current === d.cam && shapes[d.tap]) setSelected(withGroups([d.tap], shapes));
      return;
    }
    const p = toWorld(e.clientX, e.clientY);
    if (d.kind === 'marquee') {
      if (d.tap && Math.hypot(p.x - d.start.x, p.y - d.start.y) * camRef.current.z < 3) setSelected([...new Set([...d.base, ...withGroups([d.tap], shapes)])]);
      return;
    }
    if (d.kind === 'comment') {
      if (e.type === 'pointercancel') return;
      const s = shapeAt(p);
      return commentOn(s && !isContainer(s.kind) ? s.id : spotAnchor(page.id, p.x, p.y));
    }
    if (d.kind === 'erase') return op(d.ids.size ? [{ op: 'remove', page: page.id, ids: [...d.ids] }] : []);
    if (d.kind === 'draw') {
      if (d.points.length < 2) return;
      const xs = d.points.map((q) => q[0]);
      const ys = d.points.map((q) => q[1]);
      const ox = Math.min(...xs);
      const oy = Math.min(...ys);
      const shape: Shape = { ...defaults('draw'), id: nid(), stroke: d.marker ? ink.marker : ink.draw, ...(d.marker ? { marker: true } : {}), x: ox, y: oy, z: maxZ + 1, w: Math.max(...xs) - ox, h: Math.max(...ys) - oy, points: d.points.map(([x, y]) => [x - ox, y - oy]) };
      return op([{ op: 'put', page: page.id, shape }]);
    }
    if (d.kind === 'create') {
      const box = { x: Math.min(d.start.x, p.x), y: Math.min(d.start.y, p.y), w: Math.abs(p.x - d.start.x), h: Math.abs(p.y - d.start.y) };
      return create(d.tool as ShapeKind, box.w > 8 || box.h > 8 ? box : null, p);
    }
    if (d.kind === 'arrow') {
      if (Math.hypot(p.x - d.start.x, p.y - d.start.y) * camRef.current.z < 8) {
        if (d.side && d.from.shape && shapes[d.from.shape]) nextStep(shapes[d.from.shape], d.side);
        return;
      }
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
      if (d.copied) return op(Object.keys(d.orig).filter((id) => now[id]).map((id) => ({ op: 'put', page: page.id, shape: structuredClone(now[id]) })), d.before);
      const ops: BoardOp[] = Object.keys(d.orig).filter((id) => now[id]).map((id) => ({ op: 'patch', page: page.id, id, patch: moved(d.orig[id], now[id].x - d.orig[id].x, now[id].y - d.orig[id].y) }));
      op(laidOut(ops, Object.keys(d.orig)), d.before);
    }
  };

  const onDouble = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!editable || !page || tool !== 'select') return;
    const id = downOn.current;
    const p = toWorld(e.clientX, e.clientY);
    if (id && shapes[id] && !(isContainer(shapes[id].kind) && !onEdge(shapes[id], p))) return startEdit(shapes[id]);
    // Double-click on empty canvas, or inside a frame or section: a text box there.
    create('text', null, p);
  };

  // --- Commands ---
  const remove = () => {
    if (!page || !sel.length) return;
    // An idea goes with everything that hangs from it.
    const ids = new Set(sel.flatMap((id) => (shapes[id].kind === 'mind' ? mindBranch(shapes, id) : [id])));
    const parents = sel.flatMap((id) => (shapes[id].parent && !ids.has(shapes[id].parent!) ? [shapes[id].parent!] : []));
    op(laidOut([{ op: 'remove', page: page.id, ids: [...ids] }], parents));
    setSelected([]);
  };
  const clone = (list: Shape[], dx: number, dy: number): Shape[] => {
    const ids = new Map(list.map((s) => [s.id, nid()]));
    // Copies of a group are a group of their own.
    const groups = new Map(list.flatMap((s) => (s.group ? [[s.group, ''] as [string, string]] : [])));
    for (const g of groups.keys()) groups.set(g, nid());
    let z = maxZ;
    return list.map((s) => {
      const c = structuredClone(s);
      c.id = ids.get(s.id)!;
      c.x += dx;
      c.y += dy;
      c.z = (z += 1);
      c.locked = false;
      // The copy of a note isn't the same task.
      delete c.task;
      if (c.parent) c.parent = ids.get(c.parent);
      if (c.group) c.group = groups.get(c.group);
      if (c.kind === 'arrow') {
        const re = (e: End | undefined): End | undefined => (e ? (e.shape && ids.has(e.shape) ? { ...e, shape: ids.get(e.shape), x: e.x + dx, y: e.y + dy } : { x: e.x + dx, y: e.y + dy }) : e);
        c.from = re(c.from);
        c.to = re(c.to);
      }
      return c;
    });
  };
  const paste = (list: Shape[], at?: Pt) => {
    if (!page || !list.length) return;
    // At a point: their middle goes there. Otherwise a little beside the originals.
    const box = at && around(list.map((s) => bounds(s, Object.fromEntries(list.map((x) => [x.id, x])))));
    const copies = box ? clone(list, at.x - box.x - box.w / 2, at.y - box.y - box.h / 2) : clone(list, 24, 24);
    op(copies.map((shape) => ({ op: 'put' as const, page: page.id, shape })));
    setSelected(copies.map((s) => s.id));
    clipboard.current = copies;
  };
  const reorder = (front: boolean) => {
    if (!page) return;
    let z = front ? maxZ : minZ;
    op(selShapes.map((s) => ({ op: 'patch' as const, page: page.id, id: s.id, patch: { z: front ? (z += 1) : (z -= 1) } })));
  };

  const loose = selShapes.filter((s) => !s.locked);
  const group = () => { if (loose.length > 1) patch(loose.map((s) => s.id), { group: nid() }); };
  const ungroup = () => { if (loose.some((s) => s.group)) patch(loose.filter((s) => s.group).map((s) => s.id), { group: undefined }); };
  const lineUp = (how: Arrange) => {
    if (!page) return;
    op(arrange(how, sel, shapes).map((m) => ({ op: 'patch' as const, page: page.id, id: m.id, patch: moved(shapes[m.id], m.dx, m.dy) })));
  };
  const copyStyle = () => {
    if (!selShapes.length) return;
    const { fill, stroke, font, size, bold, italic, align, dashed } = selShapes[0];
    style.current = { fill, stroke, font, size, bold, italic, align, dashed };
  };
  const pasteStyle = () => { if (style.current) patch(sel, style.current); };
  // The selection as a picture, or the whole page when nothing is selected.
  const savePicture = async (what: Shape[]) => {
    if (!page) return;
    if (!what.length) return toast('There is nothing on this page to save yet.');
    try {
      const { boardPicture } = await import('./boardPicture.ts');
      const family = (wrapRef.current && getComputedStyle(wrapRef.current).getPropertyValue('--wb-font').trim()) || 'Inter, system-ui, sans-serif';
      const blob = await boardPicture(what, shapes, family);
      if (!blob) throw new Error('no picture');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${`${b.meta?.title || 'Whiteboard'} - ${page.name}`.replace(/[\\/:*?"<>|]+/g, ' ').trim()}.png`;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    } catch (err) {
      console.warn('saving the board as a picture failed', err);
      toast('The picture could not be made. Try again, or select a smaller part.', 'error');
    }
  };
  const openContext = (e: React.MouseEvent) => {
    if (show !== null || (e.target as Element).closest('.wb-live, .wb-editor, .wb-frame-edit, a')) return;
    e.preventDefault();
    if (Date.now() - rightAt.current < 500) return;
    // From the keyboard or a long press, but not in the middle of a drag.
    const d = drag.current;
    if (d && !(d.kind === 'marquee' || (d.kind === 'move' && !d.moved) || (d.kind === 'pan' && camRef.current === d.cam))) return;
    drag.current = null;
    setGhost(null);
    menuAt(e.clientX, e.clientY, (e.target as Element).closest('[data-shape]')?.getAttribute('data-shape') ?? (d ? downOn.current : null));
  };
  const menuAt = (x: number, y: number, id: string | null) => {
    if (id && shapes[id]) { if (!sel.includes(id)) setSelected(withGroups([id], shapes)); } else setSelected([]);
    setMenu(null);
    setContext({ x, y });
  };

  // Picking a tool that is already picked, from the keyboard, places one in the middle of the view.
  const pickTool = (t: Tool, e?: React.MouseEvent) => {
    setMenuNow(null);
    if (e?.detail === 0 && tool === t && CREATE_TOOLS.includes(t)) return createHere(t as ShapeKind);
    setTool(t);
    if ((SHAPE_TOOLS as readonly Tool[]).includes(t)) setShapeTool(t as ShapeTool);
  };

  // Keys: tools by letter, delete, undo/redo, copy/paste/duplicate, select all, nudge, zoom.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (show !== null) {
        const by = ({ ArrowRight: 1, ArrowDown: 1, PageDown: 1, ' ': 1, Enter: 1, ArrowLeft: -1, ArrowUp: -1, PageUp: -1 } as Record<string, number>)[e.key];
        if (e.key === 'Escape') stopShow();
        else if (by && !((e.key === ' ' || e.key === 'Enter') && t.closest('button, a'))) step(by);
        else return;
        return e.preventDefault();
      }
      if (editing || keys || t.closest('input, textarea, select, [contenteditable="true"], .wb-live, .wb-fly, .side-panel') || !wrapRef.current?.contains(t) && t !== document.body) return;
      // Space, Enter and arrows on a button or in a menu belong to it.
      if ((e.key === ' ' || e.key === 'Enter' || e.key.startsWith('Arrow')) && t.closest('button, a, [role="menu"]')) return;
      const mod = e.ctrlKey || e.metaKey;
      if (e.key === ' ' && !spaceDown) { setSpaceDown(true); e.preventDefault(); return; }
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) b.redo(); else b.undo(); return; }
      if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); b.redo(); return; }
      if (mod && e.key.toLowerCase() === 'a') { e.preventDefault(); setSelected(sorted.map((s) => s.id)); return; }
      if (mod && e.key.toLowerCase() === 'd' && editable) { e.preventDefault(); paste(selShapes); return; }
      if (mod && e.key.toLowerCase() === 'f' && !e.altKey && !e.shiftKey) { e.preventDefault(); setFinding(true); return; }
      if (mod && e.key.toLowerCase() === 'g' && editable) { e.preventDefault(); if (e.shiftKey) ungroup(); else group(); return; }
      // By place on the keyboard: with Alt the letter itself may be another one.
      if (mod && e.altKey && editable && (e.code === 'KeyC' || e.code === 'KeyV')) { e.preventDefault(); if (e.code === 'KeyC') copyStyle(); else pasteStyle(); return; }
      if (mod && (e.key === '=' || e.key === '+')) { e.preventDefault(); zoomAt(1.2); return; }
      if (mod && e.key === '-') { e.preventDefault(); zoomAt(1 / 1.2); return; }
      if (mod && e.key === '0') { e.preventDefault(); zoomAt(1 / camRef.current.z); return; }
      if (mod) return;
      if ((e.key === 'Delete' || e.key === 'Backspace') && editable) { e.preventDefault(); remove(); return; }
      if (e.key === 'Escape' && (menu || open)) { setMenu(null); setOpen(null); return; }
      if (e.key === 'Escape' && b.leader) { b.follow(null); return; }
      if (e.key === 'Enter' && editable && CREATE_TOOLS.includes(tool)) { e.preventDefault(); createHere(tool as ShapeKind); return; }
      if (e.key === 'Escape') { setSelected([]); setTool('select'); setMenu(null); return; }
      // A mind map from the keyboard: Tab hangs an idea from this one, Enter puts one beside it.
      if (one?.kind === 'mind' && editable && !t.closest('button, a')) {
        const parent = one.parent && shapes[one.parent]?.kind === 'mind' ? shapes[one.parent] : undefined;
        if (e.key === 'Tab' && !e.shiftKey) { e.preventDefault(); addIdea(one); return; }
        if (e.key === 'Enter' && parent) { e.preventDefault(); addIdea(parent, one.id); return; }
      }
      if ((e.key === 'Enter' || e.key === 'F2') && sel.length === 1) { e.preventDefault(); startEdit(shapes[sel[0]]); return; }
      if (e.key.startsWith('Arrow') && sel.length && editable && page) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        op(selShapes.filter((s) => !s.locked).map((s) => ({ op: 'patch' as const, page: page.id, id: s.id, patch: moved(s, dx, dy) })));
        return;
      }
      if ((e.key === ']' || e.key === '[') && editable && sel.length) { e.preventDefault(); reorder(e.key === ']'); return; }
      if (e.key === '?') { e.preventDefault(); setKeys(true); return; }
      if (e.shiftKey && e.code === 'Digit2' && sel.length) { letGo(); fitTo(selShapes); return; }
      if (e.shiftKey && e.key === '!') { fitTo(sorted); return; }
      const next = TOOL_BY_KEY[e.key.toLowerCase()];
      if (next && (editable || next === 'select' || next === 'hand' || (next === 'comment' && canTalk))) pickTool(next);
    };
    const onKeyUp = (e: KeyboardEvent) => { if (e.key === ' ') setSpaceDown(false); };
    window.addEventListener('keydown', onKey);
    // Released in another window: the key's release never arrives.
    const onBlur = () => setSpaceDown(false);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('keyup', onKeyUp); window.removeEventListener('blur', onBlur); };
  });

  // Copying keeps the shapes for Relay and their words for everything else; pasting takes whatever is there.
  useEffect(() => {
    const mine = (e: ClipboardEvent): boolean => {
      const t = e.target as HTMLElement | null;
      return show === null && !editing && !t?.closest?.('input, textarea, select, [contenteditable="true"], .wb-live, .wb-fly, .side-panel') && (!t || t === document.body || !!wrapRef.current?.contains(t));
    };
    const onCopy = (e: ClipboardEvent) => {
      if (!selShapes.length || !mine(e) || !e.clipboardData) return;
      clipboard.current = selShapes.map((s) => structuredClone(s));
      copied.current = selShapes.map((s) => s.text).filter(Boolean).join('\n');
      e.clipboardData.setData('text/plain', copied.current);
      e.clipboardData.setData(CLIP, JSON.stringify(clipboard.current));
      e.preventDefault();
      if (e.type === 'cut' && editable) remove();
    };
    const onPaste = (e: ClipboardEvent) => {
      if (!editable || !mine(e)) return;
      e.preventDefault();
      const files = [...(e.clipboardData?.files ?? [])];
      if (files.length) return addFiles(files);
      const raw = e.clipboardData?.getData(CLIP);
      if (raw) {
        try {
          const list = (JSON.parse(raw) as unknown[]).slice(0, 500).map(cleanShape).filter((s): s is Shape => !!s);
          // The same shapes again go a little further each time.
          return paste(clipboard.current.length && list[0]?.id === clipboard.current[0].id ? clipboard.current : list);
        } catch {
          // Not ours after all: its text is pasted below.
        }
      }
      const text = e.clipboardData?.getData('text/plain').trim() ?? '';
      if ((!text || text === copied.current) && clipboard.current.length) return paste(clipboard.current);
      const link = oneLink(text);
      if (link) return addLink(link);
      if (text) addAll([make('sticky', nid, { ...roomFor({ w: 200, h: 200 }), text: text.slice(0, 5000), h: Math.max(200, Math.min(900, Math.ceil(text.length / 18) * 24 + 32)), z: maxZ + 1 })]);
    };
    window.addEventListener('copy', onCopy);
    window.addEventListener('cut', onCopy);
    window.addEventListener('paste', onPaste);
    return () => { window.removeEventListener('copy', onCopy); window.removeEventListener('cut', onCopy); window.removeEventListener('paste', onPaste); };
  });
  const onDrop = (e: React.DragEvent) => {
    // What is dragged inside a live database is its own.
    if (!editable || (e.target as Element).closest('.wb-live')) return;
    const files = [...e.dataTransfer.files];
    const link = oneLink(e.dataTransfer.getData('text/uri-list').split('\n').find((l) => l && !l.startsWith('#')) ?? '');
    if (!files.length && !link) return;
    e.preventDefault();
    const at = toWorld(e.clientX, e.clientY);
    if (files.length) addFiles(files, at);
    else if (link) addLink(link, at);
  };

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
  if (!doc || !page) return <div className="wb-empty" aria-busy="true"><p className="muted">Opening the whiteboard…</p></div>;

  // The selection's box on the canvas and on screen, for its handles and the style bar.
  const selBox = selShapes.length ? (() => {
    const bs = selShapes.map((s) => bounds(s, shapes));
    const x = Math.min(...bs.map((q) => q.x));
    const y = Math.min(...bs.map((q) => q.y));
    return { x, y, w: Math.max(...bs.map((q) => q.x + q.w)) - x, h: Math.max(...bs.map((q) => q.y + q.h)) - y };
  })() : null;
  const z = cam.z;
  const others = Object.values(b.cursors).filter((c) => c.page === page.id && c.userId !== snap.me);
  const kinds = new Set(selShapes.map((s) => s.kind));
  const anyTexty = selShapes.some((s) => STYLED(s.kind));
  const allLocked = selShapes.length > 0 && selShapes.every((s) => s.locked);
  const first = selShapes[0];

  const renderText = (s: Shape) => {
    if (editing === s.id) return null;
    const pad = padOf(s.kind);
    const vertical = s.kind === 'sticky' || s.kind === 'text' ? 'flex-start' : 'center';
    if (s.kind === 'section') return <text x={s.x + 16} y={s.y + 34} className="wb-section-title">{s.text || 'Section'}</text>;
    if (s.kind === 'stamp') return <text x={s.x + s.w / 2} y={s.y + s.h / 2} className="wb-stamp-face" style={{ fontSize: s.h * 0.82 }}>{s.text}</text>;
    if (s.kind === 'arrow') {
      if (!s.text) return null;
      const m = routeMiddle(arrowRoute(s, shapes));
      return <foreignObject x={m.x - LABEL.w / 2} y={m.y - LABEL.h / 2} width={LABEL.w} height={LABEL.h} pointerEvents="none"><div className="wb-label"><span>{s.text}</span></div></foreignObject>;
    }
    if (CARD(s.kind)) return null;
    if (s.kind === 'frame') {
      return <text x={s.x + 2} y={s.y - 8} className="wb-frame-title" style={{ fontSize: 13 }}>{s.text || 'Frame'}</text>;
    }
    if (!s.text) return null;
    const area = wordBox(s);
    return (
      <foreignObject x={area.x} y={area.y} width={Math.max(1, area.w)} height={Math.max(1, area.h)} pointerEvents="none">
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
      case 'diamond':
      case 'triangle': body = <polygon points={corners(s)} strokeLinejoin="round" {...common} />; break;
      case 'mind': body = <rect x={s.x} y={s.y} width={s.w} height={s.h} rx={Math.min(24, s.h / 2)} {...common} />; break;
      case 'section': body = <rect x={s.x} y={s.y} width={s.w} height={s.h} rx={14} className="wb-area" style={{ fill: s.fill === 'none' ? 'transparent' : fill, stroke: LINE[s.stroke === 'none' ? s.fill : s.stroke], strokeDasharray: dash }} />; break;
      case 'stamp': body = <rect x={s.x} y={s.y} width={s.w} height={s.h} style={{ fill: 'transparent' }} />; break;
      case 'image':
      case 'file':
      case 'embed':
      case 'data': body = <foreignObject x={s.x} y={s.y} width={Math.max(1, s.w)} height={Math.max(1, s.h)}><BoardCard s={s} onOpen={onOpen} /></foreignObject>; break;
      case 'sticky': body = <rect x={s.x} y={s.y} width={s.w} height={s.h} rx={4} className="wb-sticky" style={{ fill }} />; break;
      case 'text': body = <rect x={s.x} y={s.y} width={s.w} height={s.h} style={{ fill: 'transparent' }} />; break;
      case 'frame': body = <rect x={s.x} y={s.y} width={s.w} height={s.h} rx={6} className="wb-frame" style={{ fill: s.fill === 'none' ? 'var(--wb-frame)' : fill, stroke: s.stroke === 'none' ? 'transparent' : LINE[s.stroke], strokeDasharray: dash }} />; break;
      case 'draw': body = (
        <g>
          <path d={smooth((s.points ?? []).map(([x, y]) => [x + s.x, y + s.y]))} className="wb-hit" />
          <path d={smooth((s.points ?? []).map(([x, y]) => [x + s.x, y + s.y]))} className={s.marker ? 'wb-marker' : undefined} style={{ fill: 'none', stroke: s.marker ? MARK[s.stroke] : stroke === 'transparent' ? LINE.black : stroke, strokeDasharray: dash }} strokeWidth={s.marker ? 20 : 3} strokeLinecap="round" strokeLinejoin="round" />
        </g>
      ); break;
      case 'arrow': {
        const path = arrowRoute(s, shapes).map(([x, y], i) => `${i ? 'L' : 'M'}${x} ${y}`).join(' ');
        const color = s.stroke === 'none' ? LINE.black : stroke;
        body = (
          <g style={{ color }}>
            <path d={path} className="wb-hit" />
            <path d={path} style={{ fill: 'none', stroke: 'currentColor', strokeDasharray: dash }} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" markerEnd={s.head ? 'url(#wb-head)' : undefined} />
          </g>
        );
        break;
      }
    }
    return (
      <g key={s.id} data-shape={s.id} className={`wb-shape wb-${s.kind}${isContainer(s.kind) && !sel.includes(s.id) ? ' roam' : ''}${s.locked ? ' locked' : ''}${erasing?.has(s.id) ? ' erasing' : ''}`}
        tabIndex={0} role="button" aria-pressed={sel.includes(s.id)} aria-label={`${KIND_LABEL[s.kind]}${s.text ? `: ${s.text.slice(0, 80)}` : ''}${s.locked ? ', locked' : ''}`}
        onFocus={(e) => { if (e.currentTarget.matches(':focus-visible')) setSelected([s.id]); }} onPointerEnter={() => setHover(s.id)} onPointerLeave={() => setHover((h) => (h === s.id ? null : h))}>
        {body}
        {renderText(s)}
        {s.link && s.kind !== 'arrow' && s.kind !== 'draw' && s.kind !== 'embed' && (
          <a href={s.link} target="_blank" rel="noopener noreferrer" aria-label={`Open ${s.link}`} onPointerDown={(e) => e.stopPropagation()}>
            <circle cx={s.x + s.w - 4} cy={s.y + 4} r={11 / z} className="wb-linkdot" />
            <path d={`M${s.x + s.w - 4 - 4 / z} ${s.y + 4 + 4 / z} L${s.x + s.w - 4 + 4 / z} ${s.y + 4 - 4 / z}`} className="wb-linkmark" strokeWidth={2 / z} />
          </a>
        )}
      </g>
    );
  };

  // Dots on the sides of a box: drag one to draw an arrow that stays joined, press it for the next step.
  const dotsFor = (s: Shape) => {
    if (!editable || s.locked || s.kind === 'arrow' || s.kind === 'draw' || s.kind === 'stamp' || isContainer(s.kind)) return null;
    const r = 5 / z;
    // A selected box has its resize handles at the edge, so its dots stand further out.
    const gap = (one?.id === s.id ? 24 : 14) / z;
    const pts: [Side, number, number][] = [['top', s.x + s.w / 2, s.y - gap], ['right', s.x + s.w + gap, s.y + s.h / 2], ['bottom', s.x + s.w / 2, s.y + s.h + gap], ['left', s.x - gap, s.y + s.h / 2]];
    return pts.filter(([side]) => s.kind !== 'mind' || side === 'left' || side === 'right').map(([side, x, y]) => (
      <circle key={side} data-dot={s.id} data-side={side} cx={x} cy={y} r={r} className="wb-dot" strokeWidth={10 / z}><title>{s.kind === 'mind' ? 'Press for a new idea' : 'Press for the next step, or drag to connect'}</title></circle>
    ));
  };

  // The style bar sits above the selection, or below it when the title row is in the way, and never leaves the
  // canvas. (On a phone the stylesheet docks it over the tools instead.)
  const stylePlace = (box: Box) => {
    const W = svgRef.current?.clientWidth ?? 800;
    const H = svgRef.current?.clientHeight ?? 600;
    const half = Math.min(styleW, W - 16) / 2 + 8;
    // Clear of the bar down the left side.
    const least = Math.min(half + (W > 640 ? 56 : 0), W / 2);
    const above = box.y * z + cam.y - 38;
    const below = (box.y + box.h) * z + cam.y + 38 + 48;
    return { left: Math.max(least, Math.min(W - half, (box.x + box.w / 2) * z + cam.x)), top: above >= 112 ? Math.min(above, H - 76) : below <= H - 76 ? Math.max(112, below) : 112 };
  };

  const editingShape = editing ? shapes[editing] : undefined;
  const ghostShape = ghost?.box && drag.current?.kind === 'create' ? (drag.current as { tool: Tool }).tool : null;

  return (
    <div className={`wb${spaceDown || tool === 'hand' ? ' panning' : ''}${show !== null ? ' presenting' : ''}${b.leader ? ' following' : ''}`} ref={wrapRef} tabIndex={-1}>
      <div className="wb-stage" onDragOver={(e) => { if (editable && [...e.dataTransfer.types].some((t) => t === 'Files' || t === 'text/uri-list') && !(e.target as Element).closest('.wb-live')) e.preventDefault(); }} onDrop={onDrop}>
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
                {doc.pages.map((p) => (
                  <button key={p.id} type="button" role="menuitemradio" aria-checked={p.id === page.id} className={p.id === page.id ? 'on' : ''} onClick={() => { letGo(); setPageKey(p.id); setSelected([]); setMenu(null); }}>{p.name}</button>
                ))}
                {editable && <hr />}
                {editable && <button type="button" role="menuitem" onClick={addPage}>Add a page</button>}
                {editable && <button type="button" role="menuitem" onClick={() => void renamePage()}>Rename this page</button>}
                {editable && doc.pages.length > 1 && <button type="button" role="menuitem" className="danger" onClick={() => void removePage()}>Delete this page</button>}
              </div>
            )}
          </div>
          {!editable && !seen && <span className="wb-readonly">{b.meta?.locked ? 'Locked' : canTalk ? 'You can comment' : 'View only'}</span>}
        </div>
        <div className="wb-top-right">
          <div className="wb-viewers" role="group" aria-label="Also here">
            {b.others.slice(0, 6).map((o) => (
              <button key={o.id} type="button" className={b.leader === o.id ? 'on' : ''} aria-pressed={b.leader === o.id} title={b.leader === o.id ? `Stop following ${o.name}` : `Follow ${o.name}`} aria-label={b.leader === o.id ? `Stop following ${o.name}` : `Follow ${o.name}`} onClick={() => b.follow(b.leader === o.id ? null : o.id)}>
                <Avatar user={snap.users[o.id]} size={26} />
              </button>
            ))}
            {b.others.length > 6 && <span className="wb-num">+{b.others.length - 6}</span>}
          </div>
          <button type="button" className="wb-share" title={sel.length ? 'Save the selection as a picture' : 'Save this page as a picture'} aria-label={sel.length ? 'Save the selection as a picture' : 'Save this page as a picture'} onClick={() => void savePicture(sel.length ? selShapes : sorted)}><Svg n="download" size={16} /></button>
          <button type="button" className="wb-share" onClick={share.toggle}><Svg n="share" size={16} /> <span>Share</span></button>
        </div>
      </header>

      <svg ref={svgRef} className={`wb-canvas tool-${tool}`} role="application" aria-label={`Whiteboard canvas, ${page.name}. Tab goes from shape to shape.`}
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onDoubleClick={onDouble} onContextMenu={openContext}>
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
          {mindLines(shapes).map((l) => <path key={l.id} d={l.d} className="wb-branch" style={{ stroke: LINE[l.color === 'none' || l.color === 'white' ? 'gray' : l.color] }} />)}
          {sorted.map(renderShape)}
          {Object.values(uploads).map((u) => <foreignObject key={u.id} x={u.x} y={u.y} width={u.w} height={u.h}><div className="wb-card wb-uploading" role="status">Uploading {u.text}…</div></foreignObject>)}
          {slide && <path className="wb-curtain" fillRule="evenodd" d={`M${slide.x - 1e5} ${slide.y - 1e5}h2e5v2e5h-2e5z M${slide.x} ${slide.y}v${slide.h}h${slide.w}v${-slide.h}z`} />}
          <BoardBadges page={page.id} shapes={shapes} z={z} session={seen ? { reactions: {} } : b.session} comments={seen ? [] : b.comments} canTalk={canTalk} quiet={show !== null} act={b.act} onThread={(id) => { setAbout(null); setThread(id); setPanel('comments'); }} onOpen={onOpen} />
          {guides.map((g) => <line key={`${g.x1},${g.y1},${g.x2},${g.y2}`} {...g} className="wb-guide" strokeWidth={1.25 / z} />)}
          {ghost?.points && <path d={smooth(ghost.points)} className={ghost.marker ? 'wb-marker' : undefined} style={{ fill: 'none', stroke: ghost.marker ? MARK[ink.marker] : LINE[ink.draw] }} strokeWidth={ghost.marker ? 20 : 3} strokeLinecap="round" strokeLinejoin="round" />}
          {ghost?.line && <line x1={ghost.line.a.x} y1={ghost.line.a.y} x2={ghost.line.b.x} y2={ghost.line.b.y} className="wb-ghost-line" strokeWidth={3 / z} markerEnd="url(#wb-head)" style={{ color: 'var(--wb-accent)' }} />}
          {ghost?.box && (ghostShape === 'ellipse'
            ? <ellipse cx={ghost.box.x + ghost.box.w / 2} cy={ghost.box.y + ghost.box.h / 2} rx={ghost.box.w / 2} ry={ghost.box.h / 2} className="wb-ghost" strokeWidth={1.5 / z} />
            : ghostShape === 'triangle' || ghostShape === 'diamond'
            ? <polygon points={corners({ ...ghost.box, kind: ghostShape } as Shape)} className="wb-ghost" strokeWidth={1.5 / z} />
            : <rect x={ghost.box.x} y={ghost.box.y} width={ghost.box.w} height={ghost.box.h} className={ghostShape ? 'wb-ghost' : 'wb-marquee'} strokeWidth={1.5 / z} />)}
          {selBox && !editing && (
            <g className="wb-selection" pointerEvents="none">
              <rect x={selBox.x - 4 / z} y={selBox.y - 4 / z} width={selBox.w + 8 / z} height={selBox.h + 8 / z} strokeWidth={1.5 / z} />
            </g>
          )}
          {/* Pull a side to change only the width or the height. Pictures and stamps keep their proportions, so they have corners only. */}
          {one && one.kind !== 'arrow' && one.kind !== 'draw' && !FIXED(one.kind) && !one.locked && editable && !editing && (['n', 'e', 's', 'w'] as Handle[]).map((h) => {
            const flat = h === 'n' || h === 's';
            const cx = h === 'w' ? one.x - 4 / z : h === 'e' ? one.x + one.w + 4 / z : one.x + one.w / 2;
            const cy = h === 'n' ? one.y - 4 / z : h === 's' ? one.y + one.h + 4 / z : one.y + one.h / 2;
            const long = flat ? one.w : one.h;
            const bar = 22 / z;
            return (
              <g key={h} data-handle={h} className={`wb-side ${flat ? 'flat' : ''}`}>
                <rect className="wb-side-hit" x={cx - (flat ? long / 2 : 5 / z)} y={cy - (flat ? 5 / z : long / 2)} width={flat ? long : 10 / z} height={flat ? 10 / z : long} />
                {long * z >= 56 && <rect className="wb-side-bar" x={cx - (flat ? bar / 2 : 3 / z)} y={cy - (flat ? 3 / z : bar / 2)} width={flat ? bar : 6 / z} height={flat ? 6 / z : bar} rx={3 / z} strokeWidth={1.5 / z} />}
              </g>
            );
          })}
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
              : editingShape.kind === 'section' ? { x: editingShape.x + 8, y: editingShape.y + 8, width: Math.max(120, editingShape.w - 16), height: 34 }
              : editingShape.kind === 'arrow' ? (() => { const m = routeMiddle(arrowRoute(editingShape, shapes)); return { x: m.x - LABEL.w / 2, y: m.y - LABEL.h / 2, width: LABEL.w, height: LABEL.h }; })()
              : (() => { const area = wordBox(editingShape); return { x: area.x, y: area.y, width: Math.max(40, area.w), height: Math.max(30, area.h) }; })())}>
              {isContainer(editingShape.kind) || editingShape.kind === 'arrow' ? (
                <input className={`wb-frame-edit is-${editingShape.kind}`} autoFocus aria-label={editingShape.kind === 'arrow' ? 'Label' : `${KIND_LABEL[editingShape.kind]} title`} value={draft} onFocus={(e) => e.target.select()} onChange={(e) => setDraft(e.target.value)}
                  onPointerDown={(e) => e.stopPropagation()} onBlur={commitEdit}
                  onKeyDown={(e) => { if (e.key === 'Escape' || e.key === 'Enter') { e.preventDefault(); commitEdit(); wrapRef.current?.focus(); } }} />
              ) : <div className={`wb-edit${editingShape.kind === 'sticky' || editingShape.kind === 'text' ? '' : ' mid'}`}><textarea className="wb-editor" autoFocus aria-label="Shape text" value={draft} rows={1}
                style={{ padding: padOf(editingShape.kind), textAlign: editingShape.align, color: textColor(editingShape), fontFamily: FONT_FAMILY[editingShape.font],
                  fontSize: FONT_SIZE[editingShape.size] * (editingShape.font === 'heading' ? 1.25 : 1), fontWeight: editingShape.bold || editingShape.font === 'heading' ? 700 : 400, fontStyle: editingShape.italic ? 'italic' : 'normal' }}
                onChange={(e) => {
                  setDraft(e.target.value);
                  // Text boxes follow what is typed; notes and rectangles grow when it no longer fits.
                  if ((editingShape.kind === 'text' || editingShape.kind === 'sticky' || editingShape.kind === 'rect' || editingShape.kind === 'mind') && page) {
                    const h = Math.max(editingShape.kind === 'text' ? 40 : editingShape.h, e.target.scrollHeight);
                    if (Math.abs(h - editingShape.h) > 2) b.preview([{ op: 'patch', page: page.id, id: editingShape.id, patch: { h } }]);
                  }
                }}
                onPointerDown={(e) => e.stopPropagation()}
                onBlur={commitEdit}
                onKeyDown={(e) => {
                  // Ideas are one thought each: Enter is done with it (once more makes one beside it), Tab goes on to
                  // one that hangs from it. An idea left empty goes away, so nothing can hang from that.
                  if (e.key === 'Tab' && !e.shiftKey && editingShape.kind === 'mind' && draft.trim() && !e.nativeEvent.isComposing) { e.preventDefault(); commitEdit(); addIdea(editingShape); return; }
                  const idea = editingShape.kind === 'mind' && !e.shiftKey && !e.nativeEvent.isComposing && (e.key === 'Enter' || e.key === 'Tab');
                  if (e.key === 'Escape' || idea || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) { e.preventDefault(); commitEdit(); wrapRef.current?.focus(); }
                }} /></div>}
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

      {/* Out of the way once a tool is picked: a press then draws. */}
      {sorted.length === 0 && !ghost && show === null && (tool === 'select' || tool === 'hand') && !Object.keys(uploads).length && (editable ? (
        <section className="wb-start" aria-label="Start this page">
          <h2>Add the first thing</h2>
          <div className="wb-start-row">
            {STARTERS.map((s) => <button key={s.kind} type="button" onClick={() => createHere(s.kind)}><Svg n={s.kind} size={22} />{s.label}<kbd>{s.key}</kbd></button>)}
          </div>
          <h2>{templates.fits ? `For “${b.meta?.title}”` : 'Or start from a template'}</h2>
          <div className="wb-start-row three"><TemplateList bare templates={{ list: templates.list.slice(0, 3), fits: 0 }} onPick={applyTemplate} /></div>
          <p>Double-click anywhere to write.</p>
          <p>Drag from the dots around a shape to connect it to another, or press one for the next step.</p>
          <p className="wb-fine">Drag an empty spot or scroll to move around, hold {MOD.trim()} and scroll to zoom.</p>
          <p className="wb-coarse">Move and zoom with two fingers.</p>
        </section>
      ) : <p className="wb-hint">Nothing on this page yet.</p>)}

      {selBox && (editable || canTalk) && !editing && !drag.current && show === null && (
        <div className="wb-style" role="toolbar" aria-label="Style" ref={styleRef} style={stylePlace(selBox)}>
          {canTalk && (
            <>
              <div className="wb-pop">
                <Btn label="React" icon="stamp" menu on={menu === 'react'} onClick={() => setMenu(menu === 'react' ? null : 'react')} />
                {menu === 'react' && <div className="wb-menu row emojis" role="menu" aria-label="React">{REACTIONS.map((e) => <button key={e} type="button" role="menuitem" aria-label={e} onClick={() => { for (const id of sel) b.act({ op: 'react', shape: id, emoji: e }); setMenu(null); }}>{e}</button>)}</div>}
              </div>
              {one && <Btn label="Comment" icon="comment" onClick={() => commentOn(one.id)} />}
              {editable && <span className="wb-sep" />}
            </>
          )}
          {!editable ? null : allLocked ? (
            <Btn label="Unlock" icon="unlock" onClick={() => patch(sel, { locked: false })} />
          ) : (
            <>
              {selShapes.length > 1 && (
                <div className="wb-pop">
                  <Btn label="Arrange" icon="tidy" menu on={menu === 'arrange'} onClick={() => setMenu(menu === 'arrange' ? null : 'arrange')} />
                  {menu === 'arrange' && (
                    <div className="wb-menu" role="menu" aria-label="Arrange">
                      <div className="wb-arrange">
                        {([['left', 'objLeft', 'Line up left sides'], ['center', 'objCenter', 'Line up centres'], ['right', 'objRight', 'Line up right sides'], ['top', 'objTop', 'Line up tops'], ['middle', 'objMiddle', 'Line up middles'], ['bottom', 'objBottom', 'Line up bottoms']] as [Arrange, string, string][]).map(([how, icon, label]) => <Btn key={how} label={label} icon={icon} onClick={() => lineUp(how)} />)}
                      </div>
                      <hr />
                      <button type="button" role="menuitem" onClick={() => { lineUp('tidy'); setMenu(null); }}>Tidy into a grid <Svg n="tidy" size={16} /></button>
                      <button type="button" role="menuitem" onClick={() => { lineUp('spreadH'); setMenu(null); }}>Even gaps across <Svg n="spreadH" size={16} /></button>
                      <button type="button" role="menuitem" onClick={() => { lineUp('spreadV'); setMenu(null); }}>Even gaps down <Svg n="spreadV" size={16} /></button>
                      <hr />
                      <button type="button" role="menuitem" onClick={() => { group(); setMenu(null); }}>Group <kbd>{MOD}G</kbd></button>
                      {selShapes.some((s) => s.group) && <button type="button" role="menuitem" onClick={() => { ungroup(); setMenu(null); }}>Ungroup <kbd>{MOD}Shift G</kbd></button>}
                    </div>
                  )}
                </div>
              )}
              {one && BOXY(one.kind) && (
                <div className="wb-pop">
                  <Btn label="Shape" icon={one.kind} menu on={menu === 'shapes'} onClick={() => setMenu(menu === 'shapes' ? null : 'shapes')} />
                  {menu === 'shapes' && (
                    <div className="wb-menu row" role="menu" aria-label="Change shape">
                      {(['rect', 'ellipse', 'diamond', 'triangle', 'sticky'] as ShapeKind[]).map((k) => (
                        <Btn key={k} label={KIND_LABEL[k]} icon={k} on={one.kind === k}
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
              {one && TEXTY(one.kind) && one.kind !== 'arrow' && <Btn label={one.link ? `Link: ${one.link}` : 'Add a link'} icon="link" on={!!one.link} onClick={() => void editLink(one)} />}
              {anyTexty && <Btn label={`Align ${first.align}`} icon={first.align === 'left' ? 'alignLeft' : first.align === 'right' ? 'alignRight' : 'alignCenter'}
                onClick={() => patch(sel, { align: first.align === 'left' ? 'center' : first.align === 'center' ? 'right' : 'left' })} />}
              <span className="wb-sep" />
              {selShapes.some((s) => s.kind !== 'arrow' && s.kind !== 'draw' && s.kind !== 'text' && s.kind !== 'stamp' && !CARD(s.kind)) && (
                <div className="wb-pop">
                  <button type="button" className="wb-btn" aria-label="Fill colour" title="Fill colour" onClick={() => setMenu(menu === 'fill' ? null : 'fill')}>
                    <span className={`wb-swatch${first.fill === 'none' ? ' none' : ''}`} style={{ background: FILL[first.fill] }} />
                  </button>
                  {menu === 'fill' && <Swatches label="Fill colour" colors={PALETTE} fill current={first.fill} onPick={(c) => patch(sel, { fill: c })} />}
                </div>
              )}
              {selShapes.some((s) => s.kind !== 'stamp' && !CARD(s.kind)) && <div className="wb-pop">
                <button type="button" className="wb-btn" aria-label={kinds.has('text') && kinds.size === 1 ? 'Text colour' : 'Line colour'} title={kinds.has('text') && kinds.size === 1 ? 'Text colour' : 'Line colour'} onClick={() => setMenu(menu === 'line' ? null : 'line')}>
                  <span className={`wb-swatch ring${first.stroke === 'none' ? ' none' : ''}`} style={{ borderColor: LINE[first.stroke] }} />
                </button>
                {menu === 'line' && <Swatches label="Line colour" colors={PALETTE} current={first.stroke} onPick={(c) => patch(sel, { stroke: c })} />}
              </div>}
              {selShapes.some((s) => s.kind !== 'text' && s.kind !== 'sticky' && s.kind !== 'stamp' && !CARD(s.kind)) && <Btn label="Dashed line" icon="dashed" on={first.dashed} onClick={() => patch(sel, { dashed: !first.dashed })} />}
              {one?.kind === 'arrow' && <Btn label={one.head ? 'Remove arrowhead' : 'Add arrowhead'} icon="arrow" on={one.head} onClick={() => patch([one.id], { head: !one.head })} />}
              {one?.kind === 'arrow' && <Btn label={one.elbow ? 'Make it straight' : 'Turn corners'} icon="elbow" on={!!one.elbow} onClick={() => patch([one.id], { elbow: !one.elbow })} />}
              {one?.kind === 'arrow' && <Btn label={one.text ? 'Change the label' : 'Add a label'} icon="text" onClick={() => startEdit(one)} />}
              {worded.length > 0 && (
                <div className="wb-pop">
                  <Btn label={worded.length === 1 ? 'Make this a task' : `Make ${worded.length} tasks`} icon="task" menu on={menu === 'tasks'} onClick={() => setMenu(menu === 'tasks' ? null : 'tasks')} />
                  {menu === 'tasks' && (
                    <div className="wb-menu wb-lists" role="menu" aria-label="Where the tasks go">
                      <button type="button" role="menuitem" onClick={() => makeTasks(null)}><b>A new task list</b></button>
                      {databases.length > 0 && <hr />}
                      {databases.map((d) => <button key={d.id} type="button" role="menuitem" onClick={() => makeTasks(d.id)}>{d.title || 'Untitled'}</button>)}
                    </div>
                  )}
                </div>
              )}
              <span className="wb-sep" />
              <Btn label="Lock" icon="lock" onClick={() => patch(sel, { locked: true })} />
              <div className="wb-pop">
                <Btn label="More" icon="more" onClick={() => setMenu(menu === 'more' ? null : 'more')} />
                {menu === 'more' && (
                  <div className="wb-menu" role="menu" aria-label="More">
                    <button type="button" role="menuitem" onClick={() => { paste(selShapes); setMenu(null); }}>Duplicate <kbd>{MOD}D</kbd></button>
                    <button type="button" role="menuitem" onClick={() => { reorder(true); setMenu(null); }}>Bring to front <kbd>]</kbd></button>
                    <button type="button" role="menuitem" onClick={() => { reorder(false); setMenu(null); }}>Send to back <kbd>[</kbd></button>
                    <hr />
                    <button type="button" role="menuitem" className="danger" onClick={() => { remove(); setMenu(null); }}>Delete <kbd>Del</kbd></button>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {show === null && !seen && (
        <>
          <MainBar tool={tool} onTool={pickTool} canEdit={editable} canTalk={canTalk} open={open} setOpen={showOpen} shapeTool={shapeTool} ink={ink} setInk={(t, c) => setInk((k) => ({ ...k, [t]: c }))}
            stamp={stamp} setStamp={setStamp} onFiles={(f) => addFiles(f)} onLink={() => void askLink()} onNewData={newData} onData={(d) => addData(d)} databases={databases} />
          <SecondBar canEdit={editable} canTalk={canTalk} open={open} setOpen={showOpen} undo={{ can: b.canUndo, go: b.undo }} redo={{ can: b.canRedo, go: b.redo }} templates={templates} onTemplate={applyTemplate}
            ai={b.ai} panel={panel} setPanel={(p) => { setAbout(null); setThread(null); setPanel(p); }} openComments={b.comments.filter((c) => !c.parent && !c.resolved).length}
            session={b.session} skew={b.skew} act={b.act} page={page.id} others={b.others.length} onSummon={() => { b.summon(); toast('Everyone here was asked to follow you.'); }} onFind={() => setFinding(true)} onPresent={present} />
        </>
      )}
      <div className="wb-notices">
        <TimeUp session={b.session} skew={b.skew} shown={show !== null} />
        {b.leader && <p className="wb-notice" role="status">Following {b.others.find((o) => o.id === b.leader)?.name ?? 'someone'}<button type="button" onClick={() => b.follow(null)}>Stop</button></p>}
        {!b.leader && b.followers.length > 0 && show === null && <p className="wb-notice quiet" role="status">{b.followers.length === 1 ? `${snap.users[b.followers[0]]?.name ?? 'Someone'} follows you` : `${b.followers.length} people follow you`}</p>}
        {seen && <p className="wb-notice" role="status">An earlier version. Nothing here changes until you restore it.</p>}
        {!seen && <VoteBanner session={b.session} canEdit={canEdit && show === null} act={b.act} onGo={goTo} nameOf={(id) => { const s = doc.pages.find((p) => p.id === b.session.vote?.page)?.shapes[id]; return s ? { label: s.text.slice(0, 80), kind: s.kind } : null; }} />}
      </div>
      {slide && (
        <nav className="wb-show" aria-label="Presentation">
          <Btn label="Previous slide" icon="prev" disabled={show === 0} onClick={() => step(-1)} />
          <span aria-live="polite">{Math.min(show ?? 0, deck.length - 1) + 1} of {deck.length}<b>{slide.text}</b></span>
          <Btn label="Next slide" icon="next" disabled={(show ?? 0) >= deck.length - 1} onClick={() => step(1)} />
          <Btn label="Stop presenting (Esc)" icon="close" onClick={stopShow} />
        </nav>
      )}

      <div className="wb-zoom" role="group" aria-label="Zoom">
        <Btn label="Zoom out" icon="minus" onClick={() => zoomAt(1 / 1.2)} />
        <div className="wb-pop up">
          <button type="button" className="wb-btn wide" aria-label="Zoom options" onClick={() => setMenu(menu === 'zoom' ? null : 'zoom')}>{Math.round(z * 100)}%</button>
          {menu === 'zoom' && (
            <div className="wb-menu up right" role="menu" aria-label="Zoom options">
              <button type="button" role="menuitem" onClick={() => { fitTo(sorted); setMenu(null); }}>Zoom to fit <kbd>Shift 1</kbd></button>
              {sel.length > 0 && <button type="button" role="menuitem" onClick={() => { letGo(); fitTo(selShapes); setMenu(null); }}>Zoom to selection <kbd>Shift 2</kbd></button>}
              {[0.5, 1, 2].map((v) => <button key={v} type="button" role="menuitem" onClick={() => { zoomAt(v / z); setMenu(null); }}>{v * 100}%</button>)}
            </div>
          )}
        </div>
        <Btn label="Zoom in" icon="plus" onClick={() => zoomAt(1.2)} />
        <Btn label="Shortcuts (?)" icon="keys" onClick={() => { setMenu(null); setKeys(true); }} />
      </div>
      {finding && show === null && <BoardFind doc={doc} here={page.id} onGo={goTo} onClose={() => { setFinding(false); wrapRef.current?.focus(); }} />}
      {context && (() => {
        const close = () => { setContext(null); wrapRef.current?.focus({ preventScroll: true }); };
        const item = (label: string, run: () => void, key?: string, danger = false) => <button key={label} type="button" role="menuitem" className={danger ? 'danger' : undefined} onClick={() => { close(); run(); }}>{label}{key && <kbd>{key}</kbd>}</button>;
        const at = toWorld(context.x, context.y);
        const paste1 = editable && clipboard.current.length > 0 && item('Paste here', () => paste(clipboard.current, at));
        return (
          <BoardContext at={context} onClose={close}>
            {sel.length > 0 ? (
              <>
                {item('Copy', () => { document.execCommand('copy'); }, `${MOD}C`)}
                {paste1}
                {editable && item('Duplicate', () => paste(selShapes), `${MOD}D`)}
                {editable && !allLocked && <hr />}
                {editable && !allLocked && item('Copy style', copyStyle)}
                {editable && !allLocked && style.current && item('Paste style', pasteStyle)}
                {editable && loose.length > 1 && item('Group', group, `${MOD}G`)}
                {editable && loose.some((s) => s.group) && item('Ungroup', ungroup, `${MOD}Shift G`)}
                {editable && !allLocked && item('Bring to front', () => reorder(true), ']')}
                {editable && !allLocked && item('Send to back', () => reorder(false), '[')}
                {editable && item(allLocked ? 'Unlock' : 'Lock', () => patch(sel, { locked: !allLocked }))}
                <hr />
                {item('Zoom to selection', () => { letGo(); fitTo(selShapes); }, 'Shift 2')}
                {item('Save as a picture', () => void savePicture(selShapes))}
                {editable && !allLocked && <hr />}
                {editable && !allLocked && item('Delete', remove, 'Del', true)}
              </>
            ) : (
              <>
                {paste1}
                {item('Select all', () => setSelected(sorted.map((s) => s.id)), `${MOD}A`)}
                {item('Find on this board', () => setFinding(true), `${MOD}F`)}
                {item('Zoom to fit', () => { letGo(); fitTo(sorted); }, 'Shift 1')}
                {item('Save as a picture', () => void savePicture(sorted))}
              </>
            )}
          </BoardContext>
        );
      })()}

      </div>
      {keys && <BoardKeys onClose={() => { setKeys(false); wrapRef.current?.focus(); }} />}
      {panel === 'comments' && show === null && (
        <CommentsPanel pageId={pageId} comments={b.comments} suggestions={[]} blocks={[]} level={b.level} aboutBlock={about} onClearBlock={() => setAbout(null)} onGoTo={goTo} onClose={() => setPanel(null)} describe={anchorWords} shown={thread} />
      )}
      {panel === 'ai' && b.ai && canTalk && show === null && (
        <BoardAiPanel boardId={pageId} page={page.id} canEdit={editable} selected={selShapes.filter((s) => STYLED(s.kind) && s.text.trim()).map((s) => s.id)} textOf={(id) => shapes[id]?.text ?? ''} onIdeas={addIdeas} onSummary={addSummary} onGroups={addGroups} onPlan={addPlan} onClose={() => setPanel(null)} />
      )}
      {panel === 'history' && canEdit && show === null && <BoardHistoryPanel boardId={pageId} locked={!!b.meta?.locked} onPreview={setSeen} onClose={() => setPanel(null)} />}
      {share.isOpen && b.meta && <ShareMenu pageId={pageId} meta={b.meta} level={b.level} anchor={share.anchor} onClose={share.close} />}
    </div>
  );
}
