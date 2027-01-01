import { usePersonal } from '../personal.ts';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ClipboardEvent, KeyboardEvent } from 'react';
import type { FileAttachment } from '../types.ts';
import { useRelayCtx } from '../ctx.ts';
import { Emoji, fileSize } from '../format.tsx';
import { callOutIn, CONFIRM_FROM } from '../callouts.ts';
import { canStillEdit, EDIT_MESSAGE } from '../editWindow.ts';
import { EmojiPicker, PollDialog } from '../views.tsx';
import { emoji as emojiPart } from '../loads.ts';
import { emojiName } from '../customEmoji.ts';
import { canPost } from '../premium.ts';
import { applyPick, inOpenCode, menuQuery, slashMatches, unknownCommand } from '../composerMenu.ts';
import { addMention, encodeMentions, type Mention } from '../mentions.ts';
import { useDismiss } from '../dismiss.ts';
import { Avatar } from './Avatar.tsx';
import { Icon } from './Icon.tsx';
import { useFileDrop } from '../dnd.ts';
import { onDraftReplaced, readDraft, saveDraft } from '../unsent.ts';
import { CLIP_AUDIO_BITS, SCREEN_VIDEO_BITS, baseType, clipClock, clipName, clipStopReason, pickClipType } from '../clip.ts';
import { personLabel } from '../sidebar.ts';
import '../dnd.css';

const MAX_FILE = 4 * 1024 * 1024;
// All files of one message travel together, and the server drops a connection that sends more than 12 MB at once.
const MAX_TOTAL = 8 * 1024 * 1024;
// The server cuts longer messages.
const MAX_TEXT = 8000;
const MAX_FILES = 5;
// Taller than one line of the field (38 px with its padding), shorter than two (about 57 px).
const ONE_LINE_MAX_PX = 46;

function readBlob(blob: Blob, name: string): Promise<FileAttachment> {
  return readFile(new File([blob], name, { type: blob.type }));
}

function readFile(file: File): Promise<FileAttachment> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ name: file.name, type: file.type, size: file.size, dataUrl: String(reader.result) });
    reader.onerror = () => reject(reader.error ?? new Error('read failed'));
    reader.readAsDataURL(file);
  });
}

// The workspace's own emoji first, then the standard ones (once their list is here).
function emojiMatches(query: string, own: { name: string }[]): { name: string; value: string }[] {
  const q = emojiName(query);
  return [
    ...own.filter((e) => e.name.includes(q)).map((e) => ({ name: e.name, value: `:${e.name}:` })),
    ...(emojiPart.get()?.findEmoji(query, 8) ?? []).map((e) => ({ name: e.name, value: e.char })),
  ].slice(0, 8);
}

