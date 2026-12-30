// What this person typed that has not reached the server yet: message drafts, and page edits made while the
// connection was down. Page edits stay in memory. Drafts are also kept in this browser, under the person's id, so a
// reload doesn't lose them; signing out removes them, so the next person never sees any.
import { applyKeeping, type PageBody } from '../server/pages.ts';
import type { Mention } from './mentions.ts';
import type { Block, BlockOp, ClientEvent, FileAttachment } from './types.ts';

// `text` shows mentions as names; `mentions` says whose they are (src/mentions.ts).
export interface Draft { text: string; files: FileAttachment[]; mentions?: Mention[] }
// `lost` names files that were attached before a reload: only text is kept in the browser.
export interface KeptDraft extends Draft { ws: string; channelId: string; threadId?: string; at: number; lost?: string[] }

const drafts = new Map<string, KeptDraft>();
const parked = new Map<string, BlockOp[]>();
let writer: string | null = null;

// The workspace counts: every workspace has a #general.
const draftKey = (ws: string, channelId: string, threadId?: string) => `${ws}/${channelId}/${threadId ?? ''}`;

// Drafts outlive the tab in this browser's storage, one entry each, so two tabs don't overwrite each other's.
const PREFIX = 'relay.draft:';
const MAX_KEPT = 200;
const entry = (me: string, key: string) => `${PREFIX}${encodeURIComponent(me)}:${key}`;
const storage = (): Storage | null => { try { return globalThis.localStorage ?? null; } catch { return null; } };
const entries = (s: Storage): string[] => Array.from({ length: s.length }, (_, i) => s.key(i)).filter((k): k is string => !!k?.startsWith(PREFIX));

// Whoever draws drafts hears about every change; a composer also hears when its own was changed from elsewhere.
const watchers = new Set<() => void>();
const composers = new Set<(key: string) => void>();
let version = 0;
const changed = (elsewhere?: string) => {
  version += 1;
  if (elsewhere) composers.forEach((fn) => fn(elsewhere));
  watchers.forEach((fn) => fn());
};
export const onDrafts = (fn: () => void) => { watchers.add(fn); return () => void watchers.delete(fn); };
export const draftsVersion = (): number => version;
export function onDraftReplaced(ws: string, channelId: string, threadId: string | undefined, fn: (draft: Draft) => void): () => void {
  const mine = (key: string) => { if (key === draftKey(ws, channelId, threadId)) fn(readDraft(ws, channelId, threadId)); };
  composers.add(mine);
  return () => void composers.delete(mine);
}

function keep(key: string, d: KeptDraft | undefined): void {
  const s = storage();
  if (!s || !writer) return;
  try {
    // A draft of files alone has nothing to keep.
    if (!d?.text.trim()) s.removeItem(entry(writer, key));
    else s.setItem(entry(writer, key), JSON.stringify({ ...d, files: [], ...(d.files.length ? { lost: d.files.map((f) => f.name) } : {}) }));
  } catch (err) {
    console.warn('a draft could not be kept in this browser; it lasts until the tab closes', err);
  }
}

function parse(raw: string | null): KeptDraft | null {
  try {
    const d = JSON.parse(raw ?? 'null') as Partial<KeptDraft> | null;
    if (typeof d?.ws !== 'string' || typeof d.channelId !== 'string' || typeof d.text !== 'string' || typeof d.at !== 'number') return null;
    return { ...d, ws: d.ws, channelId: d.channelId, text: d.text, at: d.at, files: [] };
  } catch {
    return null;
  }
}

export const readDraft = (ws: string, channelId: string, threadId?: string): Draft & { lost?: string[] } => drafts.get(draftKey(ws, channelId, threadId)) ?? { text: '', files: [] };

export function saveDraft(ws: string, channelId: string, threadId: string | undefined, draft: Draft): void {
  const key = draftKey(ws, channelId, threadId);
  const was = drafts.get(key);
  if (!draft.text.trim() && !draft.files.length) {
    if (!was) return;
    drafts.delete(key);
  } else {
    // Opening a conversation writes its draft back unchanged: that is no edit.
    if (was && was.text === draft.text && (was.files === draft.files || (!was.files.length && !draft.files.length))) return;
    drafts.set(key, { text: draft.text, files: draft.files, mentions: draft.mentions, ws, channelId, ...(threadId ? { threadId } : {}), at: Date.now() });
  }
  keep(key, drafts.get(key));
  changed();
}

export function dropDraft(ws: string, channelId: string, threadId?: string): void {
  const key = draftKey(ws, channelId, threadId);
  drafts.delete(key);
  keep(key, undefined);
  changed(key);
}

/** Puts text into a conversation's draft, under what is already there. */
export function addToDraft(ws: string, channelId: string, more: { text: string; mentions: Mention[] }): void {
  const was = readDraft(ws, channelId);
  saveDraft(ws, channelId, undefined, { text: was.text.trim() ? `${was.text}\n${more.text}` : more.text, files: was.files, mentions: [...(was.mentions ?? []), ...more.mentions.filter((m) => !was.mentions?.some((x) => x.label === m.label))] });
  changed(draftKey(ws, channelId));
}

