// Reading a Slack export in the browser: the zip's JSON files become people, channels and messages in the shape the
// server takes (server/slackImport.ts). Only public and private channels; direct messages are left out, because
// whoever holds the export would be handing out other people's conversations.
import type { ZipFile } from './unzip.ts';

export const IMPORT_LIMITS = {
  people: 5000, channels: 1000, batch: 500,
  // All of a workspace's messages are kept in one document that is saved on every change, so an import can't be endless.
  messages: 10_000,
  // What one batch may weigh, in characters.
  batchChars: 1_000_000,
};

export interface SlackPerson { id: string; name: string; email?: string; title?: string }
export interface SlackChannel { id: string; name: string; topic: string; private: boolean; members: string[] }
export interface SlackBatchMessage { ts: string; user: string; text: string; thread?: string; reactions?: { emoji: string; users: string[] }[]; edited?: boolean }
export interface SlackExport { people: SlackPerson[]; channels: (SlackChannel & { messages: SlackBatchMessage[] })[]; found: number }

type Raw = Record<string, unknown>;
const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const obj = (v: unknown): Raw => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Raw) : {});
const arr = (v: unknown): Raw[] => (Array.isArray(v) ? v.filter((x): x is Raw => !!x && typeof x === 'object') : []);

const entities = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** Slack's markup as Relay writes it. Code keeps its characters exactly. `emoji` turns :tada: into 🎉. */
export function convertText(raw: string, channels: Map<string, string>, emoji: (s: string) => string = (s) => s): string {
  return raw.split(/(```[\s\S]*?```|`[^`\n]+`)/g).map((part, i) => {
    if (i % 2) return entities(part.replace(/<(https?:[^|>]+)(?:\|[^>]*)?>/g, '$1'));
    const plain = part
      .replace(/<#([A-Z0-9]+)(?:\|([^>]*))?>/g, (_, id: string, name?: string) => `#${name || channels.get(id) || 'channel'}`)
      .replace(/<!subteam\^[A-Z0-9]+(?:\|@?([^>]*))?>/g, (_, name?: string) => `@${name || 'group'}`)
      .replace(/<!(channel|here|everyone)(?:\|[^>]*)?>/g, '@$1')
      .replace(/<!date\^[^|>]*\|([^>]*)>/g, '$1')
      .replace(/<@([A-Z0-9]+)(?:\|[^>]*)?>/g, '<@$1>')
      .replace(/<(?:mailto:|tel:)([^|>]+)(?:\|([^>]*))?>/g, (_, to: string, label?: string) => label || to)
      .replace(/<(https?:[^|>]+)(?:\|([^>]*))?>/g, (_, url: string, label?: string) => (label && label !== url ? `${label} (${url})` : url))
      // One star is bold there, two are bold here.
      .replace(/(^|[^\w*])\*(\S(?:[^*\n]*\S)?)\*(?![\w*])/g, '$1**$2**');
    // Mentions keep their brackets; the rest of the entities are ordinary characters again.
    return emoji(entities(plain));
  }).join('');
}

// Joins, leaves, renames and the like say nothing once they are years old.
const NOISE = /^(channel_|group_|bot_add|bot_remove|pinned_item|unpinned_item|reminder_add|huddle_thread|tombstone|message_deleted|message_changed)/;

