// The browser's copy of one open whiteboard. Changes are applied here at once and sent as ops; other people's ops
// arrive as deltas and are applied the same way (src/whiteboard.ts). Undo and redo keep the inverse of each change.
// Around the shapes: comments, the session (reactions, votes, timer), who is here, and following someone's view.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useRelayCtx } from './ctx.ts';
import { toast } from './dialogs.ts';
import type { SessionOp, SessionView } from './boardSession.ts';
import type { PageComment, PageLevel, PageMeta } from './types.ts';
import { applyOps, BOARD_LIMITS, inverseOps, type BoardDoc, type BoardOp } from './whiteboard.ts';

export interface Cursor { userId: string; name: string; page: string; x: number; y: number; at: number }
// What someone is looking at: a box on a canvas page.
export interface BoardLook { page: string; x: number; y: number; w: number; h: number }
interface Step { redo: BoardOp[]; undo: BoardOp[] }
const MAX_STEPS = 100;
// Live changes during a drag go out at most this often; the last one always goes out when the drag ends.
const LIVE_MS = 60;
// How long someone who is followed may be gone before following ends.
const BACK_MS = 15_000;

// One batch takes so many ops; a large mind map or selection needs more.
const inBatches = (ops: BoardOp[]): BoardOp[][] => Array.from({ length: Math.ceil(ops.length / BOARD_LIMITS.opsPerBatch) }, (_, i) => ops.slice(i * BOARD_LIMITS.opsPerBatch, (i + 1) * BOARD_LIMITS.opsPerBatch));
const applyAll = (doc: BoardDoc, ops: BoardOp[]): BoardOp[] => inBatches(ops).flatMap((part) => applyOps(doc, part));

export function useBoard(id: string) {
  const { send, listen, epoch, snap } = useRelayCtx();
  const [doc, setDoc] = useState<BoardDoc | null>(null);
  const [meta, setMeta] = useState<PageMeta | null>(null);
  const [level, setLevel] = useState<PageLevel>('none');
  const [gone, setGone] = useState(false);
  const [cursors, setCursors] = useState<Record<string, Cursor>>({});
  const [comments, setComments] = useState<PageComment[]>([]);
  const [session, setSession] = useState<SessionView>({ reactions: {} });
  // How far the server's clock is ahead of this one, so everyone's timer ends together.
  const [skew, setSkew] = useState(0);
  const [ai, setAi] = useState(false);
  const [people, setPeople] = useState<{ id: string; name: string }[]>([]);
  const [followers, setFollowers] = useState<string[]>([]);
  const [leader, setLeader] = useState<string | null>(null);
  const leaderRef = useRef<string | null>(null);
  const lost = useRef<number | null>(null);
  const [look, setLook] = useState<BoardLook | null>(null);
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

  const follow = useCallback((userId: string | null) => {
    if (leaderRef.current === userId) return;
    leaderRef.current = userId;
    setLeader(userId);
    setLook(null);
    send({ t: 'boardFollow', id, userId });
  }, [id, send]);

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
        setComments(ev.comments);
        setSession(ev.session);
        setSkew(ev.now - Date.now());
        setAi(ev.ai);
        if (ev.restored) {
          // The steps to undo were made on another drawing.
          undo.current = [];
          redo.current = [];
        }
        // The server forgets who this tab follows when the connection drops.
        if (leaderRef.current) send({ t: 'boardFollow', id, userId: leaderRef.current });
      } else if (ev.t === 'boardDelta' && ev.id === id && docRef.current) {
        const next = structuredClone(docRef.current);
        applyOps(next, ev.ops);
        put(next);
      } else if (ev.t === 'boardCursor' && ev.id === id) {
        setCursors((c) => ({ ...c, [ev.userId]: { userId: ev.userId, name: ev.name, page: ev.page, x: ev.x, y: ev.y, at: Date.now() } }));
      } else if (ev.t === 'boardSession' && ev.id === id) {
        setSession(ev.session);
        setSkew(ev.now - Date.now());
      } else if (ev.t === 'comments' && ev.id === id) {
        setComments(ev.comments);
      } else if (ev.t === 'boardHere' && ev.id === id) {
        setPeople(ev.people);
        // Someone followed may only have lost the connection for a moment: they are given time to come back.
        const who = leaderRef.current;
        const there = ev.people.some((p) => p.id === who);
        if (who && !there && lost.current === null) lost.current = window.setTimeout(() => { lost.current = null; if (leaderRef.current === who) follow(null); }, BACK_MS);
        else if (there && lost.current !== null) {
          window.clearTimeout(lost.current);
          lost.current = null;
          send({ t: 'boardFollow', id, userId: who });
        }
      } else if (ev.t === 'boardFollowers' && ev.id === id) {
        setFollowers(ev.people);
      } else if (ev.t === 'boardView' && ev.id === id && ev.userId === leaderRef.current) {
        setLook({ page: ev.page, x: ev.x, y: ev.y, w: ev.w, h: ev.h });
      } else if (ev.t === 'boardSummon' && ev.id === id) {
        const from = ev.userId;
        toast(`${ev.name} asks everyone to look at the same place.`, 'info', 12_000, { label: 'Follow', onClick: () => follow(from) });
      } else if (ev.t === 'pageMeta' && ev.page.id === id) {
        setMeta(ev.page);
      } else if (ev.t === 'pageRevoked' && ev.id === id) {
        setGone(true);
      }
    });
    return () => {
      off();
      if (lost.current !== null) window.clearTimeout(lost.current);
      lost.current = null;
      send({ t: 'boardClose', id });
    };
  }, [id, send, listen, follow]);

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
    for (const ops of inBatches(pending.current)) send({ t: 'boardOps', id, ops });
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
    const done = applyAll(next, ops);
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
    const done = applyAll(next, ops);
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
    const done = applyAll(next, s[which]);
    put(next);
    if (done.length) ship(done, true);
    to.current = [...to.current, s];
    setSteps((n) => n + 1);
  }, [ship]);

  return {
    doc, meta, level, gone, cursors, docRef, comments, session, skew, ai, followers, leader, look, follow,
    others: people.filter((p) => p.id !== snap.me),
    act: (op: SessionOp) => send({ t: 'boardSession', id, op }),
    share: (v: BoardLook) => send({ t: 'boardView', id, ...v }),
    summon: () => send({ t: 'boardSummon', id }),
    change, preview, flush,
    undo: () => step(undo, redo, 'undo'),
    redo: () => step(redo, undo, 'redo'),
    canUndo: undo.current.length > 0,
    canRedo: redo.current.length > 0,
    cursor: (page: string, x: number, y: number) => send({ t: 'boardCursor', id, page, x, y }),
  };
}
