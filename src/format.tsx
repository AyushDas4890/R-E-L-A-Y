import { useEffect, useState, type ReactNode } from 'react';
import { Icon } from './components/Icon.tsx';
import { toast } from './dialogs.ts';
import { messageBlocks } from './messageBlocks.ts';
import type { Channel, User, UserGroup, UserStatus } from './types.ts';
import { personLabel } from './sidebar.ts';
import { customName, emojiUrl } from './customEmoji.ts';
import { messageLinkId } from './messageLink.ts';
import { clockOptions, personal } from './personal.ts';

export const EMOJI = ['👍', '❤️', '😂', '🎉', '🙏', '👀', '🔥', '✅', '🚀', '😮', '😢', '💯'];

// Message data comes from other people, so only web and inline-data links reach an href or src.
// Anything else (javascript:, vbscript:, ...) is dropped.
export function safeUrl(url: string | undefined): string | undefined {
  return url && /^(https?:|data:(image|video|audio|text|application)\/|blob:)/i.test(url) ? url : undefined;
}

/** An emoji as it is stored: a character, or :name: for one of the workspace's own. One that was removed shows its name. */
export function Emoji({ value }: { value: string }) {
  const name = customName(value);
  const url = name ? safeUrl(emojiUrl(name)) : undefined;
  return url ? <img className="emoji-img" src={url} alt={value} title={value} draggable={false} /> : <>{value}</>;
}

// Kept, because making a formatter is slow and every message on screen asks for a time.
let clock: { of: string; f: Intl.DateTimeFormat } | null = null;
export function timeLabel(ts: number): string {
  const of = personal().clock;
  if (clock?.of !== of) clock = { of, f: new Intl.DateTimeFormat([], clockOptions()) };
  return clock.f.format(ts);
}

/** A status in words, with when it ends. */
export function statusLine(s: UserStatus | undefined): string {
  if (!s?.until) return s?.text ?? '';
  const today = new Date(s.until).toDateString() === new Date().toDateString();
  const end = today ? timeLabel(s.until) : new Date(s.until).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
  return [s.text, `until ${end}`].filter(Boolean).join(' · ');
}

export const fileSize = (bytes: number): string => (bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

export function dayLabel(ts: number): string {
  const d = new Date(ts);
  const today = new Date();
  const yesterday = new Date(Date.now() - 86_400_000);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return d.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
}

export function channelLabel(ch: Channel, users: Record<string, User>, me: string): string {
  if (ch.kind !== 'dm') return ch.name;
  // A group DM is named after the people in it: "Ann, Bob and Cat", or "Ann, Bob and 4 others".
  if (ch.members.length > 2) {
    const names = ch.members.filter((m) => m !== me).map((m) => (users[m] ? personLabel(users[m], users) : 'Someone'));
    return names.length <= 3 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : `${names.slice(0, 2).join(', ')} and ${names.length - 2} others`;
  }
  const other = ch.members.find((m) => m !== me) ?? me;
  return personLabel(users[other], users);
}

const INLINE = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(_[^_\n]+_)|(~~[^~\n]+~~)|(~[^~\n]+~)|(<@[\w-]+>)|(<!g:[\w-]+>)|(<!(?:channel|here)>)|(:[a-z0-9_+]{2,32}:(?!\/\/))|(https?:\/\/[^\s<]+)|(#[a-z0-9_-]+)/gi;

function inline(text: string, users: Record<string, User>, keyBase: string, groups: UserGroup[] = []): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let i = 0;
  const marks = new RegExp(INLINE);
  for (let match = marks.exec(text); match; match = marks.exec(text)) {
    const tok = match[0];
    const at = match.index;
    // Underscores inside a word belong to it: snake_case_name is not emphasis. Nor is one after a backslash: ¯\_(ツ)_/¯.
    if (tok.startsWith('_') && (/[\w\\]/.test(text[at - 1] ?? '') || /\w/.test(text[at + tok.length] ?? ''))) {
      marks.lastIndex = at + 1;
      continue;
    }
    if (at > last) out.push(text.slice(last, at));
    const key = `${keyBase}-${i++}`;
    if (tok === '<!channel>' || tok === '<!here>') out.push(<span key={key} className="mention group">@{tok.slice(2, -1)}</span>);
    else if (tok.startsWith(':')) out.push(emojiUrl(tok.slice(1, -1)) ? <Emoji key={key} value={tok} /> : tok);
    else if (tok.startsWith('`')) out.push(<code key={key}>{tok.slice(1, -1)}</code>);
    else if (tok.startsWith('**')) out.push(<strong key={key}>{tok.slice(2, -2)}</strong>);
    else if (tok.startsWith('_')) out.push(<em key={key}>{tok.slice(1, -1)}</em>);
    else if (tok.startsWith('~~')) out.push(<s key={key}>{tok.slice(2, -2)}</s>);
    else if (tok.startsWith('~')) out.push(<s key={key}>{tok.slice(1, -1)}</s>);
    else if (tok.startsWith('<!g:')) {
      const id = tok.slice(4, -1);
      out.push(
        <span key={key} className="mention group">
          @{groups.find((g) => g.id === id)?.handle ?? 'group'}
        </span>,
      );
    } else if (tok.startsWith('<@')) {
      const id = tok.slice(2, -1);
      out.push(
        <span key={key} className="mention">
          @{users[id]?.name ?? 'unknown'}
        </span>,
      );
    } else if (tok.startsWith('http')) {
      out.push(
        // A link to a message opens here, not in a new tab (MessageRow catches the press).
        <a key={key} href={tok} data-message={messageLinkId(tok, window.location.origin) ?? undefined} target="_blank" rel="noreferrer noopener">
          {tok}
        </a>,
      );
    } else out.push(<span key={key} className="chan-ref">{tok}</span>);
    last = at + tok.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function CodeBlock({ lang, code, copy }: { lang: string; code: string; copy?: boolean }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(t);
  }, [copied]);
  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
    } catch (err) {
      toast(`Couldn't copy the code: ${(err as Error).message}`, 'error');
    }
  };
  return (
    <div className="code-block">
      <pre><code>{code}</code></pre>
      {/* Beside the code, not over it, so a long line never runs under the button. */}
      {(lang || copy) && (
        <div className="code-side">
          {lang && <span className="code-lang">{lang}</span>}
          {copy && <button type="button" className="icon-btn" aria-label={copied ? 'Copied' : 'Copy code'} title={copied ? 'Copied' : 'Copy code'} onClick={copyCode}><Icon n={copied ? 'check' : 'copy'} size={14} /></button>}
        </div>
      )}
    </div>
  );
}

