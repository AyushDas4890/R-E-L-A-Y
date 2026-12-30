// The server stores a mention as <@id> (or <!g:id> for a group). People type and edit names, so a field shows
// "@Ken Ito" and the id goes back in when the message is sent.
import type { User, UserGroup } from './types.ts';
import { personLabel } from './sidebar.ts';

export interface Mention { label: string; token: string }

/** Notes a picked mention and returns what to type for it: its label, or the token when that label is taken by someone else. */
export function addMention(list: Mention[], m: Mention): { list: Mention[]; text: string } {
  const same = list.find((x) => x.label === m.label);
  if (!same) return { list: [...list, m], text: m.label };
  return { list, text: same.token === m.token ? m.label : m.token };
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Field text to message text: every noted "@Name" becomes its token. The longest name wins, so "@Ann Lee" isn't read as "@Ann". */
export function encodeMentions(text: string, list: Mention[]): string {
  if (!list.length) return text;
  const byLabel = new Map(list.map((m) => [m.label, m.token]));
  const any = [...byLabel.keys()].sort((a, b) => b.length - a.length).map(escape).join('|');
  return text.replace(new RegExp(`(?:${any})(?![\\p{L}\\p{N}_])`, 'gu'), (label) => byLabel.get(label)!);
}

/** Message text to field text. Anything that would not turn back into exactly the same message stays as it is. */
export function decodeMentions(text: string, users: Record<string, User>, groups: UserGroup[]): { text: string; mentions: Mention[] } {
  let mentions: Mention[] = [];
  const shown = text.replace(/<@([\w-]+)>|<!g:([\w-]+)>|<!(channel|here)>/g, (token, user?: string, group?: string, all?: string) => {
    const handle = groups.find((g) => g.id === group)?.handle;
    const label = all ? `@${all}` : user ? users[user] && `@${personLabel(users[user], users)}` : handle && `@${handle}`;
    if (!label) return token;
    const added = addMention(mentions, { label, token });
    mentions = added.list;
    return added.text;
  });
  return encodeMentions(shown, mentions) === text ? { text: shown, mentions } : { text, mentions: [] };
}
