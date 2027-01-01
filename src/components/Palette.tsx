import { useEffect, useMemo, useRef, useState } from 'react';
import type { Message, SearchHit } from '../types.ts';
import { findDecisions, findFiles, findItems, messageMatches, SEARCH_LIMITS } from '../findWork.ts';
import { useRelayCtx } from '../ctx.ts';
import { channelLabel } from '../format.tsx';
import { plainText, searchAnswer } from '../premium.ts';
import { HAS, openFilter, parseSearch, searchFilter } from '../searchQuery.ts';
import { COMMANDS, markParts, rankCommands, snippetAround, type Command } from '../commands.ts';
import { readRecentEntries, recordRecent } from '../recent.ts';
import { pageLabel } from '../sidebar.ts';
import { Avatar } from './Avatar.tsx';
import { Icon, type IconName } from './Icon.tsx';

const COMMAND_ICONS: Record<Command['group'], IconName> = { Navigate: 'chevron', Create: 'plus', Preferences: 'sliders', Admin: 'settings' };

// One rendered row. Every row in every section sits in a single flat list, so the arrow keys walk them in order.
interface Row {
  key: string;
  section: string;
  icon: React.ReactNode;
  title: React.ReactNode;
  detail?: React.ReactNode;
  hint?: string;
  className?: string;
  run: () => void;
}

const optionId = (key: string) => `palette-opt-${key.replace(/[^\w-]/g, '-')}`;
const hitIcon = (h: SearchHit) => h.icon || (h.kind === 'database' ? '🗂️' : h.kind === 'row' ? '▫️' : '📄');

// Text with the searched words marked.
const Hit = ({ text, needle }: { text: string; needle: string }) => <>{markParts(text, needle).map((p, i) => (p.hit ? <mark key={i}>{p.text}</mark> : p.text))}</>;

export interface SearchPaletteProps {
  onClose: () => void;
  onPick: (channelId: string, threadId?: string) => void;
  onOpenPage?: (id: string) => void;
  onCommand: (id: string) => void;
  onPerson: (userId: string) => void;
  isAdmin: boolean;
  // The open channel or page (a Recent id): already here, so not offered as recent.
  here?: string;
}

