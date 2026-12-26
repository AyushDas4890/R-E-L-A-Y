// What this person typed that has not reached the server yet: message drafts, and page edits made while the
// connection was down. Kept in memory only, and forgotten on sign-out so the next person never sees it.
import { applyKeeping, type PageBody } from '../server/pages.ts';
import type { Mention } from './mentions.ts';
import type { Block, BlockOp, ClientEvent, FileAttachment } from './types.ts';

// `text` shows mentions as names; `mentions` says whose they are (src/mentions.ts).
export interface Draft { text: string; files: FileAttachment[]; mentions?: Mention[] }

const drafts = new Map<string, Draft>();
const parked = new Map<string, BlockOp[]>();

const draftKey = (channelId: string, threadId?: string) => `${channelId}/${threadId ?? ''}`;

export const readDraft = (channelId: string, threadId?: string): Draft => drafts.get(draftKey(channelId, threadId)) ?? { text: '', files: [] };

export function saveDraft(channelId: string, threadId: string | undefined, draft: Draft): void {
  if (draft.text || draft.files.length) drafts.set(draftKey(channelId, threadId), draft);
  else drafts.delete(draftKey(channelId, threadId));
}

// A reload the person asked for, because a part of the app would not load, takes their drafts along: they wait in this
// tab's session storage for the few seconds it takes, and only the same person gets them back.
const HANDOVER = 'relay.handover';
let writer: string | null = null;

export function reloadWithDrafts(): void {
  const keep = (all: [string, Draft][]) => sessionStorage.setItem(HANDOVER, JSON.stringify({ writer, drafts: all }));
  if (writer && drafts.size) {
    try {
      keep([...drafts]);
    } catch (err) {
      console.warn('attachments are too big to keep, only the text goes along', err);
      try { keep([...drafts].map(([key, d]) => [key, { text: d.text, files: [] }])); } catch (e) { console.warn('drafts could not be kept', e); }
    }
  }
  window.location.reload();
}

export function takeDrafts(me: string): void {
  writer = me;
  try {
    const raw = sessionStorage.getItem(HANDOVER);
    if (!raw) return;
    sessionStorage.removeItem(HANDOVER);
    const kept = JSON.parse(raw) as { writer: string; drafts: [string, Draft][] };
    if (kept.writer !== me) return;
    for (const [key, draft] of kept.drafts) if (!drafts.has(key)) drafts.set(key, draft);
  } catch (err) {
    console.warn('drafts from before the reload could not be read', err);
  }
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
}

// Puts edits that were waiting on top of a fresh copy of the page. Returns the edits to send now.
export function rebase(body: PageBody, waiting: BlockOp[], copyOf: (block: Block) => Block): { ops: BlockOp[]; clashed: boolean } {
  const { applied, clashed } = applyKeeping(body, waiting, copyOf);
  // The server picks the revision itself; it only needs the one this edit started from.
  return { ops: applied.map((a) => (a.op === 'update' ? { op: 'update', id: a.id, patch: a.patch, baseRev: a.baseRev } : a)), clashed };
}
