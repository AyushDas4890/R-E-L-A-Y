import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildExport, EXPORT_VERSION, type ExportDoc } from './exportData.ts';
import { emptyIndex } from './pageStore.ts';
import type { PageBody } from './pages.ts';
import type { Page } from '../src/types.ts';

const doc: ExportDoc = {
  users: { u1: { id: 'u1' } }, channels: { general: {} }, messages: [{ id: 'm1' }], canvases: {}, lists: {}, groups: [],
  preserved: [], workflows: [], roles: [], pipelines: [{ id: 'p1' }], workItems: [{ id: 'w1' }], decisions: [{ id: 'd1' }],
};
const page = (id: string): Page => ({ id, title: id } as unknown as Page);
const body = (id: string, extra: Partial<PageBody> = {}): PageBody => ({ id, version: 3, blocks: [], ...extra });

test('the export holds chat, work and every page with its content', () => {
  const index = emptyIndex();
  index.pages = { a: page('a'), db: page('db') };
  index.teamspaces = { t1: { id: 't1' } as never };
  const bodies = {
    a: body('a', { blocks: [{ id: 'b1' } as never], versions: [{ at: 1 } as never], comments: [] }),
    db: body('db', { db: { rows: [{ id: 'r1' }] } as never }),
    'db.r1': body('db.r1', { blocks: [{ id: 'b2' } as never] }),
  };
  const out = buildExport(doc, index, bodies, new Date('2026-12-13T00:00:00Z'));
  assert.equal(out.exportVersion, EXPORT_VERSION);
  assert.equal(out.exportedAt, '2026-12-13T00:00:00.000Z');
  for (const k of ['users', 'channels', 'messages', 'pipelines', 'workItems', 'decisions', 'teamspaces'] as const) assert.ok(out[k], k);
  const a = out.pages.find((p) => p.id === 'a')!;
  assert.equal(a.body?.blocks.length, 1);
  assert.equal('versions' in (a.body ?? {}), false, 'page history snapshots stay out');
  assert.ok(out.pages.find((p) => p.id === 'db')!.body?.db);
  assert.deepEqual(Object.keys(out.rowBodies), ['db.r1']);
});

test('a page whose body could not be loaded is still listed, with no body', () => {
  const index = emptyIndex();
  index.pages = { gone: page('gone') };
  const out = buildExport(doc, index, {}, new Date());
  assert.equal(out.pages[0].body, null);
});