/** This workspace's drafts, the latest first. */
export const listDrafts = (ws: string): KeptDraft[] => [...drafts.values()].filter((d) => d.ws === ws).sort((a, b) => b.at - a.at);
/** Where they are, as one text that changes only when a draft comes or goes: "channel/thread channel/ …". */
export const draftPlaces = (ws: string): string => [...drafts.values()].filter((d) => d.ws === ws).map((d) => `${d.channelId}/${d.threadId ?? ''}`).sort().join(' ');

// Another tab of this browser changed a draft.
globalThis.window?.addEventListener('storage', (e) => {
  if (!writer) return;
  const mine = entry(writer, '');
  if (!e.key?.startsWith(mine)) return;
  const key = e.key.slice(mine.length);
  const files = drafts.get(key)?.files ?? [];
  const next = parse(e.newValue);
  if (next) drafts.set(key, { ...next, files });
  else if (files.length) drafts.set(key, { ...drafts.get(key)!, text: '' });
  else drafts.delete(key);
  changed(key);
});

// A reload the person asked for, because a part of the app would not load, takes attachments along too: they wait in
// this tab's session storage for the few seconds it takes, and only the same person gets them back.
const HANDOVER = 'relay.handover';

export function reloadWithDrafts(): void {
  const handOver = (all: [string, KeptDraft][]) => sessionStorage.setItem(HANDOVER, JSON.stringify({ writer, drafts: all }));
  if (writer && drafts.size) {
    try {
      handOver([...drafts]);
    } catch (err) {
      console.warn('attachments are too big to keep, only the text goes along', err);
      // Also when it is kept in local storage already: that can be blocked.
      try { handOver([...drafts].map(([key, d]) => [key, { ...d, files: [], ...(d.files.length ? { lost: d.files.map((f) => f.name) } : {}) }])); } catch (e) { console.warn('drafts could not be kept', e); }
    }
  }
  window.location.reload();
}

export function takeDrafts(me: string): void {
  writer = me;
  try {
    const raw = sessionStorage.getItem(HANDOVER);
    if (raw) {
      sessionStorage.removeItem(HANDOVER);
      const kept = JSON.parse(raw) as { writer: string; drafts: [string, KeptDraft][] };
      if (kept.writer === me) for (const [key, draft] of kept.drafts) if (!drafts.has(key)) drafts.set(key, draft);
    }
  } catch (err) {
    console.warn('drafts from before the reload could not be read', err);
  }
  const s = storage();
  if (s) {
    try {
      const mine = entry(me, '');
      const found: { name: string; d: KeptDraft }[] = [];
      for (const name of entries(s)) {
        const d = name.startsWith(mine) ? parse(s.getItem(name)) : null;
        // Someone else's, left when their session ran out, or unreadable.
        if (d) found.push({ name, d });
        else s.removeItem(name);
      }
      found.sort((a, b) => b.d.at - a.d.at);
      for (const { name } of found.splice(MAX_KEPT)) s.removeItem(name);
      for (const { d } of found) {
        const key = draftKey(d.ws, d.channelId, d.threadId);
        if (!drafts.has(key)) drafts.set(key, d);
      }
    } catch (err) {
      console.warn('kept drafts could not be read', err);
    }
  }
  changed();
}

/** Signing out takes the drafts out of this browser too. */
export function eraseDrafts(): void {
  const s = storage();
  try { if (s) for (const name of entries(s)) s.removeItem(name); } catch (err) { console.warn('kept drafts could not be removed', err); }
}

// Edits to a page that was closed before they could be sent.
export function park(pageId: string, ops: BlockOp[]): void {
  if (ops.length) parked.set(pageId, [...(parked.get(pageId) ?? []), ...ops]);
}

export function sendParked(send: (ev: ClientEvent) => void): void {
  for (const [id, ops] of parked) for (let i = 0; i < ops.length; i += 100) send({ t: 'blockOps', id, ops: ops.slice(i, i + 100), keep: true });
  parked.clear();
}

export function forgetUnsent(): void {
  writer = null;
  drafts.clear();
  parked.clear();
  changed();
}

// Puts edits that were waiting on top of a fresh copy of the page. Returns the edits to send now.
export function rebase(body: PageBody, waiting: BlockOp[], copyOf: (block: Block) => Block): { ops: BlockOp[]; clashed: boolean } {
  const { applied, clashed } = applyKeeping(body, waiting, copyOf);
  // The server picks the revision itself; it only needs the one this edit started from.
  return { ops: applied.map((a) => (a.op === 'update' ? { op: 'update', id: a.id, patch: a.patch, baseRev: a.baseRev } : a)), clashed };
}
