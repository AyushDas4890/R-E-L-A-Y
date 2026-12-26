import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Workflow } from './types.ts';
import { WORKFLOW_TEMPLATES } from './premium.ts';
import { clockText, replyPreview, triggerSentence, workflowProblems } from './workflowText.ts';

const wf = (over: Partial<Workflow>): Workflow => ({ id: 'w', name: 'Help', enabled: true, trigger: { type: 'keyword', keyword: '!help', channelId: 'any' }, reply: 'Hi', ...over });
const names: Record<string, string> = { g: 'general' };
const say = (w: Workflow) => triggerSentence(w, (id) => names[id]).map((p) => p.text).join('');

test('each trigger reads as a sentence', () => {
  assert.equal(say(wf({})), 'When someone writes “!help” in any channel, Relay Bot replies in a thread:');
  assert.equal(say(wf({ trigger: { type: 'join', channelId: 'g' } })), 'When someone joins #general, Relay Bot posts:');
  assert.equal(say(wf({ trigger: { type: 'schedule', channelId: 'g', time: '09:30', weekdaysOnly: true } })), `Every weekday at ${clockText('09:30')}, Relay Bot posts in #general:`);
  assert.match(say(wf({ trigger: { type: 'schedule', channelId: 'gone', time: '09:30', weekdaysOnly: false } })), /^Every day at .* in a channel that is gone:$/);
});

test('placeholders read as what they become', () => {
  assert.equal(replyPreview('Welcome {user} to {channel}', 'join'), 'Welcome @new member to #channel');
  assert.equal(replyPreview('Hi {USER}', 'keyword'), 'Hi @sender');
});

test('a workflow that can be saved has no problems, the built-in templates included', () => {
  for (const t of WORKFLOW_TEMPLATES) assert.deepEqual(workflowProblems({ ...t, id: 'x' }), {}, t.name);
});

test('what is missing is named per field, and only for the fields in use', () => {
  assert.deepEqual(Object.keys(workflowProblems(wf({ name: ' ', reply: '', trigger: { type: 'keyword', keyword: '', channelId: '' } }))).sort(), ['channel', 'keyword', 'name', 'reply']);
  assert.deepEqual(Object.keys(workflowProblems(wf({ trigger: { type: 'schedule', channelId: 'g', time: '', weekdaysOnly: true } }))), ['time']);
  assert.deepEqual(Object.keys(workflowProblems(wf({ branch: { contains: '', reply: '' } }))).sort(), ['branchReply', 'contains']);
  // A branch left over from a keyword trigger doesn't hold up a scheduled one.
  assert.deepEqual(workflowProblems(wf({ trigger: { type: 'join', channelId: 'g' }, branch: { contains: '', reply: '' } })), {});
  assert.match(workflowProblems(wf({ name: 'x'.repeat(81) })).name ?? '', /80/);
});
