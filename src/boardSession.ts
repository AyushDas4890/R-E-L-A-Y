// What happens around a whiteboard's shapes: reactions, a vote and a timer. Kept apart from the shapes because these
// name people, and only the server may say who did something. The server applies each change here and sends everyone
// their own view: while a vote runs, others' dots stay hidden.
export const REACTIONS = ['👍', '❤️', '🎉', '😂', '🤔', '👀', '✅', '❓'] as const;
export const STAMPS = ['👍', '👎', '❤️', '⭐', '✅', '❌', '🔥', '🎉', '💡', '❓', '👀', '🚀', '😂', '🤔', '⚠️', '💯'] as const;
export const VOTE_DOTS = { min: 1, max: 20, standard: 3 } as const;
export const TIMER_SECONDS = { min: 10, max: 4 * 60 * 60 } as const;
const MAX_REACTED = 1000;

export interface BoardTimer { by: string; total: number; endsAt?: number; left?: number }
export interface BoardVote { id: string; question: string; each: number; page: string; by: string; at: number; endedAt?: number; ballots: Record<string, string[]> }
export interface SessionDoc { timer?: BoardTimer; vote?: BoardVote; reactions: Record<string, Record<string, string[]>> }

export interface VoteView {
  id: string; question: string; each: number; page: string; by: string; open: boolean;
  // The dots of the person looking, how many people voted, and (once it ended) the dots on each shape.
  mine: string[]; voters: number; counts?: Record<string, number>;
}
export interface SessionView { timer?: BoardTimer; vote?: VoteView; reactions: SessionDoc['reactions'] }

export type SessionOp =
  | { op: 'timer'; do: 'start' | 'add'; seconds: number }
  | { op: 'timer'; do: 'pause' | 'resume' | 'stop' }
  | { op: 'vote'; do: 'start'; question: string; each: number; page: string }
  | { op: 'vote'; do: 'cast' | 'take'; shape: string }
  | { op: 'vote'; do: 'end' | 'clear' }
  | { op: 'react'; shape: string; emoji: string };

export interface SessionActor {
  userId: string;
  now: number;
  canEdit: boolean;
  newId: () => string;
  // Whether a shape is on the board, on this canvas page if one is named.
  exists: (shape: string, page?: string) => boolean;
  // Whether a canvas page is on the board.
  hasPage: (page: string) => boolean;
}

export const emptySession = (): SessionDoc => ({ reactions: {} });
export const timerLeft = (t: BoardTimer, now: number): number => Math.max(0, t.endsAt === undefined ? t.left ?? 0 : t.endsAt - now);

const own = <T,>(o: Record<string, T>, k: string): T | undefined => (Object.hasOwn(o, k) ? o[k] : undefined);
const seconds = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : null);

