// The admin's "Export all data" file. Pure, so the shape can be tested without a server: the chat side of
// the workspace document plus everything that lives beside it (pages, databases, whiteboards, pipelines and
// decisions). Version 1 held only the chat side; version 2 adds the rest.
import type { PagesIndex } from './pageStore.ts';
import type { PageBody } from './pages.ts';

export const EXPORT_VERSION = 2;

// The parts of the workspace document that go into the file. Settings, prefs, invites and the audit log stay
// out, as before: they describe the setup, not the work.
export interface ExportDoc {
  users: unknown;
  channels: unknown;
  messages: unknown;
  canvases: unknown;
  lists: unknown;
  groups: unknown;
  preserved: unknown;
  workflows: unknown;
  roles: unknown;
  pipelines: unknown;
  workItems: unknown;
  decisions: unknown;
}

// A page body as it goes into the file: its content, without the saved snapshots of page history (those
// are copies of the same blocks and would multiply the file's size).
export type ExportBody = Omit<PageBody, 'versions' | 'id' | 'version'>;
const content = (b: PageBody): ExportBody => {
  const { versions: _versions, id: _id, version: _version, ...rest } = b;
  return rest;
};

export function buildExport(doc: ExportDoc, index: PagesIndex, bodies: Record<string, PageBody>, now: Date) {
  const pages = Object.values(index.pages).map((page) => ({ ...page, body: Object.hasOwn(bodies, page.id) ? content(bodies[page.id]) : null }));
  // Database rows are pages too; their bodies are keyed `<database id>.<row id>` and kept apart from the tree.
  const rowBodies: Record<string, ExportBody> = {};
  for (const [id, b] of Object.entries(bodies)) if (id.includes('.') && b.blocks.length) rowBodies[id] = content(b);
  return {
    exportVersion: EXPORT_VERSION,
    exportedAt: now.toISOString(),
    users: doc.users,
    channels: doc.channels,
    messages: doc.messages,
    canvases: doc.canvases,
    lists: doc.lists,
    groups: doc.groups,
    preserved: doc.preserved,
    workflows: doc.workflows,
    roles: doc.roles,
    pipelines: doc.pipelines,
    workItems: doc.workItems,
    decisions: doc.decisions,
    teamspaces: index.teamspaces,
    pages,
    rowBodies,
  };
}
