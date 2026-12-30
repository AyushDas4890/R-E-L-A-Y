import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dropWorkspaceLink, endOf, keepWorkspaceLink, readWorkspaceLink, subjectOf, takeMessageLink } from './session.ts';
import { addToDraft, draftPlaces, dropDraft, eraseDrafts, forgetUnsent, listDrafts, onDraftReplaced, park, readDraft, rebase, reloadWithDrafts, saveDraft, sendParked, takeDrafts } from './unsent.ts';
import type { PageBody } from '../server/pages.ts';
import type { Block, BlockOp, ClientEvent } from './types.ts';

const jwt = (claims: object) => `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`;

test('a renewed token belongs to the same person; another person does not', () => {
  assert.equal(subjectOf(jwt({ sub: 'u1', exp: 1 })), subjectOf(jwt({ sub: 'u1', exp: 2 })));
  assert.notEqual(subjectOf(jwt({ sub: 'u1' })), subjectOf(jwt({ sub: 'u2' })));
  // Dev tokens and anything unreadable stand for themselves.
  for (const t of ['abc:Ann', 'a.b.c', jwt({}), '']) assert.equal(subjectOf(t), t);
});

test('the end of a token is read from it; a local dev token has none', () => {
  assert.equal(endOf(jwt({ sub: 'u1', exp: 1234 })), 1_234_000);
  for (const t of ['abc:Ann', 'a.b.c', jwt({}), jwt({ exp: 'soon' }), 'a.bnVsbA.c', '']) assert.equal(endOf(t), undefined);
});

test('a workspace link is kept for the tab and leaves the address bar', () => {
  const kept = new Map<string, string>();
  const storage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
  let bar = '';
  keepWorkspaceLink({ href: 'https://app.example/?ws=abc&p=page1#x', storage, replace: (u) => { bar = u; } });
  assert.equal(bar, '/?p=page1#x');
  assert.equal(readWorkspaceLink(storage), 'abc');
  dropWorkspaceLink(storage);
  assert.equal(readWorkspaceLink(storage), undefined);
  keepWorkspaceLink({ href: 'https://app.example/?ws=abc&m=msg1', storage, replace: (u) => { bar = u; } });
  assert.equal(bar, '/');
  assert.deepEqual([takeMessageLink(storage), takeMessageLink(storage)], ['msg1', null], 'a message link opens once');
  dropWorkspaceLink(storage);
  bar = 'unchanged';
  keepWorkspaceLink({ href: 'https://app.example/?p=page1', storage, replace: (u) => { bar = u; } });
  assert.equal(bar, 'unchanged');
});

test('a draft belongs to its channel and thread, and is gone after sign-out', () => {
  saveDraft('w1', 'dm-a-b', undefined, { text: 'secret', files: [] });
  assert.equal(readDraft('w1', 'dm-a-b').text, 'secret');
  assert.equal(readDraft('w1', 'general').text, '');
  assert.equal(readDraft('w1', 'dm-a-b', 'thread1').text, '');
  park('page1', [{ op: 'remove', id: 'x' }]);
  forgetUnsent();
  assert.equal(readDraft('w1', 'dm-a-b').text, '');
  const sent: ClientEvent[] = [];
  sendParked((ev) => sent.push(ev));
  assert.equal(sent.length, 0);
});

test('parked page edits are sent once', () => {
  const sent: ClientEvent[] = [];
  park('page1', Array.from({ length: 150 }, (_, i): BlockOp => ({ op: 'remove', id: `b${i}` })));
  sendParked((ev) => sent.push(ev));
  sendParked((ev) => sent.push(ev));
  assert.deepEqual(sent.map((e) => (e.t === 'blockOps' ? [e.id, e.ops.length] : null)), [['page1', 100], ['page1', 50]]);
});

const block = (id: string, t: string, rev = 1, children: Block[] = []): Block => ({ id, type: 'text', text: [{ t }], children, rev });
const copyOf = (b: Block): Block => ({ ...b, id: `${b.id}-mine`, rev: 1, children: [] });
const words = (blocks: Block[]): unknown[] => blocks.map((b) => (b.children.length ? [b.text[0]?.t, words(b.children)] : b.text[0]?.t));

test('edits made offline land on the fresh page', () => {
  const body: PageBody = { id: 'p', version: 4, blocks: [block('a', 'one'), block('b', 'two')] };
  const { ops, clashed } = rebase(body, [
    { op: 'update', id: 'a', patch: { text: [{ t: 'one, edited' }] }, baseRev: 1 },
    { op: 'insert', parent: null, after: 'b', block: block('c', 'three') },
  ], copyOf);
  assert.equal(clashed, false);
  assert.deepEqual(words(body.blocks), ['one, edited', 'two', 'three']);
  assert.equal(ops.length, 2);
  assert.ok(!('rev' in ops[0]), 'the server chooses the revision');
});

test('a line someone else changed meanwhile keeps both texts', () => {
  const body: PageBody = { id: 'p', version: 9, blocks: [block('top', 'top', 1, [block('a', 'theirs', 5)])] };
  const { ops, clashed } = rebase(body, [{ op: 'update', id: 'a', patch: { text: [{ t: 'mine' }] }, baseRev: 2 }], copyOf);
  assert.equal(clashed, true);
  assert.deepEqual(words(body.blocks), [['top', ['theirs', 'mine']]]);
  assert.deepEqual(ops.map((o) => o.op), ['insert']);
  // The same text on both sides is not a clash.
  assert.equal(rebase(body, [{ op: 'update', id: 'a', patch: { text: [{ t: 'theirs' }] }, baseRev: 2 }], copyOf).clashed, false);
  // Nor is an edit to a line that is gone.
  assert.deepEqual(rebase(body, [{ op: 'update', id: 'gone', patch: { text: [{ t: 'x' }] }, baseRev: 2 }], copyOf), { ops: [], clashed: false });
});

