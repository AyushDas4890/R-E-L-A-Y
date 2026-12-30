import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PLACE_NAME, SPACES_SHOWN, companyRows, foldRows, pageLabel, personLabel, roleLine, searchHint, spaceHue, visibleSpaceIds } from './sidebar.ts';

const counts = { admin: false, updates: 3, threads: 2, drafts: 0, directMessages: 2, liveHuddles: 1, flagged: 4, handoffs: 5, decisionsDue: 6 };

test('company rows map to real views and carry their counts', () => {
  const rows = companyRows(counts);
  assert.deepEqual(rows.map((r) => r.id), ['home', 'tasks', 'activity', 'threads', 'dms', 'directory', 'huddles', 'calendar', 'saved', 'drafts', 'workflows', 'pipelines', 'decisions']);
  assert.equal(rows.find((r) => r.id === 'pipelines')?.badge, 5);
  assert.equal(rows.find((r) => r.id === 'decisions')?.badge, 6);
  assert.equal(rows.find((r) => r.id === 'activity')?.badge, 3);
  assert.equal(rows.find((r) => r.id === 'dms')?.badge, 2);
  assert.equal(rows.find((r) => r.id === 'huddles')?.live, true);
});

test('analytics shows only for admins, with flagged messages as its badge', () => {
  assert.equal(companyRows(counts).some((r) => r.id === 'analytics'), false);
  assert.equal(companyRows({ ...counts, admin: true }).at(-1)?.badge, 4);
});

test('the rarer company rows fold away, but never one with a badge or the open one', () => {
  const quiet = companyRows({ admin: true, updates: 0, threads: 0, drafts: 0, directMessages: 0, liveHuddles: 0, flagged: 0, handoffs: 0, decisionsDue: 0 });
  const ids = (r: ReturnType<typeof foldRows>) => r.shown.map((x) => x.id);
  assert.deepEqual(ids(foldRows(quiet, false, null)), ['home', 'tasks', 'activity', 'threads', 'dms', 'directory', 'calendar']);
  assert.equal(foldRows(quiet, false, null).hidden, 7);
  assert.ok(ids(foldRows(quiet, false, 'saved')).includes('saved'));
  assert.ok(ids(foldRows(companyRows(counts), false, null)).includes('pipelines'));
  assert.deepEqual(foldRows(quiet, true, null), { shown: quiet, hidden: 0 });
  assert.ok(quiet.every((r) => r.label === PLACE_NAME[r.id]));
});

test('spaces past the first four hide behind Show N more', () => {
  const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
  assert.deepEqual(visibleSpaceIds(ids, false, null), { shown: ids.slice(0, SPACES_SHOWN), hidden: 3 });
  assert.deepEqual(visibleSpaceIds(ids, true, null), { shown: ids, hidden: 0 });
  assert.deepEqual(visibleSpaceIds(['a', 'b'], false, null), { shown: ['a', 'b'], hidden: 0 });
});

test('the space being viewed stays visible even when it would be hidden', () => {
  assert.deepEqual(visibleSpaceIds(['a', 'b', 'c', 'd', 'e', 'f'], false, 'f'), { shown: ['a', 'b', 'c', 'd', 'f'], hidden: 1 });
});

test('a space keeps the same color', () => {
  assert.equal(spaceHue('design'), spaceHue('design'));
  assert.ok(Number.isInteger(spaceHue('x')));
});

test('role line and search hint', () => {
  assert.equal(roleLine('admin'), 'Workspace Admin');
  assert.equal(roleLine(undefined), 'Member');
  assert.equal(roleLine('member', 'Viewer'), 'Viewer');
  assert.equal(roleLine('owner', 'Viewer'), 'Workspace Owner');
  assert.equal(searchHint('MacIntel'), '⌘K');
  assert.equal(searchHint('Win32'), 'Ctrl K');
});

test('an untitled page is labelled with when it was last edited: the time today, the day before', () => {
  const noon = new Date(2026, 11, 6, 12, 5).getTime();
  assert.equal(pageLabel({ title: 'Plans', editedAt: 0 }), 'Plans');
  assert.equal(pageLabel({ title: '  ', editedAt: noon }, 'en-GB', noon + 3_600_000), 'Untitled · 12:05');
  assert.equal(pageLabel({ title: '  ', editedAt: noon }, 'en-GB', noon + 2 * 86_400_000), 'Untitled · 6 Dec');
  assert.equal(pageLabel({ title: '', editedAt: 0 }), 'Untitled');
});

test('personLabel adds the handle only when someone else has the same name', () => {
  const users = {
    a: { id: 'a', name: 'Mohit', handle: 'mohit' },
    b: { id: 'b', name: 'mohit ', handle: 'mohit-k' },
    c: { id: 'c', name: 'Ana', handle: 'ana' },
    bot: { id: 'bot', name: 'Ana', bot: true },
    d: { id: 'd', name: 'Lee' },
    e: { id: 'e', name: 'Lee' },
  };
  assert.equal(personLabel(users.a, users), 'Mohit (@mohit)');
  assert.equal(personLabel(users.b, users), 'mohit  (@mohit-k)');
  assert.equal(personLabel(users.c, users), 'Ana', 'a bot with the same name does not count');
  assert.equal(personLabel(users.d, users), 'Lee', 'without a handle the name stays as it is');
  assert.equal(personLabel(undefined, users), 'Unknown');
});