// `copy` adds a copy button to code blocks; off where the text sits inside a button of its own.
export function RichText({ text, users, groups, copy }: { text: string; users: Record<string, User>; groups?: UserGroup[]; copy?: boolean }) {
  const lines = (list: string[], key: number) => list.map((line, li) => (
    <span key={li}>
      {li > 0 && <br />}
      {inline(line, users, `${key}-${li}`, groups)}
    </span>
  ));
  return (
    <>
      {messageBlocks(text).map((b, idx) => {
        if (b.kind === 'code') return <CodeBlock key={idx} lang={b.lang} code={b.code} copy={copy} />;
        if (b.kind === 'quote') return <span key={idx} className="quote">{lines(b.lines, idx)}</span>;
        if (b.kind === 'lines') return <span key={idx}>{lines(b.lines, idx)}</span>;
        return (
          <ul key={idx} role="list" className="text-list">
            {b.items.map((it, li) => (
              <li key={li} data-depth={it.depth}>
                <span className="text-mark">{it.num === undefined ? '•' : `${it.num}.`}</span>
                <span>{inline(it.text, users, `${idx}-${li}`, groups)}</span>
              </li>
            ))}
          </ul>
        );
      })}
    </>
  );
}

export function renderCanvas(text: string, users: Record<string, User>): ReactNode {
  const lines = text.split('\n');
  const blocks: ReactNode[] = [];
  let list: string[] = [];
  const flush = (key: string) => {
    if (list.length) {
      blocks.push(
        <ul key={key}>
          {list.map((l, i) => (
            <li key={i}>{inline(l, users, `${key}-${i}`)}</li>
          ))}
        </ul>,
      );
      list = [];
    }
  };
  lines.forEach((line, i) => {
    const key = `c${i}`;
    if (/^[-*] /.test(line)) {
      list.push(line.slice(2));
      return;
    }
    flush(`l${i}`);
    if (line.startsWith('# ')) blocks.push(<h1 key={key}>{line.slice(2)}</h1>);
    else if (line.startsWith('## ')) blocks.push(<h2 key={key}>{line.slice(3)}</h2>);
    else if (line.trim()) blocks.push(<p key={key}>{inline(line, users, key)}</p>);
  });
  flush('end');
  return blocks;
}