export function readSlackExport(files: ZipFile[], emoji?: { text: (s: string) => string; one: (name: string) => string | undefined }): SlackExport {
  // Some exports sit in a folder inside the zip.
  const users = files.find((f) => /(^|\/)users\.json$/.test(f.name));
  const channelList = files.find((f) => /(^|\/)channels\.json$/.test(f.name));
  if (!users || !channelList) throw new Error('This isn’t a Slack export: users.json or channels.json is missing.');
  const root = channelList.name.slice(0, -'channels.json'.length);
  const read = (f: ZipFile | undefined): Raw[] => {
    if (!f) return [];
    try {
      return arr(JSON.parse(f.text()));
    } catch {
      throw new Error(`${f.name} in that file can’t be read.`);
    }
  };
  const people: SlackPerson[] = read(users).map((u) => {
    const p = obj(u.profile);
    return { id: text(u.id), name: text(p.display_name) || text(p.real_name) || text(u.real_name) || text(u.name), email: text(p.email) || undefined, title: text(p.title) || undefined };
  }).filter((p) => p.id);
  const known = new Set(people.map((p) => p.id));
  const meta = [...read(channelList).map((c) => ({ c, priv: false })), ...read(files.find((f) => f.name === `${root}groups.json`)).map((c) => ({ c, priv: true }))];
  const names = new Map(meta.map(({ c }) => [text(c.id), text(c.name)]));
  let found = 0;
  const channels = meta.filter(({ c }) => text(c.id) && text(c.name)).map(({ c, priv }) => {
    const folder = `${root}${text(c.name)}/`;
    const messages: SlackBatchMessage[] = [];
    for (const f of files.filter((x) => x.name.startsWith(folder) && /\/\d{4}-\d{2}-\d{2}\.json$/.test(x.name)).sort((a, b) => a.name.localeCompare(b.name))) {
      for (const m of read(f)) {
        if (text(m.type) !== 'message' || NOISE.test(text(m.subtype))) continue;
        let user = text(m.user);
        // Apps post under a name of their own, which nobody in users.json has.
        if (!known.has(user)) {
          const name = text(m.username) || text(obj(m.user_profile).real_name) || text(obj(m.bot_profile).name) || 'Slack app';
          user = user || text(m.bot_id) || 'SLACKAPP';
          if (!/^[A-Za-z0-9]{1,24}$/.test(user)) continue;
          if (!known.has(user)) { known.add(user); people.push({ id: user, name }); }
        }
        const attached = arr(m.files).map((x) => `[File: ${text(x.name) || text(x.title) || 'unnamed'}]`);
        const words = [convertText(text(m.text), names, emoji?.text), ...attached].filter(Boolean).join('\n');
        if (!words.trim()) continue;
        const reactions = arr(m.reactions).map((r) => ({ emoji: emoji?.one(text(r.name).replace(/::.*$/, '')) ?? '', users: (Array.isArray(r.users) ? r.users : []).map(String) })).filter((r) => r.emoji);
        messages.push({ ts: text(m.ts), user, text: words, ...(m.thread_ts && m.thread_ts !== m.ts ? { thread: text(m.thread_ts) } : {}), ...(reactions.length ? { reactions } : {}), ...(m.edited ? { edited: true } : {}) });
      }
    }
    found += messages.length;
    messages.sort((a, b) => Number(a.ts) - Number(b.ts));
    return { id: text(c.id), name: text(c.name), topic: convertText(text(obj(c.topic).value) || text(obj(c.purpose).value), names), private: priv, members: (Array.isArray(c.members) ? c.members : []).map(String), messages };
  });
  return { people, channels, found };
}

/** The newest `max` messages over these channels, so a long history loses its oldest part first. */
export function newestOnly(channels: SlackExport['channels'], max = IMPORT_LIMITS.messages): { channels: SlackExport['channels']; left: number } {
  const all = channels.flatMap((c) => c.messages.map((m) => Number(m.ts))).sort((a, b) => b - a);
  if (all.length <= max) return { channels, left: 0 };
  const from = all[max - 1];
  return { channels: channels.map((c) => ({ ...c, messages: c.messages.filter((m) => Number(m.ts) >= from) })), left: all.length - max };
}

/** One channel's messages in pieces small enough to send. */
export function batches(messages: SlackBatchMessage[]): SlackBatchMessage[][] {
  const out: SlackBatchMessage[][] = [];
  let size = 0;
  for (const m of messages) {
    const last = out.at(-1);
    if (!last || last.length >= IMPORT_LIMITS.batch || size + m.text.length > IMPORT_LIMITS.batchChars) {
      out.push([m]);
      size = m.text.length;
    } else {
      last.push(m);
      size += m.text.length;
    }
  }
  return out;
}