// Applies one change. True when something changed, a sentence for the person when it can't, false when there is
// nothing to do.
export function applySession(doc: SessionDoc, raw: unknown, who: SessionActor): boolean | string {
  const o = raw as (SessionOp & Record<string, unknown>) | null;
  if (!o || typeof o !== 'object') return false;
  if (o.op === 'react') {
    if (typeof o.shape !== 'string' || !(REACTIONS as readonly unknown[]).includes(o.emoji) || !who.exists(o.shape)) return false;
    const emoji = o.emoji as string;
    if (!Object.hasOwn(doc.reactions, o.shape)) {
      if (Object.keys(doc.reactions).length >= MAX_REACTED) {
        for (const id of Object.keys(doc.reactions)) if (!who.exists(id)) delete doc.reactions[id];
        if (Object.keys(doc.reactions).length >= MAX_REACTED) return 'This board has reached its limit for reactions.';
      }
      doc.reactions[o.shape] = {};
    }
    const on = doc.reactions[o.shape];
    const people = own(on, emoji) ?? [];
    const next = people.includes(who.userId) ? people.filter((id) => id !== who.userId) : [...people, who.userId];
    if (next.length) on[emoji] = next;
    else delete on[emoji];
    if (!Object.keys(on).length) delete doc.reactions[o.shape];
    return true;
  }
  if (o.op === 'timer') {
    if (!who.canEdit) return 'Only people who can edit this board can run its timer.';
    const t = doc.timer;
    const left = t ? timerLeft(t, who.now) : 0;
    if (o.do === 'start') {
      const s = seconds(o.seconds);
      if (s === null) return false;
      const total = Math.min(TIMER_SECONDS.max, Math.max(TIMER_SECONDS.min, s)) * 1000;
      doc.timer = { by: who.userId, total, endsAt: who.now + total };
    } else if (!t) return false;
    else if (o.do === 'pause' && t.endsAt !== undefined && left > 0) doc.timer = { by: t.by, total: t.total, left };
    else if (o.do === 'resume' && t.endsAt === undefined && left > 0) doc.timer = { by: t.by, total: t.total, endsAt: who.now + left };
    else if (o.do === 'add') {
      const s = seconds(o.seconds);
      if (s === null || s <= 0) return false;
      const next = Math.min(TIMER_SECONDS.max * 1000, left + s * 1000);
      const total = Math.max(t.total, next);
      doc.timer = t.endsAt === undefined ? { by: t.by, total, left: next } : { by: t.by, total, endsAt: who.now + next };
    } else if (o.do === 'stop') delete doc.timer;
    else return false;
    return true;
  }
  if (o.op === 'vote') {
    const v = doc.vote;
    if (o.do === 'cast' || o.do === 'take') {
      if (!v || v.endedAt !== undefined || typeof o.shape !== 'string') return false;
      // Dots on something that was deleted since come back to the person.
      const mine = (own(v.ballots, who.userId) ?? []).filter((id) => who.exists(id, v.page));
      if (o.do === 'cast') {
        if (!who.exists(o.shape, v.page)) return false;
        if (mine.length >= v.each) return `You’ve used all ${v.each} of your votes. Take one back to move it.`;
        mine.push(o.shape);
      } else {
        const i = mine.lastIndexOf(o.shape);
        if (i < 0) return false;
        mine.splice(i, 1);
      }
      if (mine.length) v.ballots[who.userId] = mine;
      else delete v.ballots[who.userId];
      return true;
    }
    if (!who.canEdit) return 'Only people who can edit this board can run a vote.';
    if (o.do === 'start') {
      if (v && v.endedAt === undefined) return 'A vote is already running. End it first.';
      if (typeof o.page !== 'string' || !who.hasPage(o.page)) return false;
      const each = Math.min(VOTE_DOTS.max, Math.max(VOTE_DOTS.min, seconds(o.each) ?? VOTE_DOTS.standard));
      doc.vote = { id: who.newId(), question: typeof o.question === 'string' ? o.question.trim().slice(0, 140) : '', each, page: o.page, by: who.userId, at: who.now, ballots: {} };
      return true;
    }
    if (o.do === 'end' && v && v.endedAt === undefined) {
      v.endedAt = who.now;
      return true;
    }
    if (o.do === 'clear' && v) {
      delete doc.vote;
      return true;
    }
  }
  return false;
}

// The session as one person may see it.
export function sessionFor(doc: SessionDoc | undefined, userId: string): SessionView {
  if (!doc) return { reactions: {} };
  const out: SessionView = { reactions: doc.reactions, ...(doc.timer ? { timer: doc.timer } : {}) };
  const v = doc.vote;
  if (v) {
    const open = v.endedAt === undefined;
    out.vote = { id: v.id, question: v.question, each: v.each, page: v.page, by: v.by, open, mine: own(v.ballots, userId) ?? [], voters: Object.keys(v.ballots).length };
    if (!open) {
      const counts: Record<string, number> = {};
      for (const list of Object.values(v.ballots)) for (const id of list) counts[id] = (own(counts, id) ?? 0) + 1;
      out.vote.counts = counts;
    }
  }
  return out;
}

// What someone who deleted their account left here: their reactions and votes go, what they started stays.
export function forgetInSession(doc: SessionDoc, userId: string, ghost: string): void {
  for (const [shape, on] of Object.entries(doc.reactions)) {
    for (const [emoji, people] of Object.entries(on)) {
      const next = people.filter((id) => id !== userId);
      if (next.length) on[emoji] = next;
      else delete on[emoji];
    }
    if (!Object.keys(on).length) delete doc.reactions[shape];
  }
  if (doc.vote) {
    delete doc.vote.ballots[userId];
    if (doc.vote.by === userId) doc.vote.by = ghost;
  }
  if (doc.timer?.by === userId) doc.timer.by = ghost;
}

// Comments are pinned to a shape by its id, or to a spot on a canvas page.
export const spotAnchor = (page: string, x: number, y: number): string => `@${page}:${Math.round(x)}:${Math.round(y)}`;
export function readSpot(anchor: string | undefined): { page: string; x: number; y: number } | null {
  const m = /^@([\w-]{1,40}):(-?\d{1,8}):(-?\d{1,8})$/.exec(anchor ?? '');
  return m ? { page: m[1], x: Number(m[2]), y: Number(m[3]) } : null;
}
