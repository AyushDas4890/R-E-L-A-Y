// Search beyond people, channels and pages: messages (their text or an attached file's name), decisions, pipeline
// items and the files on them. The server uses `messageMatches` over every message a person can see; the palette
// uses the rest over what this person already has.
import type { Decision } from './decisions.ts';
import type { PipelineState, WorkItem } from './pipelines.ts';
import type { Message } from './types.ts';

export const SEARCH_LIMITS = { minQuery: 2, maxQuery: 100, messages: 20, decisions: 6, items: 6, files: 6 } as const;

// Relay Bot's updates about a pipeline item or a decision are left out: the item or decision row says it better.
export function messageMatches(m: Message, lower: string): boolean {
  if (m.system || m.pipelineItem || m.decision) return false;
  return m.text.toLowerCase().includes(lower) || !!m.files?.some((f) => f.name.toLowerCase().includes(lower));
}

export function findDecisions(decisions: Decision[], lower: string): Decision[] {
  return decisions
    .filter((d) => d.title.toLowerCase().includes(lower) || d.detail.toLowerCase().includes(lower))
    // Open ones first: those are what people look for; then the newest.
    .sort((a, b) => Number(a.status !== 'open') - Number(b.status !== 'open') || b.updatedAt - a.updatedAt)
    .slice(0, SEARCH_LIMITS.decisions);
}

export function findItems(state: PipelineState, lower: string): WorkItem[] {
  const live = new Set(state.pipelines.filter((p) => !p.archived).map((p) => p.id));
  return state.items
    .filter((i) => live.has(i.pipelineId) && (i.title.toLowerCase().includes(lower) || i.notes.toLowerCase().includes(lower)))
    .sort((a, b) => Number(a.state !== 'active') - Number(b.state !== 'active') || b.updatedAt - a.updatedAt)
    .slice(0, SEARCH_LIMITS.items);
}

export interface FileHit { key: string; name: string; size: number; at: number; where: { kind: 'message'; channelId: string; messageId: string; threadId?: string } | { kind: 'item'; itemId: string; title: string } }

// Files by name, newest first: attachments on messages and every file on a pipeline item (its latest version).
export function findFiles(messages: Message[], state: PipelineState, lower: string): FileHit[] {
  const hits: FileHit[] = [];
  for (const m of messages) {
    m.files?.forEach((f, i) => {
      if (f.name.toLowerCase().includes(lower)) hits.push({ key: `mf-${m.id}-${i}`, name: f.name, size: f.size, at: m.ts, where: { kind: 'message', channelId: m.channelId, messageId: m.id, threadId: m.threadId } });
    });
  }
  for (const item of state.items) {
    for (const f of item.files) {
      const latest = f.versions.at(-1);
      if (latest && f.name.toLowerCase().includes(lower)) hits.push({ key: `if-${item.id}-${f.id}`, name: f.name, size: latest.size, at: latest.at, where: { kind: 'item', itemId: item.id, title: item.title } });
    }
  }
  const seen = new Set<string>();
  return hits.sort((a, b) => b.at - a.at).filter((h) => (seen.has(h.key) ? false : (seen.add(h.key), true))).slice(0, SEARCH_LIMITS.files);
}