export function Composer({
  channelId,
  threadId,
  placeholder,
  onSchedule,
  autoFocus,
}: {
  channelId: string;
  threadId?: string;
  placeholder: string;
  // Opens the time picker. `done` empties the composer, and runs only once the message is scheduled.
  onSchedule?: (text: string, done: () => void) => void;
  autoFocus?: boolean;
}) {
  const { snap, send, online } = useRelayCtx();
  // Each channel and thread has its own draft, so text meant for one is never sent to another.
  const ws = snap.workspace.id;
  const [text, setText] = useState(() => readDraft(ws, channelId, threadId).text);
  const [files, setFiles] = useState<FileAttachment[]>(() => readDraft(ws, channelId, threadId).files);
  const [mentions, setMentions] = useState<Mention[]>(() => readDraft(ws, channelId, threadId).mentions ?? []);
  // Texts that came from the Drafts page or another tab. They are saved already, and saving one again could undo the
  // next key pressed over there.
  const echo = useRef(new Set<string>());
  useEffect(() => {
    if (echo.current.has(text) && (!files.length || files === readDraft(ws, channelId, threadId).files)) return;
    saveDraft(ws, channelId, threadId, { text, files, mentions });
  }, [ws, channelId, threadId, text, files, mentions]);
  useEffect(() => onDraftReplaced(ws, channelId, threadId, (d) => { echo.current.add(d.text); setText(d.text); setFiles(d.files); setMentions(d.mentions ?? []); }), [ws, channelId, threadId]);
  const [picker, setPicker] = useState(false);
  const pickerRef = useRef<HTMLDivElement>(null);
  useDismiss(pickerRef, picker, () => setPicker(false));
  const [fileError, setFileError] = useState(() => {
    const lost = readDraft(ws, channelId, threadId).lost;
    return lost?.length ? `Attachments aren’t kept when Relay reloads. Attach again: ${lost.join(', ')}.` : '';
  });
  // The question the poll form starts with; null while it is closed.
  const [polling, setPolling] = useState<string | null>(null);
  const [alsoChannel, setAlsoChannel] = useState(false);
  // Waiting for a second press before everyone in a big channel is called.
  const [asking, setAsking] = useState(false);
  const ch = snap.channels[channelId];
  const others = (ch?.members ?? []).filter((id) => id !== snap.me && !snap.users[id]?.bot && !snap.users[id]?.inactive);
  const mayCall = !threadId && ch?.kind !== 'dm' && snap.myPermissions.includes('mentionAll');
  const [recording, setRecording] = useState<null | 'audio' | 'screen'>(null);
  const [elapsed, setElapsed] = useState(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const lastTyping = useRef(0);
  const ref = useRef<HTMLTextAreaElement>(null);

  // Grows with what is typed, up to the CSS max-height, for browsers without `field-sizing: content`.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || CSS.supports?.('field-sizing', 'content')) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [text]);

  // A one-line draft keeps the buttons on its own row (UI audit S4); once it wraps they move below it and stay
  // there until the draft is empty, so the field doesn't jump back and forth as it widens and narrows.
  const [stacked, setStacked] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!text) setStacked(false);
    else if (!stacked && el && (text.includes('\n') || el.scrollHeight > ONE_LINE_MAX_PX)) setStacked(true);
  }, [text, stacked]);

  // Where typing happens, so a mention, command or emoji lands at the caret and not at the end.
  const [caret, setCaret] = useState(text.length);
  const placeCaret = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (placeCaret.current === null) return;
    ref.current?.focus();
    ref.current?.setSelectionRange(placeCaret.current, placeCaret.current);
    placeCaret.current = null;
  });
  const put = (next: { text: string; caret: number }) => {
    placeCaret.current = next.caret;
    setText(next.text);
    setCaret(next.caret);
  };
  const insert = (what: string) => {
    const el = ref.current;
    const [from, to] = el ? [el.selectionStart, el.selectionEnd] : [text.length, text.length];
    put({ text: text.slice(0, from) + what + text.slice(to), caret: from + what.length });
  };

  const query = menuQuery(text, caret);
  // Escape hides the list for the word being typed; the next "@" or "/" opens it again.
  const [hidden, setHidden] = useState<number | null>(null);
  useEffect(() => { if (!query) setHidden(null); }, [!query]);
  const pickMention = (label: string, token: string) => {
    if (!query) return;
    const added = addMention(mentions, { label, token });
    setMentions(added.list);
    put(applyPick(text, query.from, caret, added.text));
  };
  const [focused, setFocused] = useState(false);
  const options = !query || !focused || hidden === query.from
    ? []
    : query.kind === 'slash'
      ? slashMatches(query.query).map((c) => ({ key: c.name, userId: '', label: `/${c.name}`, note: c.args, help: c.help as string, pick: () => put(applyPick(text, 0, caret, `/${c.name}`)) }))
      : query.kind === 'emoji' ? emojiMatches(query.query, snap.emoji ?? []).map((e) => ({ key: e.name, userId: '', label: `:${e.name}:`, note: '', help: '', mark: e.value, pick: () => put(applyPick(text, query.from, caret, e.value)) }))
      : [
          ...(mayCall ? ([['channel', `Everyone in the channel (${others.length})`], ['here', `Everyone online now (${others.filter((id) => snap.online.includes(id)).length})`]] as const) : [])
            .filter(([word]) => word.startsWith(query.query))
            .map(([word, help]) => ({ key: `!${word}`, userId: '', label: `@${word}`, note: '', help, pick: () => pickMention(`@${word}`, `<!${word}>`) })),
          ...snap.groups
            .filter((g) => g.handle.includes(query.query))
            .map((g) => ({ key: g.id, userId: '', label: `@${g.handle}`, note: '', help: g.members.length === 1 ? '1 person' : `${g.members.length} people`, pick: () => pickMention(`@${g.handle}`, `<!g:${g.id}>`) })),
          ...Object.values(snap.users)
            .filter((u) => !u.inactive && (u.name.toLowerCase().includes(query.query) || !!u.handle?.includes(query.query)))
            .map((u) => ({ key: u.id, userId: u.id, label: personLabel(u, snap.users), note: '', help: u.title ?? '', pick: () => pickMention(`@${personLabel(u, snap.users)}`, `<@${u.id}>`) })),
        ].slice(0, 8);
  // The emoji list comes on its own; have it ready once someone types a colon.
  useEffect(() => { if (query?.kind === 'emoji') void emojiPart.load(); }, [query?.kind]);
  const [chosen, setChosen] = useState(0);
  useEffect(() => setChosen(0), [query?.kind, query?.query]);
  const at = Math.min(chosen, options.length - 1);
  const listId = `composer-menu-${threadId ?? channelId}`;

  const { enterSends } = usePersonal();
  // The up arrow in an empty composer opens this person's last message here for editing, while it still can be.
  const editLast = (): boolean => {
    const mine = snap.messages.findLast((m) => m.channelId === channelId && m.userId === snap.me && !m.poll && (threadId ? m.threadId === threadId : !m.threadId || !!m.inChannel));
    if (!mine || !canStillEdit(mine, Date.now())) return false;
    window.dispatchEvent(new CustomEvent(EDIT_MESSAGE, { detail: { id: mine.id, inThread: !!threadId } }));
    return true;
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // Still choosing a character in an input method: every key belongs to it.
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (options.length > 0) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        setChosen((at + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setHidden(query!.from);
        return;
      }
      // A command typed in full is sent by Enter, as it always was.
      const complete = query!.kind === 'slash' && options[at].key === query!.query;
      if ((e.key === 'Tab' && !e.shiftKey) || (e.key === 'Enter' && !e.shiftKey && !complete)) {
        e.preventDefault();
        options[at].pick();
        return;
      }
    }
    if (e.key === 'ArrowUp' && !text && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && editLast()) {
      e.preventDefault();
      return;
    }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey || (enterSends && !e.shiftKey && !inOpenCode(text, e.currentTarget.selectionStart)))) {
      e.preventDefault();
      submit();
    }
  };

  // Asks for the screen with sound first; some browsers refuse a request that includes audio, so it retries without.
  const captureScreen = async (): Promise<MediaStream> => {
    const video = { frameRate: { ideal: 15, max: 30 }, width: { max: 1920 }, height: { max: 1080 } };
    try {
      return await navigator.mediaDevices.getDisplayMedia({ video, audio: true });
    } catch (err) {
      if ((err as Error).name !== 'TypeError' && (err as Error).name !== 'NotSupportedError') throw err;
      return navigator.mediaDevices.getDisplayMedia({ video });
    }
  };

  const startClip = async (kind: 'audio' | 'screen') => {
    setFileError('');
    if (!navigator.mediaDevices || typeof MediaRecorder === 'undefined' || (kind === 'screen' && !navigator.mediaDevices.getDisplayMedia)) {
      setFileError(`This browser can't record ${kind === 'screen' ? 'the screen' : 'audio'}.`);
      return;
    }
    let stream: MediaStream;
    try {
      stream = kind === 'audio' ? await navigator.mediaDevices.getUserMedia({ audio: true }) : await captureScreen();
    } catch (err) {
      const e = err as Error;
      setFileError(e.name === 'NotAllowedError' ? 'Recording was cancelled or blocked by the browser.' : `Can't record: ${e.message}`);
      return;
    }
    const mimeType = pickClipType(kind, (t) => MediaRecorder.isTypeSupported(t));
    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(stream, {
        ...(mimeType ? { mimeType } : {}),
        audioBitsPerSecond: CLIP_AUDIO_BITS,
        ...(kind === 'screen' ? { videoBitsPerSecond: SCREEN_VIDEO_BITS } : {}),
      });
    } catch (err) {
      stream.getTracks().forEach((t) => t.stop());
      setFileError(`Can't record: ${(err as Error).message}`);
      return;
    }
    const chunks: Blob[] = [];
    let bytes = 0;
    let stoppedFor: '' | 'size' | 'time' = '';
    const began = Date.now();
    const tick = window.setInterval(() => {
      const seconds = (Date.now() - began) / 1000;
      setElapsed(seconds);
      const why = clipStopReason(bytes, seconds);
      if (why && recorder.state === 'recording') { stoppedFor = why; recorder.stop(); }
    }, 250);
    recorder.ondataavailable = (e) => {
      if (e.data.size === 0) return;
      chunks.push(e.data);
      bytes += e.data.size;
    };
    recorder.onstop = async () => {
      window.clearInterval(tick);
      stream.getTracks().forEach((t) => t.stop());
      recorderRef.current = null;
      setRecording(null);
      setElapsed(0);
      const type = baseType(recorder.mimeType || mimeType, kind);
      const blob = new Blob(chunks, { type });
      if (blob.size === 0) {
        setFileError('Nothing was recorded. Try again.');
        return;
      }
      if (blob.size > MAX_FILE) {
        setFileError('Clip is over 4 MB. Record a shorter one.');
        return;
      }
      const clip = await readBlob(blob, clipName(kind, type, Date.now()));
      setFiles((prev) => [...prev, clip].slice(0, MAX_FILES));
      if (stoppedFor) setFileError(stoppedFor === 'size' ? 'Recording stopped at the 4 MB clip limit. The clip is attached.' : 'Recording stopped at the 2-minute limit. The clip is attached.');
    };
    // Stopping screen share from the browser bar ends the clip too.
    stream.getVideoTracks()[0]?.addEventListener('ended', () => recorder.state === 'recording' && recorder.stop());
    recorderRef.current = recorder;
    // Chunks every second, so the size check above sees the clip grow.
    recorder.start(1000);
    setRecording(kind);
  };

  // A clip still recording when the composer goes away (channel switch) is stopped, so the camera light goes off.
  useEffect(() => () => { if (recorderRef.current?.state === 'recording') recorderRef.current.stop(); }, []);

  // The message as it is sent: names of people as ids, and :tada: as the emoji it names.
  const written = () => { const t = encodeMentions(text, mentions); return emojiPart.get()?.fillEmoji(t, snap.emoji) ?? t; };

  // Why the text can't go out right now, or an empty string.
  const problem = () => {
    if (!online) return 'Relay is reconnecting. Your message stays here; send it again in a moment.';
    const unknown = unknownCommand(text);
    if (unknown) return `There is no /${unknown} command. To send it as text, put a space in front.`;
    const length = encodeMentions(text, mentions).length;
    if (length > MAX_TEXT) return `Messages can have up to ${MAX_TEXT.toLocaleString()} characters. This one has ${length.toLocaleString()}.`;
    return '';
  };

  const submit = (sure = false) => {
    // Offline, the status line above the box already says so; the draft simply waits.
    if (!online || (!text.trim() && files.length === 0)) return;
    const why = problem();
    setFileError(why);
    if (why) return;
    const poll = /^\/poll(?:\s+([\s\S]*))?$/i.exec(text.trim());
    if (poll) { setPolling(poll[1] ?? ''); setText(''); return; }
    const out = written();
    if (!sure && callOutIn(out) && others.length >= CONFIRM_FROM) { setAsking(true); return; }
    setAsking(false);
    send({ t: 'send', channelId, text: out, threadId, files: files.length ? files : undefined, ...(threadId && alsoChannel ? { alsoChannel: true } : {}) });
    setAlsoChannel(false);
    setText('');
    setFiles([]);
    setMentions([]);
  };

  const onChange = (value: string) => {
    echo.current.clear();
    setText(value);
    setAsking(false);
    const now = Date.now();
    if (now - lastTyping.current > 2000 && value.trim()) {
      lastTyping.current = now;
      send({ t: 'typing', channelId });
    }
  };

  // The server refuses files from a role without "Upload files"; say so here instead of losing them on send.
  const canUpload = snap?.myPermissions.includes('uploadFiles') ?? true;
  const addFiles = async (list: FileList | File[] | null) => {
    if (!list) return;
    if (!canUpload) {
      setFileError('Your role in this workspace can’t upload files.');
      return;
    }
    setFileError('');
    const accepted: FileAttachment[] = [];
    let total = files.reduce((n, f) => n + f.size, 0);
    for (const f of Array.from(list)) {
      if (files.length + accepted.length >= MAX_FILES) {
        setFileError(`One message can carry ${MAX_FILES} files. Send the rest in another one.`);
        break;
      }
      if (f.size > MAX_FILE) {
        setFileError(`${f.name} is over 4 MB`);
        continue;
      }
      if (total + f.size > MAX_TOTAL) {
        setFileError('One message can carry 8 MB of files. Send the rest in another one.');
        continue;
      }
      total += f.size;
      accepted.push(await readFile(f));
    }
    setFiles((prev) => [...prev, ...accepted].slice(0, MAX_FILES));
  };

  // Drop files anywhere on the composer, or paste a screenshot into the box, to attach them.
  const drop = useFileDrop((list) => void addFiles(list));
  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    if (e.clipboardData.files.length === 0) return;
    e.preventDefault();
    void addFiles(e.clipboardData.files);
  };

  return (
    <div className={`composer ${drop.active ? 'drop-glow' : ''}`} {...drop.props}>
      {drop.active && <div className="composer-drop" aria-hidden="true">Drop to attach (up to 5 files, 4 MB each, 8 MB together)</div>}
      {options.length > 0 && (
        <div className="popover mention-pop" id={listId} role="listbox" aria-label={query!.kind === 'slash' ? 'Commands' : query!.kind === 'emoji' ? 'Emoji' : 'People and groups'}>
          {options.map((x, i) => (
            <button
              key={x.key}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === at}
              tabIndex={-1}
              className={i === at ? 'on' : ''}
              onMouseEnter={() => setChosen(i)}
              // The field keeps focus, so the caret is still where the pick goes.
              onMouseDown={(e) => e.preventDefault()}
              onClick={x.pick}
            >
              {x.userId && <Avatar user={snap.users[x.userId]} size={20} />}
              {'mark' in x && typeof x.mark === 'string' && <Emoji value={x.mark} />}
              <b>{x.label}</b>
              {x.note && <span className="pop-args">{x.note}</span>}
              <small>{x.help}</small>
            </button>
          ))}
        </div>
      )}
      {files.length > 0 && (
        <ul className="file-chips" role="list" aria-label="Attached files">
          {files.map((f, i) => (
            <li key={i} className="chip file-chip">
              {f.type.startsWith('image/') && f.dataUrl ? <img src={f.dataUrl} alt="" /> : <Icon n="file" size={16} />}
              <span className="file-chip-name" title={f.name}>{f.name}</span>
              <small>{fileSize(f.size)}</small>
              <button aria-label={`Remove ${f.name}`} title="Remove" onClick={() => setFiles(files.filter((_, j) => j !== i))}>×</button>
            </li>
          ))}
        </ul>
      )}
      {!online && (
        <div className="composer-status" role="status">
          <span className="clip-dot" aria-hidden="true" /> Reconnecting to Relay… Your draft stays here and you can send it once you're back.
        </div>
      )}
      {fileError && (
        <div className="composer-error" role="alert">
          <span>{fileError}</span>
          <button className="icon-btn" aria-label="Dismiss" onClick={() => setFileError('')}>×</button>
        </div>
      )}
      {asking && (
        <div className="composer-status call-out-ask" role="alert">
          <span>This will notify {callOutIn(encodeMentions(text, mentions)) === 'here' ? 'everyone online' : `${others.length} people`} in #{ch?.name}.</span>
          <button className="ghost-btn" onClick={() => { setAsking(false); ref.current?.focus(); }}>Keep editing</button>
          <button className="send-btn" autoFocus onClick={() => submit(true)}>Send anyway</button>
        </div>
      )}
      {threadId && ch && ch.kind !== 'dm' && canPost(ch, snap.users[snap.me]) && <label className="also-channel"><input type="checkbox" checked={alsoChannel} onChange={(e) => setAlsoChannel(e.target.checked)} /> Also send to #{ch.name}</label>}
      <div className={`composer-box ${stacked || threadId ? 'stacked' : ''} ${!text && !files.length && !recording && !picker ? 'idle' : ''}`}>
        <textarea
          ref={ref}
          rows={1}
          value={text}
          placeholder={placeholder}
          aria-label={placeholder}
          aria-keyshortcuts="Enter Shift+Enter"
          aria-autocomplete="list"
          aria-controls={options.length > 0 ? listId : undefined}
          aria-activedescendant={options.length > 0 ? `${listId}-${at}` : undefined}
          autoFocus={autoFocus}
          onChange={(e) => { setCaret(e.target.selectionStart); onChange(e.target.value); }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onPaste={onPaste}
          onKeyDown={onKeyDown}
        />
        <div className="composer-actions">
          {canUpload && (
            // The input is only hidden from sight, so the keyboard reaches it.
            <label className="icon-btn attach-btn" title="Attach files (up to 5, 4 MB each)">
              <Icon n="plus" size={15} />
              <input type="file" multiple className="sr-only" aria-label="Attach files" onChange={(e) => { void addFiles(e.target.files); e.target.value = ''; }} />
            </label>
          )}
          <button className="icon-btn" title="Emoji" aria-label="Emoji" aria-expanded={picker} onClick={() => setPicker(!picker)}><Icon n="smile" /></button>
          {!threadId && <button className="icon-btn" title="Create a poll" aria-label="Create a poll" onClick={() => setPolling('')}><Icon n="poll" /></button>}
          <button className="icon-btn" title="Mention someone" aria-label="Mention someone" onClick={() => insert(/(^|\s)$/.test(text.slice(0, ref.current?.selectionStart)) ? '@' : ' @')}><Icon n="at" /></button>
          {recording ? (
            <span className="clip-live" role="status" aria-live="off">
              <span className="clip-dot" aria-hidden="true" />
              <time aria-label="Recording time">{clipClock(elapsed)}</time>
              <button className="ghost-btn danger" onClick={() => recorderRef.current?.stop()}><Icon n="stop" /> Stop {recording} clip</button>
            </span>
          ) : canUpload && (
            <>
              <button className="icon-btn" title="Record audio clip" aria-label="Record audio clip" onClick={() => void startClip('audio')}><Icon n="mic" /></button>
              {/* Phone browsers can't share a screen, so they don't offer it. */}
              {navigator.mediaDevices && 'getDisplayMedia' in navigator.mediaDevices && <button className="icon-btn" title="Record screen clip" aria-label="Record screen clip" onClick={() => void startClip('screen')}><Icon n="video" /></button>}
            </>
          )}
          <span className="spacer" />
          <span className="composer-hint" aria-hidden="true">{enterSends ? <><kbd>Enter</kbd> to send · <kbd>Shift</kbd>+<kbd>Enter</kbd></> : <><kbd>Ctrl</kbd>+<kbd>Enter</kbd> to send · <kbd>Enter</kbd></>} new line</span>
          {onSchedule && (
            <button className="ghost-btn" aria-label="Schedule" title="Schedule" disabled={!text.trim()} onClick={() => { const why = problem(); setFileError(why); if (!why) onSchedule(written(), () => { setText(''); setMentions([]); }); }}>
              <Icon n="clock" /> <span className="btn-label">Schedule</span>
            </button>
          )}
          <button className="send-btn" aria-label="Send" disabled={!online || (!text.trim() && files.length === 0)} title={online ? 'Send (Enter)' : 'Reconnecting…'} onClick={() => submit()}>
            <span className="btn-label">Send</span> <Icon n="send" />
          </button>
        </div>
        {picker && (
          <div className="popover emoji-full-pop" role="group" aria-label="Emoji" ref={pickerRef}>
            <EmojiPicker onPick={(e) => { insert(e); setPicker(false); }} />
          </div>
        )}
      </div>
      {polling !== null && <PollDialog channelId={channelId} threadId={threadId} question={polling} onClose={() => setPolling(null)} />}
    </div>
  );
}
