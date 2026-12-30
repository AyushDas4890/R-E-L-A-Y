// Polls. The votes are kept apart from the message: what everyone gets holds counts, and names only when the poll
// isn't anonymous. Pure, shared by the server and the poll form.
import type { Poll } from './types.ts';

export const POLL_LIMITS = { question: 300, option: 120, options: 10 };
// Option id -> who chose it. Never sent to a browser.
export type Votes = Record<string, string[]>;

export function cleanPoll(raw: { question?: unknown; options?: unknown; multi?: unknown; anonymous?: unknown }, newId: () => string): Poll | string {
  const question = typeof raw.question === 'string' ? raw.question.trim().slice(0, POLL_LIMITS.question) : '';
  if (!question) return 'Give the poll a question.';
  const seen = new Set<string>();
  const options = (Array.isArray(raw.options) ? raw.options : [])
    .filter((o): o is string => typeof o === 'string')
    .map((o) => o.trim().slice(0, POLL_LIMITS.option))
    .filter((o) => !!o && !seen.has(o.toLowerCase()) && !!seen.add(o.toLowerCase()))
    .slice(0, POLL_LIMITS.options);
  if (options.length < 2) return 'A poll needs at least two different options.';
  return { question, options: options.map((text) => ({ id: newId(), text, count: 0 })), voters: 0, ...(raw.multi === true ? { multi: true } : {}), ...(raw.anonymous === true ? { anonymous: true } : {}) };
}

/** Someone's choice: picking an option again takes it back, and in a one-choice poll a new pick replaces the old. */
export function vote(poll: Poll, votes: Votes, optionId: string, userId: string): Votes | null {
  if (poll.closed || !poll.options.some((o) => o.id === optionId)) return null;
  const had = !!votes[optionId]?.includes(userId);
  return Object.fromEntries(poll.options.map((o) => {
    const others = (votes[o.id] ?? []).filter((u) => u !== userId);
    const mine = o.id === optionId ? !had : !!poll.multi && !!votes[o.id]?.includes(userId);
    return [o.id, mine ? [...others, userId] : others];
  }));
}

/** The poll as everyone may see it after these votes. */
export function tally(poll: Poll, votes: Votes): Poll {
  const { names: _old, ...rest } = poll;
  return {
    ...rest,
    options: poll.options.map((o) => ({ id: o.id, text: o.text, count: votes[o.id]?.length ?? 0 })),
    voters: new Set(Object.values(votes).flat()).size,
    ...(poll.anonymous ? {} : { names: Object.fromEntries(poll.options.map((o) => [o.id, votes[o.id] ?? []])) }),
  };
}

export const myVotes = (votes: Votes | undefined, userId: string): string[] => Object.entries(votes ?? {}).filter(([, who]) => who.includes(userId)).map(([id]) => id);
