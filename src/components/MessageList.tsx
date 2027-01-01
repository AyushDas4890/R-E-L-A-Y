import { calm, clockOptions, usePersonal } from '../personal.ts';
import { gsap } from 'gsap';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type UIEvent } from 'react';
import { BottomSheet } from '@astryxdesign/core/BottomSheet';
import type { Message } from '../types.ts';
import { useRelayCtx } from '../ctx.ts';
import { buildRows, type Row } from '../messageRows.ts';
import { dayLabel, Emoji, EMOJI, fileSize, RichText, safeUrl, timeLabel, statusLine } from '../format.tsx';
import { useDismiss } from '../dismiss.ts';
import { decodeMentions, encodeMentions } from '../mentions.ts';
import { pictures } from '../pictures.ts';
import { gistOf } from '../premium.ts';
import { Avatar } from './Avatar.tsx';
import { Icon } from './Icon.tsx';
import { PersonButton } from './ProfileCard.tsx';
import { promptDialog, toast, UNDO_SHOWN_MS } from '../dialogs.ts';
import { canStillEdit, EDIT_MESSAGE, editClosesAt, editedTitle } from '../editWindow.ts';
import { actorFromSnapshot } from '../pipelineView.ts';
import { AddToPipeline, EmojiPicker, ForwardDialog, RecordDecision } from '../views.tsx';
import { ForwardedMessage, LinkedMessage, PollCard } from './MessageExtras.tsx';
import { emoji as emojiPart } from '../loads.ts';
import { linkedMessage, messageLink } from '../messageLink.ts';
import '../chat.css';

// Re-renders once when the editing window of the viewer's own message closes, so Edit disappears on time.
function useEditWindow(m: Message, mine: boolean): boolean {
  const [open, setOpen] = useState(() => mine && canStillEdit(m, Date.now()));
  useEffect(() => {
    if (!mine) return;
    const left = editClosesAt(m) - Date.now();
    setOpen(left > 0);
    if (left <= 0) return;
    const timer = window.setTimeout(() => setOpen(false), Math.min(left, 2 ** 31 - 1));
    return () => window.clearTimeout(timer);
  }, [m.ts, mine]);
  return open;
}