export function SearchPalette({ onClose, onPick, onOpenPage, onCommand, onPerson, isAdmin, here }: SearchPaletteProps) {
  const { snap, send, listen, online, openPipelineItem, openDecision } = useRelayCtx();
  // Messages are searched on the server too, so older ones (not loaded in this tab) are found.
  const [older, setOlder] = useState<{ q: string; hits: Message[] } | null>(null);
  const [q, setQ] = useState('');
  // The highlighted row by key, so results that arrive late never move the highlight to another row.
  const [active, setActive] = useState<string | null>(null);
  const [pages, setPages] = useState<{ q: string; hits: SearchHit[] } | null>(null);
  // Read once per opening, so picking something does not reshuffle the list underneath the pointer.
  const [recent] = useState(readRecentEntries);
  const commandMode = q.trimStart().startsWith('>');
  const needle = (commandMode ? q.trimStart().slice(1) : q).trim();
  // from:, in:, has:, before: and after: are about messages, so then only messages are searched.
  const query = useMemo(() => parseSearch(needle), [needle]);
  const filtered = !commandMode && query.filtered;

  // Pages and database rows are searched on the server, so only what this person may open comes back.
  useEffect(
    () =>
      listen((ev) => {
        if (ev.t === 'searchResults') setPages({ q: ev.q, hits: ev.hits });
        else if (ev.t === 'messageResults') setOlder({ q: ev.q, hits: ev.hits });
      }),
    [listen],
  );
  useEffect(() => {
    if (commandMode || filtered || needle.length < 2 || !onOpenPage) return;
    const t = setTimeout(() => send({ t: 'search', q: needle }), 180);
    return () => clearTimeout(t);
  }, [needle, commandMode, filtered, send, onOpenPage]);
  useEffect(() => {
    if (commandMode || needle.length < SEARCH_LIMITS.minQuery) return;
    const t = setTimeout(() => send({ t: 'messageSearch', q: needle, tz: new Date().getTimezoneOffset() }), 220);
    return () => clearTimeout(t);
  }, [needle, commandMode, send]);
  const inputRef = useRef<HTMLInputElement>(null);
  // Focus comes in with the palette and goes back where it was, unless picking a result opened another dialog.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    inputRef.current?.focus();
    return () => { setTimeout(() => { if (opener?.isConnected && (!document.activeElement || document.activeElement === document.body)) opener.focus(); }, 0); };
  }, []);
  // Escape works wherever the focus is, not only in the field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); onClose(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const rows = useMemo<Row[]>(() => {
    const out: Row[] = [];
    const lower = needle.toLowerCase();
    const hit = (text: string) => <Hit text={text} needle={needle} />;
    // A message as plain words, cut around what was searched for.
    const words = (text: string) => hit(snippetAround(plainText(text.replace(/<!g:([\w-]+)>/g, (_, id: string) => `@${snap.groups.find((g) => g.id === id)?.handle ?? 'group'}`), snap.users), needle));
    const allowed = rankCommands('', COMMANDS, isAdmin);
    const commandRow = (c: Command, section: string, key = `cmd-${c.id}`): Row => ({
      key, section, icon: <Icon n={COMMAND_ICONS[c.group]} />, title: hit(c.label), hint: c.hint ?? (section === 'Commands' ? c.group : 'Command'),
      run: () => {
        recordRecent(`cmd:${c.id}`);
        onClose(); // First, so a command that opens another modal is the one left open.
        onCommand(c.id);
      },
    });
    const channelIcon = (kind: string) => (kind === 'dm' ? <Icon n="message" /> : kind === 'private' ? <Icon n="lock" /> : <Icon n="hash" />);
    const openChannel = (id: string) => () => {
      recordRecent(`ch:${id}`);
      onPick(id);
    };
    const openPerson = (id: string) => () => {
      recordRecent(`u:${id}`);
      onClose();
      onPerson(id);
    };
    const openPage = (id: string) => () => {
      onOpenPage?.(id); // App records the page as recent when it opens it.
      onClose();
    };

    if (commandMode) {
      for (const c of rankCommands(needle, COMMANDS, isAdmin)) out.push(commandRow(c, 'Commands'));
      return out;
    }

    // The value of a filter being typed: pick it from a list instead of remembering how it is written.
    // One that is complete already filters, without having to be picked.
    const typing = openFilter(q);
    const whole = !!typing && (typing.key === 'has' ? HAS.some((h) => h === typing.part) : typing.key === 'in' ? Object.values(snap.channels).some((c) => c.name === typing.part) : Object.values(snap.users).some((u) => u.handle === typing.part));
    if (typing && !whole) {
      const put = (value: string) => () => { setQ(`${q.slice(0, typing.start)}${typing.key}:${/\s/.test(value) ? `"${value}"` : value} `); setActive(null); inputRef.current?.focus(); };
      const offer = (value: string, icon: React.ReactNode, title: React.ReactNode) => out.push({ key: `filter-${typing.key}-${value}`, section: typing.key === 'from' ? 'Messages from' : typing.key === 'in' ? 'Messages in' : 'Messages with', icon, title, hint: 'Filter', run: put(value) });
      if (typing.key === 'from') {
        if ('me'.startsWith(typing.part)) offer('me', <Icon n="user" />, 'You');
        for (const u of Object.values(snap.users).filter((x) => !x.bot && x.id !== snap.me && `${x.name}\n${x.handle ?? ''}`.toLowerCase().includes(typing.part)).sort((a, b) => Number(!!a.inactive) - Number(!!b.inactive)).slice(0, 6)) offer(u.handle || u.name, <Avatar user={u} size={20} />, u.name);
      } else if (typing.key === 'in') {
        for (const c of Object.values(snap.channels).filter((x) => x.kind !== 'dm' && x.name.includes(typing.part)).slice(0, 6)) offer(c.name, <Icon n={c.kind === 'private' ? 'lock' : 'hash'} />, c.name);
        if ('dm'.startsWith(typing.part)) offer('dm', <Icon n="message" />, 'Direct messages');
      } else for (const h of HAS.filter((x) => x.startsWith(typing.part))) offer(h, <Icon n={h === 'link' ? 'link' : h === 'poll' ? 'poll' : h === 'pin' ? 'pin' : h === 'reaction' ? 'smile' : 'file'} />, `a${h === 'image' ? 'n' : ''} ${h === 'pin' ? 'pin' : h}`);
      if (out.length) return out;
    }

    if (filtered) {
      const loaded = new Set(snap.messages.map((m) => m.id));
      const late = older && older.q === needle ? older.hits.filter((m) => !loaded.has(m.id) && Object.hasOwn(snap.channels, m.channelId)) : [];
      const fits = searchFilter(query, snap.users, snap.channels, snap.me);
      const seen = (text: string) => <Hit text={snippetAround(plainText(text, snap.users), query.text)} needle={query.text} />;
      for (const m of [...snap.messages.filter(fits), ...late].sort((a, b) => b.ts - a.ts).slice(0, SEARCH_LIMITS.messages)) {
        out.push({
          key: `m-${m.id}`, section: 'Messages', icon: <Icon n={m.files?.length ? 'file' : 'message'} />,
          title: <><strong>{snap.users[m.userId]?.name ?? 'Someone'}</strong> in {channelLabel(snap.channels[m.channelId], snap.users, snap.me)}</>,
          detail: m.text ? seen(m.text) : m.poll ? `Poll: ${m.poll.question}` : m.files?.map((f) => f.name).join(', '),
          hint: new Date(m.ts).toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(new Date(m.ts).getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) }), run: () => onPick(m.channelId, m.threadId ?? m.id),
        });
      }
      return out;
    }

    // A question's answer comes first: it is what Enter should open.
    const answer = /\?\s*$/.test(q) ? searchAnswer(q, snap.messages) : null;
    if (answer) {
      out.push({
        key: `a-${answer.id}`, section: 'Answer', className: 'answer', icon: <Icon n="sparkles" />,
        title: <><strong>Best answer</strong> from {snap.users[answer.userId]?.name} in {channelLabel(snap.channels[answer.channelId], snap.users, snap.me)}</>,
        detail: words(answer.text), run: () => onPick(answer.channelId, answer.threadId ?? answer.id),
      });
    }

    if (!lower) {
      for (const r of recent) {
        if (out.length >= 8) break;
        if (r.id === here) continue;
        const sep = r.id.indexOf(':');
        if (sep < 0) continue; // Malformed entry with no kind.
        const kind = r.id.slice(0, sep);
        const id = r.id.slice(sep + 1);
        const key = `recent-${r.id}`;
        const c = kind === 'cmd' ? allowed.find((x) => x.id === id) : undefined;
        const ch = kind === 'ch' ? snap.channels[id] : undefined;
        const u = kind === 'u' && !snap.users[id]?.inactive ? snap.users[id] : undefined;
        const p = kind === 'p' && onOpenPage ? snap.pages.find((x) => x.id === id && !x.trashed) : undefined;
        if (c) out.push(commandRow(c, 'Recent', key));
        else if (ch) out.push({ key, section: 'Recent', icon: channelIcon(ch.kind), title: channelLabel(ch, snap.users, snap.me), hint: ch.kind === 'dm' ? 'Message' : 'Channel', run: openChannel(id) });
        else if (u) out.push({ key, section: 'Recent', icon: <Avatar user={u} size={20} />, title: u.name, hint: 'Person', run: openPerson(id) });
        else if (p) {
          // Where the page lives, so two pages of the same name (or two untitled ones) can be told apart.
          const parent = p.parentId ? snap.pages.find((x) => x.id === p.parentId) : undefined;
          out.push({ key, section: 'Recent', icon: <span aria-hidden>{p.icon || '📄'}</span>, title: pageLabel(p), hint: parent ? `in ${pageLabel(parent)}` : 'Page', run: openPage(id) });
        }
      }
    }

    // Before typing, only channels that aren't in Recent already.
    const shown = new Set(out.map((r) => r.key));
    const channels = Object.values(snap.channels)
      .map((c) => ({ c, label: channelLabel(c, snap.users, snap.me) }))
      .filter((x) => (lower ? x.label.toLowerCase().includes(lower) : x.c.kind !== 'dm' && x.c.members.includes(snap.me) && !shown.has(`recent-ch:${x.c.id}`)))
      .slice(0, 6);
    for (const { c, label } of channels) out.push({ key: `ch-${c.id}`, section: 'Channels', icon: channelIcon(c.kind), title: hit(label), hint: !lower ? undefined : c.kind === 'dm' ? 'Message' : 'Channel', run: openChannel(c.id) });

    if (lower) {
      const people = Object.values(snap.users)
        .filter((u) => !u.inactive && (u.name.toLowerCase().includes(lower) || (u.title ?? '').toLowerCase().includes(lower)))
        .slice(0, 5);
      for (const u of people) {
        out.push({ key: `u-${u.id}`, section: 'People', icon: <Avatar user={u} size={20} />, title: hit(u.name), detail: u.title ? hit(u.title) : undefined, run: openPerson(u.id) });
      }
      for (const c of rankCommands(needle, COMMANDS, isAdmin).slice(0, 5)) out.push(commandRow(c, 'Commands'));
    }

    if (onOpenPage && pages && lower && pages.q === needle) {
      for (const h of pages.hits.slice(0, 8)) {
        out.push({ key: `p-${h.id}`, section: 'Pages', icon: <span aria-hidden>{hitIcon(h)}</span>, title: hit(h.title || 'Untitled'), detail: h.snippet ? words(h.snippet) : undefined, run: openPage(h.id) });
      }
    }

    if (lower) {
      for (const d of findDecisions((snap.decisions ?? []).filter((x) => Object.hasOwn(snap.channels, x.channelId)), lower)) {
        out.push({
          key: `d-${d.id}`, section: 'Decisions', icon: <Icon n="gavel" />, title: hit(d.title),
          detail: `${d.status === 'open' ? 'Open' : d.status === 'done' ? 'Done' : 'Dropped'}${d.owner ? ` · ${snap.users[d.owner]?.name ?? 'Someone'}` : ''}${d.due ? ` · due ${d.due}` : ''}`,
          run: () => { onClose(); openDecision(d.id); },
        });
      }
      for (const i of findItems(snap.pipelines, lower)) {
        const p = snap.pipelines.pipelines.find((x) => x.id === i.pipelineId);
        const stage = p?.stages.find((st) => st.id === i.stageId)?.name;
        out.push({
          key: `wi-${i.id}`, section: 'Pipeline items', icon: <Icon n="route" />, title: hit(i.title),
          detail: `${p?.name ?? ''} · ${i.state === 'done' ? 'Done' : stage ?? ''}${i.blocked ? ' · Blocked' : ''}`,
          run: () => { onClose(); openPipelineItem(i.id); },
        });
      }
      const loaded = new Set(snap.messages.map((m) => m.id));
      const fromServer = older && older.q === needle ? older.hits.filter((m) => !loaded.has(m.id) && Object.hasOwn(snap.channels, m.channelId)) : [];
      for (const f of findFiles([...snap.messages, ...fromServer], snap.pipelines, lower)) {
        const w = f.where;
        out.push({
          key: `f-${f.key}`, section: 'Files', icon: <Icon n="file" />, title: hit(f.name),
          detail: w.kind === 'item' ? `On “${w.title}” in Pipelines` : `In ${channelLabel(snap.channels[w.channelId], snap.users, snap.me)} · ${new Date(f.at).toLocaleDateString()}`,
          run: w.kind === 'item' ? () => { onClose(); openPipelineItem(w.itemId); } : () => onPick(w.channelId, w.threadId ?? w.messageId),
        });
      }
      const messages = [...snap.messages.filter((m) => messageMatches(m, lower)), ...fromServer.filter((m) => messageMatches(m, lower))]
        .sort((a, b) => b.ts - a.ts).slice(0, 8);
      for (const m of messages) {
        out.push({
          key: `m-${m.id}`, section: 'Messages', icon: <Icon n="message" />,
          title: <><strong>{snap.users[m.userId]?.name}</strong> in {channelLabel(snap.channels[m.channelId], snap.users, snap.me)}</>,
          detail: words(m.text), hint: new Date(m.ts).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }), run: () => onPick(m.channelId, m.threadId ?? m.id),
        });
      }
    }

    return out;
  }, [q, needle, query, filtered, commandMode, snap, pages, older, recent, isAdmin, here, onClose, onPick, onOpenPage, onCommand, onPerson, openDecision, openPipelineItem]);

  // A new query starts at the top, and so does a highlight whose row is gone.
  const current = rows.length ? Math.max(0, rows.findIndex((r) => r.key === active)) : -1;
  // Older messages and pages come from the server a moment after the rest.
  const searching = online && !commandMode && ((needle.length >= 2 && !!onOpenPage && !filtered && pages?.q !== needle) || (needle.length >= SEARCH_LIMITS.minQuery && older?.q !== needle));
  const activeId = current >= 0 ? optionId(rows[current].key) : undefined;
  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView({ block: 'nearest' });
  }, [activeId]);

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const n = rows.length;
    let next: number | null = null;
    // One field, nothing to tab to: Tab stays here rather than wandering into the page behind.
    if (e.key === 'Tab') return e.preventDefault();
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter' && current >= 0) rows[current].run();
    else if (!n) return;
    else if (e.key === 'ArrowDown') next = (current + 1) % n;
    else if (e.key === 'ArrowUp') next = (current - 1 + n) % n;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = n - 1;
    else return;
    e.preventDefault();
    if (next !== null) setActive(rows[next].key);
  };

  return (
    <div className="scrim top" onMouseDown={onClose}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Search and commands" onMouseDown={(e) => e.stopPropagation()}>
        <div className="palette-field">
        <Icon n="search" size={18} />
        <input
          ref={inputRef}
          value={q}
          type="text"
          placeholder={`Search ${snap.workspace.name}`}
          aria-label="Search or run a command"
          enterKeyHint="go"
          autoComplete="off"
          spellCheck={false}
          role="combobox"
          aria-expanded={rows.length > 0}
          aria-controls="palette-listbox"
          aria-autocomplete="list"
          aria-activedescendant={activeId}
          onChange={(e) => { setQ(e.target.value); setActive(null); }}
          onKeyDown={onKeyDown}
        />
        {searching && <span className="palette-busy" aria-hidden />}
        <button type="button" className="icon-btn" aria-label="Close search" tabIndex={-1} onClick={onClose}><Icon n="close" /></button>
        </div>
        <div className="palette-results" role="listbox" id="palette-listbox" aria-label="Results">
          {rows.map((r, i) => (
            <div key={r.key} role="presentation">
              {(i === 0 || rows[i - 1].section !== r.section) && <div className="palette-section" aria-hidden>{r.section}</div>}
              <div
                id={optionId(r.key)}
                role="option"
                aria-selected={i === current}
                className={`palette-option${r.className ? ` ${r.className}` : ''}${i === current ? ' is-active' : ''}`}
                onMouseMove={() => i !== current && setActive(r.key)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={r.run}
              >
                <span className="palette-icon" aria-hidden>{r.icon}</span>
                <div className="palette-text">
                  <span className="palette-title">{r.title}</span>
                  {r.detail && <small>{r.detail}</small>}
                </div>
                {r.hint && <span className="palette-hint">{r.hint}</span>}
              </div>
            </div>
          ))}
        </div>
        {rows.length === 0 && (
          <div className="palette-none">
            {searching ? <p>Searching…</p> : (
              <>
                <p>{needle ? <>Nothing found for <b>{needle}</b></> : 'Nothing here yet'}</p>
                <small>{commandMode ? 'Clear the > to search messages, people and pages.' : filtered ? 'Try fewer filters. They look like from:ann in:general has:file before:2027-01-31.' : online ? 'Try fewer or different words, or type > to see every command.' : 'You’re offline, so only what is already open was searched.'}</small>
              </>
            )}
          </div>
        )}
        <p className="sr-only" role="status">{needle && !searching ? (rows.length === 1 ? '1 result' : `${rows.length} results`) : ''}</p>
        <div className="palette-foot" aria-hidden>
          <span><kbd>↑</kbd><kbd>↓</kbd> move</span><span><kbd>↵</kbd> open</span><span><kbd>esc</kbd> close</span>
          <span className="palette-tips"><kbd>from:</kbd><kbd>in:</kbd><kbd>has:</kbd> narrow <kbd>&gt;</kbd> commands <kbd>?</kbd> ask</span>
        </div>
      </div>
    </div>
  );
}
