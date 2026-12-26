// What the composer offers while someone types: people and groups after "@", commands after a leading "/".

// Every command server/slash.ts answers, in the order people reach for them.
export const SLASH_COMMANDS = [
  { name: 'remind', args: 'me <what> in 10m', help: 'Set a reminder for you or a #channel' },
  { name: 'summarize', args: '', help: 'Post a summary of this conversation' },
  { name: 'recap', args: '', help: 'Get your last 24 hours as a direct message' },
  { name: 'explain', args: '<term>', help: 'Look a term up in your messages' },
  { name: 'huddle', args: '', help: 'Start or join a huddle here' },
  { name: 'topic', args: '<text>', help: 'Set the channel topic' },
  { name: 'me', args: '<text>', help: 'Say something in italics' },
  { name: 'shrug', args: '<text>', help: 'Add ¯\\_(ツ)_/¯' },
] as const;

export interface MenuQuery {
  kind: 'mention' | 'slash';
  query: string;
  // Where the "@" or "/" sits; a pick replaces from here to the caret.
  from: number;
}

export function menuQuery(text: string, caret: number): MenuQuery | null {
  const before = text.slice(0, caret);
  const slash = /^\/([a-z]*)$/i.exec(before);
  if (slash) return { kind: 'slash', query: slash[1].toLowerCase(), from: 0 };
  const at = /(?:^|[\s(])@([\w-]*)$/.exec(before);
  return at ? { kind: 'mention', query: at[1].toLowerCase(), from: caret - at[1].length - 1 } : null;
}

export const slashMatches = (query: string) => SLASH_COMMANDS.filter((c) => c.name.startsWith(query));

/** Puts `insert` where the query was, with one space after it, and says where the caret goes. */
export function applyPick(text: string, from: number, caret: number, insert: string): { text: string; caret: number } {
  const rest = text.slice(caret).replace(/^ /, '');
  return { text: `${text.slice(0, from)}${insert} ${rest}`, caret: from + insert.length + 1 };
}