// Touch has no hover, so a message's actions open on a long press. A finger that moves is scrolling, and a press on
// a link, picture or button belongs to that.
const LONG_PRESS_MS = 450;
const MOVE_TOLERANCE = 10;
function useLongPress(open: () => void) {
  const press = useRef<{ timer: number; x: number; y: number } | null>(null);
  const cancel = () => {
    if (press.current) window.clearTimeout(press.current.timer);
    press.current = null;
  };
  useEffect(() => cancel, []);
  const own = (target: EventTarget) => !(target as Element).closest('a, button, input, textarea, select, video, audio, dialog, [role="dialog"]');
  return {
    onPointerDown: (e: PointerEvent) => {
      cancel();
      if (e.pointerType !== 'touch' || !e.isPrimary || !own(e.target)) return;
      press.current = { x: e.clientX, y: e.clientY, timer: window.setTimeout(() => { press.current = null; open(); }, LONG_PRESS_MS) };
    },
    onPointerMove: (e: PointerEvent) => {
      if (press.current && Math.hypot(e.clientX - press.current.x, e.clientY - press.current.y) > MOVE_TOLERANCE) cancel();
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    // Android opens its own menu for a long press; a mouse keeps the browser's.
    onContextMenu: (e: MouseEvent) => {
      if ((e.nativeEvent as globalThis.PointerEvent).pointerType === 'touch' && own(e.target)) e.preventDefault();
    },
  };
}

const fullTime = (ts: number) => new Date(ts).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
// A time alone reads as today, so an older reply gets its day.
const lastReply = (ts: number) => (new Date(ts).toDateString() === new Date().toDateString() ? timeLabel(ts) : new Date(ts).toLocaleString([], { month: 'short', day: 'numeric', ...clockOptions() }));

export function MessageRow({ m, compact, inThread }: { m: Message; compact: boolean; inThread?: boolean }) {
  const { snap, send, openThread, openPipelineItem, openDecision, openMessage, markUnread } = useRelayCtx();
  const [editing, setEditing] = useState(false);
  // Mentions read as names while editing and are saved as ids again.
  const [draft, setDraft] = useState<ReturnType<typeof decodeMentions>>({ text: '', mentions: [] });
  const [picker, setPicker] = useState(false);
  const pickerRef = useRef<HTMLDivElement>(null);
  useDismiss(pickerRef, picker, () => setPicker(false));
  // Menus of the toolbar open towards the side with room: below, unless the list ends too soon and there is more above.
  const [up, setUp] = useState(false);
  const side = (e: MouseEvent, height: number) => {
    const bar = e.currentTarget.getBoundingClientRect();
    const list = e.currentTarget.closest('.message-list, .panel-scroll')?.getBoundingClientRect() ?? { top: 0, bottom: window.innerHeight };
    setUp(list.bottom - bar.bottom < height && bar.top - list.top > list.bottom - bar.bottom);
  };
  const [more, setMore] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);
  useDismiss(moreRef, more, () => setMore(false));
  const [sheet, setSheet] = useState(false);
  const press = useLongPress(() => setSheet(true));
  // Subscribed here, so that a change in settings shows on the messages behind it.
  const { previews } = usePersonal();
  const [adding, setAdding] = useState(false);
  const [deciding, setDeciding] = useState(false);
  const [forwarding, setForwarding] = useState(false);
  const user = snap.users[m.userId];
  const mine = m.userId === snap.me;
  const canModerate = snap.myPermissions.includes('deleteMessages');
  // Pipelines this person can start an item in (the server checks again).
  const startable = () => {
    const me = actorFromSnapshot(snap);
    return snap.pipelines.pipelines.filter((p) => !p.archived && (me.manages || me.on(p.stages[0].team)));
  };
  const replies = inThread ? [] : snap.messages.filter((x) => x.threadId === m.id && !x.onlyYou);
  // Older than what this tab has loaded: some of its replies may be missing here, so the count is a minimum.
  const loadedFrom = snap.history[m.channelId]?.ts;
  const moreReplies = replies.length > 0 && loadedFrom !== undefined && m.ts < loadedFrom;
  const repliers = [...new Set(replies.map((x) => x.userId))].slice(0, 3);
  const saved = snap.saved.includes(m.id);
  const editOpen = useEditWindow(m, mine);
  const archived = !!snap.channels[m.channelId]?.archived;
  // The composer's up arrow asks for one's own last message; when editing ends by keyboard, writing goes on there.
  const editRef = useRef(() => {});
  const rowRef = useRef<HTMLDivElement>(null);
  const editable = mine && editOpen && !m.poll && !archived;
  useEffect(() => {
    if (!editable) return;
    const onAsk = (e: Event) => { const { detail } = e as CustomEvent<{ id: string; inThread: boolean }>; if (detail.id === m.id && detail.inThread === !!inThread) editRef.current(); };
    window.addEventListener(EDIT_MESSAGE, onAsk);
    return () => window.removeEventListener(EDIT_MESSAGE, onAsk);
  }, [editable, m.id, inThread]);
  const backToComposer = () => { const box = rowRef.current?.closest('.panel, .main')?.querySelector<HTMLTextAreaElement>('.composer textarea'); setTimeout(() => box?.focus(), 0); };
  const linked = linkedMessage(m.text, window.location.origin);
  const answered = m.inChannel && !inThread ? snap.messages.find((x) => x.id === m.threadId) : undefined;

  if (m.system) {
    return (
      <div className="msg system">
        <RichText text={m.text} users={snap.users} groups={snap.groups} />
        {m.onlyYou && <small className="only-you"> Only you can see this.</small>}
      </div>
    );
  }

  const edit = () => { setDraft(decodeMentions(m.text, snap.users, snap.groups)); setEditing(true); };
  editRef.current = edit;
  const save = () => {
    const typed = encodeMentions(draft.text, draft.mentions);
    const text = emojiPart.get()?.fillEmoji(typed, snap.emoji) ?? typed;
    if (!editOpen || (!text.trim() && !m.files?.length)) return false;
    if (text !== m.text) send({ t: 'edit', id: m.id, text });
    setEditing(false);
    return true;
  };
  const editKeys = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setEditing(false); backToComposer(); }
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (save()) backToComposer(); }
  };
  const copyText = async () => {
    try {
      await navigator.clipboard.writeText(decodeMentions(m.text, snap.users, snap.groups).text);
      toast('Message copied.');
    } catch (err) {
      toast(`Couldn't copy the message: ${(err as Error).message}`, 'error');
    }
  };
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(messageLink(window.location.origin, snap.workspace.id, m.id));
      toast('Link copied. Only people who can see this message can open it.');
    } catch (err) {
      toast(`Couldn't copy the link: ${(err as Error).message}`, 'error');
    }
  };
  // A link to a message in this text goes there without leaving the page.
  const followLink = (e: MouseEvent) => {
    const id = (e.target as Element).closest<HTMLElement>('a[data-message]')?.dataset.message;
    if (!id || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    openMessage(id);
  };
  // One list for the toolbar and the touch sheet, so neither can miss an action the other has.
  const actions: { id: string; label: string; icon: Parameters<typeof Icon>[0]['n']; fill?: boolean; danger?: boolean; touchOnly?: boolean; run: () => void }[] = [
    ...(inThread || archived ? [] : [{ id: 'reply', label: 'Reply in thread', icon: 'reply' as const, run: () => openThread(m.inChannel ? m.threadId! : m.id) }]),
    ...(m.poll || m.forwarded?.gone ? [] : [{ id: 'forward', label: 'Forward', icon: 'forward' as const, run: () => setForwarding(true) }]),
    { id: 'link', label: 'Copy link', icon: 'link', touchOnly: true, run: () => void copyLink() },
    ...(mine ? [] : [{ id: 'unread', label: 'Mark as unread', icon: 'unread' as const, touchOnly: true, run: () => markUnread(m) }]),
    ...(m.text ? [{ id: 'copy', label: 'Copy text', icon: 'copy' as const, touchOnly: true, run: () => void copyText() }] : []),
    ...(archived ? [] : [{ id: 'pin', label: m.pinned ? 'Unpin' : 'Pin', icon: 'pin' as const, run: () => send({ t: 'pin', id: m.id }) }]),
    { id: 'save', label: saved ? 'Unsave' : 'Save for later', icon: 'star', fill: saved, run: () => send({ t: 'save', id: m.id }) },
    ...(!m.pipelineItem && startable().length > 0 ? [{ id: 'pipeline', label: 'Add to a pipeline', icon: 'route' as const, run: () => setAdding(true) }] : []),
    ...(!m.decision && !m.pipelineItem ? [{ id: 'decision', label: 'Record decision', icon: 'gavel' as const, run: () => setDeciding(true) }] : []),
    ...(editable ? [{ id: 'edit', label: 'Edit', icon: 'pencil' as const, run: edit }] : []),
    ...(!mine
      ? [{
          id: 'flag', label: 'Flag for admin review', icon: 'flag' as const,
          run: async () => {
            const reason = await promptDialog({ title: 'Flag for admin review', label: 'Why are you flagging this message?', confirmLabel: 'Flag' });
            if (reason?.trim()) send({ t: 'flag', id: m.id, reason: reason.trim() });
          },
        }]
      : []),
    ...(mine || canModerate
      ? [{
          id: 'delete', label: 'Delete', icon: 'trash' as const, danger: true,
          run: () => {
            send({ t: 'delete', id: m.id });
            const n = replies.length;
            toast(n ? `Message and ${n} ${n === 1 ? 'reply' : 'replies'} deleted.` : 'Message deleted.', 'info', UNDO_SHOWN_MS, { label: 'Undo', onClick: () => send({ t: 'undelete', id: m.id }) });
          },
        }]
      : []),
  ];
  const react = (emoji: string) => send({ t: 'react', id: m.id, emoji });

  return (
    <div ref={rowRef} className={`msg ${compact ? 'compact' : ''} ${m.pinned ? 'pinned' : ''} ${Date.now() - m.ts < 8000 ? 'fresh' : ''}`} {...(editing ? {} : press)}>
      <div className="gutter">
        {compact ? <><time className="hover-time" dateTime={new Date(m.ts).toISOString()} title={fullTime(m.ts)}>{timeLabel(m.ts)}</time>{m.pinned && <span className="gutter-pin" title="Pinned"><Icon n="pin" size={12} /></span>}</> : <PersonButton user={user} quiet><Avatar user={user} /></PersonButton>}
      </div>
      <div className="body">
        {!compact && (
          <div className="meta">
            <PersonButton user={user}><strong>{user?.name ?? 'Unknown'}</strong></PersonButton>
            {user?.status.emoji && <span title={statusLine(user.status)}>{user.status.emoji}</span>}
            <time dateTime={new Date(m.ts).toISOString()} title={fullTime(m.ts)}>{timeLabel(m.ts)}</time>
            {m.id.startsWith('slack-') && <span className="badge" title="Came in with a Slack export">Slack</span>}
            {m.pinned && <span className="badge"><Icon n="pin" size={12} /> Pinned</span>}
          </div>
        )}
        {m.inChannel && !inThread && <div className="msg-context"><Icon n="reply" size={11} /> <button type="button" onClick={() => openThread(m.threadId!)}>Replied to {answered ? gistOf(answered, snap.users).slice(0, 80) || 'a file' : 'a thread'}</button></div>}
        {editing ? (
          <div className="edit-box">
            <textarea autoFocus value={draft.text} onFocus={(e) => e.currentTarget.setSelectionRange(draft.text.length, draft.text.length)} onChange={(e) => setDraft({ ...draft, text: e.target.value })} onKeyDown={editKeys} aria-label="Edit message" />
            {/* The draft stays so it can be copied into a new message; only saving is blocked. */}
            {!editOpen && <p className="edit-closed" role="status">Editing window closed</p>}
            <div>
              <span className="edit-hint" aria-hidden="true"><kbd>Esc</kbd> to cancel · <kbd>Enter</kbd> to save</span>
              <button className="ghost-btn" onClick={() => setEditing(false)}>Cancel</button>
              <button className="send-btn" disabled={!editOpen || (!draft.text.trim() && !m.files?.length)} onClick={save}>Save</button>
            </div>
          </div>
        ) : (m.text || m.edited) && (
          <div className="text" onClick={followLink}>
            <RichText text={m.text} users={snap.users} groups={snap.groups} copy />
            {/* Next to the text rather than in the name row, so grouped (compact) rows show it too. */}
            {m.edited && <span className="edited" title={editedTitle(m, fullTime)}>(edited)</span>}
          </div>
        )}
        {m.forwarded && <ForwardedMessage f={m.forwarded} />}
        {m.poll && <PollCard m={m} />}
        {linked && linked !== m.id && <LinkedMessage id={linked} />}
        {m.files?.map((f, i) => {
          const src = safeUrl(f.url ?? f.dataUrl);
          return f.type.startsWith('image/') ? (
            <a key={i} href={src} target="_blank" rel="noopener noreferrer"><img className="attach-img" src={src} alt={f.name} loading="lazy" decoding="async" /></a>
          ) : f.type.startsWith('video/') ? (
            <video key={i} className="attach-img" src={src} controls />
          ) : f.type.startsWith('audio/') ? (
            <audio key={i} className="attach-audio" src={src} controls />
          ) : (
            <div key={i} className="attach-row">
              <a className="attach-file" href={src} download={f.name} target="_blank" rel="noopener noreferrer">
                <Icon n="file" /> <span className="attach-name" title={f.name}>{f.name}</span> <small>{fileSize(f.size)}</small>
              </a>
              <button className="ghost-btn" title="Summarize this file" onClick={() => send({ t: 'fileSummary', id: m.id, index: i })}><Icon n="sparkles" /> Summarize</button>
            </div>
          );
        })}
        {m.preview && previews && (
          <a className="link-card" href={safeUrl(m.preview.url)} target="_blank" rel="noopener noreferrer">
            <div>
              <small>{m.preview.site}</small>
              <strong>{m.preview.title}</strong>
              {m.preview.description && <p>{m.preview.description}</p>}
            </div>
            {pictures.src(m.preview.image) && <img src={pictures.src(m.preview.image)} alt="" loading="lazy" decoding="async" />}
          </a>
        )}
        {/* Only when you can see the item: an updates channel may have people outside the pipeline's teams. */}
        {m.pipelineItem && snap.pipelines.items.some((i) => i.id === m.pipelineItem) && (
          <div className="attach-row">
            <button className="ghost-btn" onClick={() => openPipelineItem(m.pipelineItem!)}><Icon n="route" /> Open in Pipelines</button>
          </div>
        )}
        {m.decision && (snap.decisions ?? []).some((d) => d.id === m.decision) && (
          <div className="attach-row">
            <button className="ghost-btn" onClick={() => openDecision(m.decision!)}><Icon n="gavel" /> Open in Decisions</button>
          </div>
        )}
        {Object.keys(m.reactions).length > 0 && (
          <div className="reactions">
            {Object.entries(m.reactions).map(([emoji, ids]) => (
              <button
                key={emoji}
                className={ids.includes(snap.me) ? 'mine' : ''}
                aria-pressed={ids.includes(snap.me)}
                aria-label={`${emoji} ${ids.length}: ${ids.map((id) => snap.users[id]?.name ?? 'Someone').join(', ')}`}
                title={ids.map((id) => snap.users[id]?.name).join(', ')}
                onClick={() => react(emoji)}
              >
                <Emoji value={emoji} /> {ids.length}
              </button>
            ))}
          </div>
        )}
        {replies.length > 0 && (
          <button className="thread-link" onClick={() => openThread(m.id)}>
            <span className="thread-avatars" aria-hidden>
              {repliers.map((id) => <Avatar key={id} user={snap.users[id]} size={18} />)}
            </span>
            {replies.length}{moreReplies ? '+' : ''} {replies.length === 1 && !moreReplies ? 'reply' : 'replies'}
            <span> · last {lastReply(replies[replies.length - 1].ts)}</span>
          </button>
        )}
      </div>
      {!editing && <div className="actions">
        {!archived && <button title="React" aria-label="React" aria-expanded={picker} onClick={(e) => { side(e, 390); setPicker(!picker); }}><Icon n="smile" /></button>}
        {actions.filter((a) => !a.touchOnly).map((a) => <button key={a.id} title={a.label} aria-label={a.label} onClick={a.run}><Icon n={a.icon} fill={a.fill} /></button>)}
        <button title="More actions" aria-label="More actions" aria-haspopup="menu" aria-expanded={more} onClick={(e) => { side(e, 110); setMore(!more); }}><Icon n="more" /></button>
        {more && (
          <div className={`popover msg-more-pop ${up ? 'up' : ''}`} role="menu" ref={moreRef}>
            {actions.filter((a) => a.touchOnly).map((a) => <button key={a.id} role="menuitem" onClick={() => { setMore(false); a.run(); }}><Icon n={a.icon} /> {a.label}</button>)}
          </div>
        )}
        {picker && (
          <div className={`popover emoji-full-pop ${up ? 'up' : ''}`} role="group" aria-label="Reactions" ref={pickerRef}>
            <EmojiPicker onPick={(e) => { react(e); setPicker(false); }} />
          </div>
        )}
      </div>}
      {/* On touch the toolbar is gone and a long press opens the sheet; this is the same for a screen reader or a keyboard. */}
      <button className="msg-more" onClick={() => setSheet(true)}>Message actions</button>
      {sheet && (
        <MessageSheet
          who={user?.name ?? 'Unknown'}
          text={gistOf(m, snap.users)}
          actions={actions}
          onReact={archived ? undefined : react}
          onClose={() => setSheet(false)}
        />
      )}
      {forwarding && <ForwardDialog message={m} onClose={() => setForwarding(false)} />}
      {adding && <AddToPipeline message={m} pipelines={startable()} onClose={() => setAdding(false)} />}
      {deciding && <RecordDecision message={m} onClose={() => setDeciding(false)} />}
    </div>
  );
}

