// Workflows as a person reads them: the sentence a workflow makes ("When someone writes “!help” in any channel,
// Relay Bot replies in a thread:"), and what still has to be filled in before it can be saved. The limits match
// the server's (cleanWorkflow in server/index.ts). Pure; tests in src/workflowText.test.ts.
import type { Workflow } from './types.ts';

export const WORKFLOW_MAX = { list: 50, name: 80, keyword: 100, reply: 4000 } as const;

// The words of the sentence; `strong` marks the parts that differ from one workflow to the next.
export interface Part { text: string; strong?: boolean }

export function clockText(time: string): string {
  const [h, m] = time.split(':').map(Number);
  return Number.isFinite(h) && Number.isFinite(m) ? new Date(2000, 0, 1, h, m).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : time;
}

export function triggerSentence(w: Workflow, channelName: (id: string) => string | undefined): Part[] {
  const t = w.trigger;
  const name = channelName(t.channelId);
  const where = t.channelId === 'any' ? 'any channel' : name ? `#${name}` : 'a channel that is gone';
  if (t.type === 'join') return [{ text: 'When someone joins ' }, { text: where, strong: true }, { text: ', Relay Bot posts:' }];
  if (t.type === 'schedule') return [
    { text: t.weekdaysOnly ? 'Every weekday at ' : 'Every day at ' }, { text: clockText(t.time), strong: true },
    { text: ', Relay Bot posts in ' }, { text: where, strong: true }, { text: ':' },
  ];
  return [{ text: 'When someone writes ' }, { text: `“${t.keyword}”`, strong: true }, { text: ' in ' }, { text: where, strong: true }, { text: ', Relay Bot replies in a thread:' }];
}

// {user} and {channel} as what they turn into, for reading. The stored text keeps the placeholders.
export function replyPreview(text: string, trigger: Workflow['trigger']['type']): string {
  return text.replace(/\{user\}/gi, trigger === 'join' ? '@new member' : trigger === 'keyword' ? '@sender' : 'there').replace(/\{channel\}/gi, trigger === 'schedule' ? 'this channel' : '#channel');
}

export type WorkflowField = 'name' | 'keyword' | 'time' | 'channel' | 'reply' | 'contains' | 'branchReply';

export function workflowProblems(w: Workflow): Partial<Record<WorkflowField, string>> {
  const out: Partial<Record<WorkflowField, string>> = {};
  const need = (field: WorkflowField, value: string, max: number, empty: string) => {
    if (!value.trim()) out[field] = empty;
    else if (value.length > max) out[field] = `Use ${max} characters or fewer.`;
  };
  need('name', w.name, WORKFLOW_MAX.name, 'Give it a name.');
  if (w.trigger.type === 'keyword') need('keyword', w.trigger.keyword, WORKFLOW_MAX.keyword, 'Add the word to look for.');
  if (w.trigger.type === 'schedule' && !/^([01]?\d|2[0-3]):[0-5]\d$/.test(w.trigger.time)) out.time = 'Pick a time.';
  if (!w.trigger.channelId) out.channel = 'Pick a channel.';
  need('reply', w.reply, WORKFLOW_MAX.reply, 'Write what Relay Bot says.');
  if (w.trigger.type === 'keyword' && w.branch) {
    need('contains', w.branch.contains, WORKFLOW_MAX.keyword, 'Add the word to look for, or remove this part.');
    need('branchReply', w.branch.reply, WORKFLOW_MAX.reply, 'Write what Relay Bot says instead.');
  }
  return out;
}
