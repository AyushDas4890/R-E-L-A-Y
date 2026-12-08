// The browser's copy of one open whiteboard. Changes are applied here at once and sent as ops; other people's ops
// arrive as deltas and are applied the same way (src/whiteboard.ts). Undo and redo keep the inverse of each change.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useRelayCtx } from './ctx.ts';
import type { PageLevel, PageMeta } from './types.ts';
import { applyOps, inverseOps, type BoardDoc, type BoardOp } from './whiteboard.ts';

export interface Cursor { userId: string; name: string; page: string; x: number; y: number; at: number }
interface Step { redo: BoardOp[]; undo: BoardOp[] }
const MAX_STEPS = 100;
// Live changes during a drag go out at most this often; the last one always goes out when the drag ends.
const LIVE_MS = 60;

export function useBoard(id: string) {
  const { send, listen, epoch } = useRelayCtx();
  const [doc, setDoc] = useState<BoardDoc | null>(null);
  const [meta, setMeta] = useState<PageMeta | null>(null);
  const [level, setLevel] = useState<PageLevel>('none');
  const [gone, setGone] = useState(false);
  const [cursors, setCursors] = useState<Record<string, Cursor>>({});
  const docRef = useRef<BoardDoc | null>(null);
  const undo = useRef<Step[]>([]);
  const redo = useRef<Step[]>([]);
  const [, setSteps] = useState(0);
  const pending = useRef<BoardOp[]>([]);
  const timer = useRef<number | null>(null);

  const put = (next: BoardDoc) => {
    docRef.current = next;
    setDoc(next);
  };

  useEffect(() => {
    setDoc(null);
    docRef.current = null;
    undo.current = [];
    redo.current = [];
    send({ t: 'boardGet', id });
    const off = listen((ev) => {
      if (ev.t === 'boardData' && ev.id === id) {
        put(ev.board);
        setMeta(ev.page);
        setLevel(ev.level);
      } else if (ev.t === 'boardDelta' && ev.id === id && docRef.current) {
        const next = structuredClone(docRef.current);
        applyOps(next, ev.ops);
        put(next);
      } else if (ev.t === 'boardCursor' && ev.id === id) {
        setCursors((c) => ({ ...c, [ev.userId]: { userId: ev.userId, name: ev.name, page: ev.page, x: ev.x, y: ev.y, at: Date.now() } }));
      } else if (ev.t === 'pageMeta' && ev.page.id === id) {
        setMeta(ev.page);
      } else if (ev.t === 'pageRevoked' && ev.id === id) {
        setGone(true);
      }
    });
    return () => {
      off();
      send({ t: 'boardClose', id });
    };
  }, [id, send, listen]);

  // The server forgot this tab when the connection dropped: open the board again (and get the latest copy).
  const loaded = useRef(epoch);
  useEffect(() => {
    if (loaded.current === epoch) return;
    loaded.current = epoch;
    send({ t: 'boardGet', id });
  }, [epoch, id, send]);

  // Cursors that haven't moved for a while are dropped.
  useEffect(() => {
    const t = window.setInterval(() => setCursors((c) => {
      const keep = Object.values(c).filter((x) => Date.now() - x.at < 8000);
      return keep.length === Object.keys(c).length ? c : Object.fromEntries(keep.map((x) => [x.userId, x]));
    }), 2000);
    return () => window.clearInterval(t);
  }, []);

  const flush = useCallback(() => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    if (!pending.current.length) return;
    send({ t: 'boardOps', id, ops: pending.current });
    pending.current = [];
  }, [id, send]);

  const ship = useCallback((ops: BoardOp[], now: boolean) => {
    pending.current.push(...ops);
    if (now) flush();
    else if (timer.current === null) timer.current = window.setTimeout(flush, LIVE_MS);
  }, [flush]);

  // A change that stays: applied, sent, and undoable. `before` is the board before the change began (a drag passes
  // the board from when it started, so one undo takes back the whole drag).
  const change = useCallback((ops: BoardOp[], before?: BoardDoc) => {
    const cur = docRef.current;
    if (!cur || !ops.length) return;
    const start = before ?? cur;
    const next = structuredClone(cur);
    const done = applyOps(next, ops);
    if (!done.length) return;
    put(next);
    ship(done, true);
    const back = inverseOps(start, done);
    if (back.length) {
      undo.current = [...undo.current, { redo: done, undo: back }].slice(-MAX_STEPS);
      redo.current = [];
      setSteps((n) => n + 1);
    }
  }, [ship]);

  // A change in progress (a drag): shown and sent, but not an undo step of its own.
  const preview = useCallback((ops: BoardOp[]) => {
    const cur = docRef.current;
    if (!cur || !ops.length) return;
    const next = structuredClone(cur);
    const done = applyOps(next, ops);
    if (!done.length) return;
    put(next);
    ship(done, false);
  }, [ship]);

  const step = useCallback((from: React.MutableRefObject<Step[]>, to: React.MutableRefObject<Step[]>, which: 'undo' | 'redo') => {
    const s = from.current.at(-1);
    const cur = docRef.current;
    if (!s || !cur) return;
    from.current = from.current.slice(0, -1);
    const next = structuredClone(cur);
    const done = applyOps(next, s[which]);
    put(next);
    if (done.length) ship(done, true);
    to.current = [...to.current, s];
    setSteps((n) => n + 1);
  }, [ship]);

  return {
    doc, meta, level, gone, cursors, docRef,
    change, preview, flush,
    undo: () => step(undo, redo, 'undo'),
    redo: () => step(redo, undo, 'redo'),
    canUndo: undo.current.length > 0,
    canRedo: redo.current.length > 0,
    cursor: (page: string, x: number, y: number) => send({ t: 'boardCursor', id, page, x, y }),
  };
}