// The press that opens the sheet is still down when it appears, and lifting the finger can count as a tap on whatever
// came up under it. So a tap counts only when its press began on the open sheet (a click by keyboard has detail 0).
function MessageSheet({ who, text, actions, onReact, onClose }: {
  who: string;
  text: string;
  actions: { id: string; label: string; icon: Parameters<typeof Icon>[0]['n']; fill?: boolean; danger?: boolean; run: () => void }[];
  onReact?: (emoji: string) => void;
  onClose: () => void;
}) {
  const [all, setAll] = useState(false);
  const pressed = useRef(false);
  const pick = (run: () => void) => () => { onClose(); run(); };
  return (
    // Escape closes the sheet only: stopped here, it doesn't reach the shortcut that closes the panel behind it.
    <div
      onPointerDownCapture={() => { pressed.current = true; }}
      onClickCapture={(e) => { if (!pressed.current && e.detail !== 0) { e.preventDefault(); e.stopPropagation(); } }}
      onKeyDown={(e) => { if (e.key === 'Escape') e.stopPropagation(); }}
    >
      <BottomSheet isOpen onOpenChange={(open) => { if (!open) onClose(); }} label="Message actions" height="hug" padding={0}>
        <div className="msg-sheet">
          <p className="msg-sheet-of"><b>{who}</b> {text || 'Shared a file'}</p>
          {onReact && (all ? <EmojiPicker onPick={(e) => pick(() => onReact(e))()} /> : (
            <div className="msg-sheet-emoji" role="group" aria-label="React">
              {EMOJI.slice(0, 11).map((e) => <button key={e} aria-label={`React with ${e}`} onClick={pick(() => onReact(e))}>{e}</button>)}
              <button aria-label="More emoji" onClick={() => setAll(true)}><Icon n="plus" size={18} /></button>
            </div>
          ))}
          <div className="msg-sheet-list" hidden={all}>
            {actions.map((a) => <button key={a.id} className={a.danger ? 'danger' : ''} onClick={pick(a.run)}><Icon n={a.icon} size={18} fill={a.fill} /> {a.label}</button>)}
          </div>
        </div>
      </BottomSheet>
    </div>
  );
}

