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

// Edits to a page that was closed before they could be sent.
export function park(pageId: string, ops: BlockOp[]): void {
  if (ops.length) parked.set(pageId, [...(parked.get(pageId) ?? []), ...ops]);
}

export function sendParked(send: (ev: ClientEvent) => void): void {
  for (const [id, ops] of parked) for (let i = 0; i < ops.length; i += 100) send({ t: 'blockOps', id, ops: ops.slice(i, i + 100), keep: true });
  parked.clear();
}

export function forgetUnsent(): void {
  drafts.clear();
  parked.clear();
}

// Puts edits that were waiting on top of a fresh copy of the page. Returns the edits to send now.
export function rebase(body: PageBody, waiting: BlockOp[], copyOf: (block: Block) => Block): { ops: BlockOp[]; clashed: boolean } {
  const { applied, clashed } = applyKeeping(body, waiting, copyOf);
  // The server picks the revision itself; it only needs the one this edit started from.
  return { ops: applied.map((a) => (a.op === 'update' ? { op: 'update', id: a.id, patch: a.patch, baseRev: a.baseRev } : a)), clashed };
}