test('a reload somebody asked for keeps their drafts, for them only', (t) => {
  const kept = new Map<string, string>();
  let room = Infinity;
  const g = globalThis as unknown as { sessionStorage?: unknown; window?: unknown };
  const had = { sessionStorage: g.sessionStorage, window: g.window };
  let reloads = 0;
  Object.defineProperty(g, 'sessionStorage', { configurable: true, value: {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => { if (v.length > room) throw new Error('quota'); kept.set(k, v); },
    removeItem: (k: string) => void kept.delete(k),
  } });
  Object.defineProperty(g, 'window', { configurable: true, value: { location: { reload: () => { reloads += 1; } } } });
  t.after(() => { for (const [k, value] of Object.entries(had)) Object.defineProperty(g, k, { configurable: true, writable: true, value }); forgetUnsent(); });
  const warned = t.mock.method(console, 'warn', () => {});
  const file = { name: 'a.txt', type: 'text/plain', size: 1, dataUrl: `data:,${'x'.repeat(500)}` };
  const reload = () => { reloadWithDrafts(); const mail = kept.get('relay.handover'); forgetUnsent(); if (mail) kept.set('relay.handover', mail); };

  takeDrafts('ann');
  saveDraft('w1', 'general', undefined, { text: 'half a thought', files: [file] });
  reload();
  assert.equal(reloads, 1);
  takeDrafts('ann');
  const shown = () => { const { text, files } = readDraft('w1', 'general'); return { text, files }; };
  assert.deepEqual(shown(), { text: 'half a thought', files: [file] });
  assert.equal(kept.size, 0);

  // Too big to keep: the text still goes along.
  room = 400;
  reload();
  takeDrafts('ann');
  assert.deepEqual(shown(), { text: 'half a thought', files: [] });
  assert.deepEqual(readDraft('w1', 'general').lost, ['a.txt']);
  assert.equal(warned.mock.callCount(), 1);

  // Somebody else signs in after the reload.
  reload();
  takeDrafts('bob');
  assert.deepEqual(readDraft('w1', 'general'), { text: '', files: [] });
  assert.equal(kept.size, 0);
});

test('drafts outlive the tab, for the same person and workspace only, until sign-out', () => {
  const kept = new Map<string, string>();
  const storage = { get length() { return kept.size; }, key: (i: number) => [...kept.keys()][i] ?? null, getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
  const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'sessionStorage', { value: { getItem: () => null }, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true, writable: true });
  const reload = (me: string) => { forgetUnsent(); takeDrafts(me); };
  try {
    kept.set('other.setting', 'stays');
    reload('ann');
    const file = { name: 'plan.pdf', type: 'application/pdf', size: 1, dataUrl: 'data:,x' };
    saveDraft('w1', 'general', undefined, { text: 'hi @Ben', files: [file], mentions: [{ label: '@Ben', token: '<@ben>' }] });
    saveDraft('w2', 'general', undefined, { text: 'elsewhere', files: [] });
    saveDraft('w1', 'general', 't1', { text: 'a reply', files: [] });
    assert.equal([...kept.values()].some((v) => v.includes('data:')), false, 'files stay out of the browser storage');
    reload('ann');
    const back = readDraft('w1', 'general');
    assert.deepEqual([back.text, back.mentions?.[0].token, back.files, back.lost], ['hi @Ben', '<@ben>', [], ['plan.pdf']]);
    assert.equal(readDraft('w2', 'general').text, 'elsewhere');
    assert.equal(draftPlaces('w1'), 'general/ general/t1');

    // Opening a conversation writes the same draft back: it keeps its time and its note about files.
    const at = listDrafts('w1').find((d) => !d.threadId)!.at;
    saveDraft('w1', 'general', undefined, { text: 'hi @Ben', files: [] });
    assert.deepEqual([listDrafts('w1').find((d) => !d.threadId)!.at, readDraft('w1', 'general').lost], [at, ['plan.pdf']]);

    // From the Drafts page: the open composer hears about it.
    const heard: string[] = [];
    const stop = onDraftReplaced('w1', 'general', undefined, (d) => heard.push(d.text));
    addToDraft('w1', 'general', { text: 'later', mentions: [] });
    dropDraft('w1', 'general', 't1');
    dropDraft('w1', 'general');
    stop();
    assert.deepEqual(heard, ['hi @Ben\nlater', '']);
    reload('ann');
    assert.equal(draftPlaces('w1'), '');

    reload('ben');
    assert.equal(readDraft('w2', 'general').text, '');
    assert.deepEqual([...kept.keys()], ['other.setting'], 'another person’s drafts are removed');
    saveDraft('w1', 'general', undefined, { text: 'mine', files: [] });
    eraseDrafts();
    assert.deepEqual([...kept.keys()], ['other.setting']);
  } finally {
    forgetUnsent();
    if (before) Object.defineProperty(globalThis, 'localStorage', before);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
  }
});