export function MessageList({ messages, inThread, jumpTo, onOlder, lastReadAtOpen, newestAtOpen, onReadingBack, sameDayAs }: {
  messages: Message[];
  inThread?: boolean;
  // A message to bring into view and point at; a new object each time someone asks.
  jumpTo?: { id: string } | null;
  onOlder?: () => void;
  // Told when the reader starts scrolling back through older messages (true) and when they're at the newest again.
  onReadingBack?: (back: boolean) => void;
  // What was unread when the channel opened; threads pass neither (no divider).
  lastReadAtOpen?: number;
  newestAtOpen?: number;
  // A thread's first replies need no date when they are from the day of the message above them.
  sameDayAs?: number;
}) {
  const { snap } = useRelayCtx();
  const rows = useMemo(
    () => buildRows(messages, inThread ? 0 : lastReadAtOpen ?? 0, snap.me, newestAtOpen),
    [messages, inThread, lastReadAtOpen, newestAtOpen, snap.me],
  );
  // A thread is short and scrolls with its panel, so it is drawn whole.
  if (inThread) return <ThreadList rows={rows[0]?.kind === 'day' && sameDayAs !== undefined && dayLabel(rows[0].ts) === dayLabel(sameDayAs) ? rows.slice(1) : rows} last={messages[messages.length - 1]?.id} />;
  return <VirtualList rows={rows} messages={messages} onOlder={onOlder} onReadingBack={onReadingBack} jumpTo={jumpTo} />;
}

