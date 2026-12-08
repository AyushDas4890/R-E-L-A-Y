// Decisions: what a conversation agreed on, who owns making it happen, by when, and whether it happened. A
// decision lives in a channel (usually recorded from one of its messages) and anyone who can see that channel can
// see it. The rules here are pure; the server applies them (server/decisionRuntime.ts) and the view uses them to
// show only the buttons the server would accept.

export type DecisionStatus = 'open' | 'done' | 'dropped';
export type DecisionEntry = { at: number; by: string } & (
  | { kind: 'made' }
  | { kind: 'owner'; to?: string }
  | { kind: 'due'; due?: string }
  | { kind: 'status'; status: DecisionStatus; note: string }
  // A pipeline item now tracks it (or none does); `done` when the item finishing closed the decision.
  | { kind: 'linked'; itemId?: string }
  | { kind: 'implemented' }
  | { kind: 'edited' }
);

export interface Decision {
  id: string;
  title: string;
  detail: string;
  channelId: string;
  // The message it was recorded from, and the thread that message is in (its own id when it isn't a reply).
  source?: { messageId: string; threadId: string };
  owner?: string;
  due?: string;
  status: DecisionStatus;
  // A pipeline item doing the work. When it finishes, the decision is done.
  itemId?: string;
  remindedFor?: string;
  createdBy: string;
  createdAt: number;
  updatedAt: number;
  history: DecisionEntry[];
}

export const DECISION_LIMITS = { title: 200, detail: 5000, note: 500, perWorkspace: 2000, history: 100 } as const;

export interface DecisionEvent {
  t: 'decision';
  op: 'create' | 'update' | 'status' | 'link';
  id?: string;
  // create: from a message (preferred), or straight in a channel.
  messageId?: string;
  channelId?: string;
  title?: string;
  detail?: string;
  owner?: string | null;
  due?: string | null;
  status?: DecisionStatus;
  note?: string;
  itemId?: string | null;
}

// Who may change a decision: whoever recorded it, its owner, and workspace admins.
export const mayChange = (d: Decision, userId: string, admin: boolean): boolean => admin || d.createdBy === userId || d.owner === userId;

export const cleanDay = (v: unknown): string | undefined =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : undefined;

export const decisionOverdue = (d: Decision, today: string): boolean => d.status === 'open' && !!d.due && d.due < today;

export function addEntry(d: Decision, entry: DecisionEntry): void {
  d.history = [...d.history, entry].slice(-DECISION_LIMITS.history);
  d.updatedAt = entry.at;
}

const ID_RE = /^[\w-]{1,64}$/;
const SPECIAL = new Set(['__proto__', 'constructor', 'prototype']);
const okId = (v: unknown): v is string => typeof v === 'string' && ID_RE.test(v) && !SPECIAL.has(v);
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
const STATUSES: DecisionStatus[] = ['open', 'done', 'dropped'];

export function cleanDecisions(raw: unknown): Decision[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((d): Decision[] => {
    if (!d || !okId(d.id) || typeof d.channelId !== 'string' || !d.channelId || !str(d.title, DECISION_LIMITS.title).trim()) return [];
    const source = d.source && typeof d.source.messageId === 'string' && typeof d.source.threadId === 'string' ? { messageId: d.source.messageId, threadId: d.source.threadId } : undefined;
    return [{
      id: d.id, title: str(d.title, DECISION_LIMITS.title).trim(), detail: str(d.detail, DECISION_LIMITS.detail), channelId: d.channelId, source,
      owner: typeof d.owner === 'string' && d.owner ? d.owner : undefined, due: cleanDay(d.due), status: STATUSES.includes(d.status) ? d.status : 'open',
      itemId: okId(d.itemId) ? d.itemId : undefined, remindedFor: cleanDay(d.remindedFor),
      createdBy: String(d.createdBy ?? ''), createdAt: Number(d.createdAt) || 0, updatedAt: Number(d.updatedAt) || 0,
      history: Array.isArray(d.history) ? d.history.filter((e: DecisionEntry) => e && typeof e.kind === 'string' && typeof e.at === 'number').slice(-DECISION_LIMITS.history) : [],
    }];
  }).slice(-DECISION_LIMITS.perWorkspace);
}

// --- For the view ---

export type DecisionFilter = 'open' | 'mine' | 'overdue' | 'done' | 'all';
export const DECISION_FILTERS: { value: DecisionFilter; label: string }[] = [
  { value: 'open', label: 'Open' },
  { value: 'mine', label: 'Mine' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'done', label: 'Done' },
  { value: 'all', label: 'All' },
];

export function passesDecision(f: DecisionFilter, d: Decision, me: string, today: string): boolean {
  switch (f) {
    case 'open': return d.status === 'open';
    case 'mine': return d.status === 'open' && d.owner === me;
    case 'overdue': return decisionOverdue(d, today);
    case 'done': return d.status !== 'open';
    case 'all': return true;
  }
}

export const matchesDecision = (d: Decision, q: string): boolean => {
  const s = q.trim().toLowerCase();
  return !s || d.title.toLowerCase().includes(s) || d.detail.toLowerCase().includes(s);
};

export function entryText(e: DecisionEntry, nameOf: (id: string) => string): string {
  const who = nameOf(e.by);
  switch (e.kind) {
    case 'made': return `${who} recorded it`;
    case 'owner': return e.to ? `${who} made ${nameOf(e.to)} the owner` : `${who} removed the owner`;
    case 'due': return e.due ? `${who} set it due on ${e.due}` : `${who} removed the due date`;
    case 'status': {
      const note = e.note.trim() ? `: “${e.note.trim()}”` : '';
      return e.status === 'done' ? `${who} marked it done${note}` : e.status === 'dropped' ? `${who} dropped it${note}` : `${who} reopened it${note}`;
    }
    case 'linked': return e.itemId ? `${who} linked a pipeline item to track it` : `${who} unlinked its pipeline item`;
    case 'implemented': return 'Its pipeline item finished, so it’s done';
    case 'edited': return `${who} edited it`;
  }
}
