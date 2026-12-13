import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseAnswers, publicFields, renderForm, TRAP } from './publicForm.ts';
import type { DbData, Page } from '../src/types.ts';

const db = (): DbData => ({
  props: [
    { id: 'name', name: 'Name', type: 'title' },
    { id: 'kind', name: 'Kind', type: 'select', options: [{ id: 'bug', name: 'Bug', color: 'red' }, { id: 'idea', name: 'Idea', color: 'blue' }] },
    { id: 'tags', name: 'Tags', type: 'multi', options: [{ id: 'ui', name: 'UI', color: 'gray' }, { id: 'api', name: 'API', color: 'gray' }] },
    { id: 'when', name: 'When', type: 'date' },
    { id: 'ok', name: 'Agree', type: 'checkbox' },
    { id: 'who', name: 'Owner', type: 'person' },
    { id: 'secret', name: 'Internal notes', type: 'text' },
  ],
  views: [], rows: [], templates: [], automations: [], locked: false,
  form: { enabled: true, title: 'Report a <bug>', description: 'Tell us', fields: ['name', 'kind', 'tags', 'when', 'ok', 'who'], required: ['name', 'who'], submitLabel: 'Send' },
});
const page = { id: 'p', title: 'Bugs' } as Page;
const body = (pairs: [string, string][]) => new URLSearchParams(pairs);

test('only fields a stranger can fill in are shown, never people or fields the form does not ask', () => {
  assert.deepEqual(publicFields(db()).map((p) => p.id), ['name', 'kind', 'tags', 'when', 'ok']);
  const html = renderForm(page, db(), { siteName: 'Acme' });
  assert.ok(!html.includes('Owner') && !html.includes('Internal notes'));
  assert.ok(html.includes('Report a &lt;bug&gt;'), 'everything from the database is escaped');
  assert.ok(!/<script/i.test(html));
  assert.ok(html.includes(`name="${TRAP}"`));
});

test('answers are checked like an in-app answer, and a required field that is not shown is not required', () => {
  const ok = parseAnswers(db(), body([['f-name', 'Login fails'], ['f-kind', 'bug'], ['f-tags', 'ui'], ['f-tags', 'api'], ['f-when', '2026-12-14'], ['f-ok', 'yes'], ['f-secret', 'sneaky']]));
  assert.deepEqual(ok.values, { name: 'Login fails', kind: 'bug', tags: ['ui', 'api'], when: { start: '2026-12-14' }, ok: true });
  assert.match(parseAnswers(db(), body([['f-kind', 'bug']])).error!, /Name/);
  assert.ok(parseAnswers(db(), body([['f-name', 'x'], ['f-kind', 'not-an-option']])).error);
  assert.ok(parseAnswers(db(), body([['f-name', 'x'], ['f-when', 'tomorrow']])).error);
});

test('a filled-in trap field means a bot: nothing is saved', () => {
  assert.deepEqual(parseAnswers(db(), body([['f-name', 'spam'], [TRAP, 'http://spam']])), { trap: true });
});

test('a closed form takes no answers', () => {
  const closed = db();
  closed.form.enabled = false;
  assert.ok(parseAnswers(closed, body([['f-name', 'x']])).error);
});