// Opens at the newest reply and brings each new reply into view, popping it in.
function ThreadList({ rows, last }: { rows: Row[]; last?: string }) {
  const endRef = useRef<HTMLDivElement>(null);
  const opened = useRef(false);
  useEffect(() => {
    const end = endRef.current;
    if (!end) return;
    const arrived = opened.current;
    opened.current = true;
    end.scrollIntoView({ block: 'end', behavior: arrived && !reducedMotion() ? 'smooth' : 'auto' });
    if (!arrived || reducedMotion()) return;
    const row = end.previousElementSibling;
    if (!row) return;
    const tween = gsap.fromTo(row, { y: 24, opacity: 0, scale: 0.98 }, { y: 0, opacity: 1, scale: 1, duration: 0.5, ease: 'back.out(1.6)', clearProps: 'transform,opacity' });
    return () => { tween.kill(); };
  }, [last]);
  return (
    <div className="message-list">
      {rows.map((row) => <RowView key={row.key} row={row} inThread />)}
      <div ref={endRef} />
    </div>
  );
}

function RowView({ row, inThread }: { row: Row; inThread?: boolean }) {
  if (row.kind === 'day') return <div className="day-divider"><span>{dayLabel(row.ts)}</span></div>;
  if (row.kind === 'unread') return <div className="unread-divider" role="separator"><span>New messages</span></div>;
  return <MessageRow m={row.m} compact={row.compact} inThread={inThread} />;
}

const NEAR_BOTTOM = 120;
const reducedMotion = calm;

function VirtualList({ rows, messages, onOlder, onReadingBack, jumpTo }: { rows: Row[]; messages: Message[]; onOlder?: () => void; onReadingBack?: (back: boolean) => void; jumpTo?: { id: string } | null }) {
  const { snap } = useRelayCtx();
  const listRef = useRef<HTMLDivElement>(null);
  // Our own scroll-to-end passes through the top of the list; only the reader's scrolling should load more.
  const autoScrollUntil = useRef(0);
  const nearBottom = useRef(true);
  // The way back down: offered once the newest message is more than a screen away, and says so when one arrived.
  const [jump, setJump] = useState<'' | 'back' | 'new'>('');
  // Reading back starts with the reader's own scroll upwards and ends near the newest message, so the list growing
  // or shrinking (as the tab bar steps aside or returns) can't flip it back and forth.
  const lastTop = useRef(0);
  // Keyed by message id, so measured heights survive older pages arriving above. A stable function,
  // since the virtualiser recomputes every row's position whenever it changes.
  const getItemKey = useCallback((i: number) => rows[i].key, [rows]);
  const v = useVirtualizer({
    count: rows.length,
    getScrollElement: () => listRef.current,
    estimateSize: () => 56,
    overscan: 12,
    paddingStart: 8,
    paddingEnd: 12,
    getItemKey,
  });
  const toEnd = () => {
    if (!rows.length) return;
    autoScrollUntil.current = Date.now() + 1000;
    v.scrollToEnd();
  };

  const first = messages[0]?.id;
  const last = messages[messages.length - 1]?.id;
  const prev = useRef<{ first?: string; last?: string; height: number } | null>(null);
  const popIn = useRef(false);
  // A remount (React's strict-mode double mount in development) lets the virtualiser restore its own
  // scroll offset, so the next pass treats it as a first render and goes back to the latest message.
  useLayoutEffect(() => () => { prev.current = null; }, []);
  useLayoutEffect(() => {
    const el = listRef.current;
    const was = prev.current;
    prev.current = { first, last, height: el?.scrollHeight ?? 0 };
    if (!el) return;
    if (!was || (first !== was.first && last !== was.last)) {
      // First render or another channel: start at the latest message.
      nearBottom.current = true;
      setJump('');
      toEnd();
    } else if (last !== was.last) {
      // A new message: follow it when the reader is at the bottom (or wrote it), else offer the pill.
      const lastMsg = messages[messages.length - 1];
      if (nearBottom.current || lastMsg?.userId === snap.me) {
        toEnd();
        popIn.current = true;
      } else setJump('new');
    } else if (was.first && first !== was.first) {
      // Older messages were added above: keep what the reader was looking at where it was.
      el.scrollTop += el.scrollHeight - was.height;
    } else if (nearBottom.current && el.scrollHeight > was.height) {
      // A row near the end grew (a reply count, a link preview): stay at the bottom.
      el.scrollTop = el.scrollHeight;
    }
    // A page that doesn't fill the pane can't be scrolled, so ask for the next one right away.
    // Skipped while the pane is collapsed (mid-animation, hidden), or it would pull in everything.
    if (onOlder && el.clientHeight > 100 && el.scrollHeight <= el.clientHeight) onOlder();
  });

  // Runs after the layout pass above, which starts a channel at its newest message. Rows are measured as they come
  // into view, so the first jump lands near and the next ones on it.
  useEffect(() => {
    if (!jumpTo) return;
    const at = rows.findIndex((r) => r.key === jumpTo.id);
    if (at < 0) return;
    nearBottom.current = false;
    const go = () => { autoScrollUntil.current = Date.now() + 1000; v.scrollToIndex(at, { align: 'center' }); };
    const timers = [0, 60, 200].map((ms) => window.setTimeout(go, ms));
    const mark = window.setTimeout(() => {
      const el = listRef.current?.querySelector(`[data-index="${at}"] > .msg`);
      el?.classList.add('jumped');
      window.setTimeout(() => el?.classList.remove('jumped'), 2600);
      setJump((j) => j || 'back');
    }, 260);
    return () => { timers.forEach(window.clearTimeout); window.clearTimeout(mark); };
  }, [jumpTo]);

  // The composer growing (a longer draft, attached files) takes room from the list; at the newest message, stay there.
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const sized = new ResizeObserver(() => { if (nearBottom.current) el.scrollTop = el.scrollHeight; });
    sized.observe(el);
    return () => sized.disconnect();
  }, []);

  // A message that just arrived pops in; the initial render is handled by the channel-switch stagger.
  useEffect(() => {
    if (!popIn.current) return;
    popIn.current = false;
    if (reducedMotion()) return;
    const row = listRef.current?.querySelector(`[data-index="${rows.length - 1}"] > *`);
    if (row) gsap.fromTo(row, { y: 24, opacity: 0, scale: 0.98 }, { y: 0, opacity: 1, scale: 1, duration: 0.5, ease: 'back.out(1.6)', clearProps: 'transform,opacity' });
  }, [last]);

  const onScroll = (e: UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    nearBottom.current = distance < NEAR_BOTTOM;
    // Not during our own scroll to the end, which passes through the distance that offers the pill.
    if (nearBottom.current) setJump('');
    else if (distance > el.clientHeight && Date.now() > autoScrollUntil.current) setJump((j) => j || 'back');
    else if (distance <= el.clientHeight) setJump((j) => (j === 'back' ? '' : j));
    const up = el.scrollTop < lastTop.current;
    lastTop.current = el.scrollTop;
    if (nearBottom.current) onReadingBack?.(false);
    else if (up && Date.now() > autoScrollUntil.current) onReadingBack?.(true);
    if (onOlder && el.scrollTop < 120 && Date.now() > autoScrollUntil.current) onOlder();
  };

  return (
    <div className="message-wrap">
      <div
        className="message-list virtual"
        ref={listRef}
        // The browser's own scroll anchoring would double the compensation done above.
        style={{ overflowAnchor: 'none' }}
        onScroll={onScroll}
      >
        <div className="vlist" style={{ height: v.getTotalSize() }}>
          {v.getVirtualItems().map((item) => (
            <div key={item.key} className="vrow" data-index={item.index} ref={v.measureElement} style={{ transform: `translateY(${item.start}px)` }}>
              <RowView row={rows[item.index]} />
            </div>
          ))}
        </div>
      </div>
      {jump && (
        <button className={`jump-latest ${jump}`} onClick={() => { setJump(''); toEnd(); }}>
          {jump === 'new' ? 'New messages' : 'Jump to latest'} <span aria-hidden>↓</span>
        </button>
      )}
    </div>
  );
}
