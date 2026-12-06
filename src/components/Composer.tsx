import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ClipboardEvent } from 'react';
import type { FileAttachment } from '../types.ts';
import { useRelayCtx } from '../ctx.ts';
import { EMOJI } from '../format.tsx';
import { Icon } from './Icon.tsx';
import { useFileDrop } from '../dnd.ts';
import { readDraft, saveDraft } from '../unsent.ts';
import { CLIP_AUDIO_BITS, SCREEN_VIDEO_BITS, baseType, clipClock, clipName, clipStopReason, pickClipType } from '../clip.ts';
import { personLabel } from '../sidebar.ts';
import '../dnd.css';

const MAX_FILE = 4 * 1024 * 1024;
// All files of one message travel together, and the server drops a connection that sends more than 12 MB at once.
const MAX_TOTAL = 8 * 1024 * 1024;
// The server cuts longer messages.
const MAX_TEXT = 8000;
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

export function Composer({
  channelId,
  threadId,
  placeholder,
  onSchedule,
}: {
  channelId: string;
  threadId?: string;
  placeholder: string;
  // Opens the time picker. `done` empties the composer, and runs only once the message is scheduled.
  onSchedule?: (text: string, done: () => void) => void;
}) {
  const { snap, send, online } = useRelayCtx();
  // Each channel and thread has its own draft, so text meant for one is never sent to another.
  const [text, setText] = useState(() => readDraft(channelId, threadId).text);
  const [files, setFiles] = useState<FileAttachment[]>(() => readDraft(channelId, threadId).files);
  useEffect(() => saveDraft(channelId, threadId, { text, files }), [channelId, threadId, text, files]);
  const [picker, setPicker] = useState(false);
  const [fileError, setFileError] = useState('');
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

  const mentionQuery = /(?:^|\s)@(\w*)$/.exec(text)?.[1];
  const mentionMatches =
    mentionQuery === undefined
      ? []
      : [
          ...snap.groups
            .filter((g) => g.handle.includes(mentionQuery.toLowerCase()))
            .map((g) => ({ key: g.id, label: `@${g.handle} · ${g.members.length} people`, token: `<!g:${g.id}>` })),
          ...Object.values(snap.users)
            .filter((u) => !u.inactive && (u.name.toLowerCase().includes(mentionQuery.toLowerCase()) || !!u.handle?.includes(mentionQuery.toLowerCase())))
            .map((u) => ({ key: u.id, label: `@${personLabel(u, snap.users)}`, token: `<@${u.id}>` })),
        ].slice(0, 6);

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
      setFiles((prev) => [...prev, clip].slice(0, 5));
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

  // Why the text can't go out right now, or an empty string.
  const problem = () => {
    if (!online) return 'Relay is reconnecting. Your message stays here; send it again in a moment.';
    if (text.length > MAX_TEXT) return `Messages can have up to ${MAX_TEXT.toLocaleString()} characters. This one has ${text.length.toLocaleString()}.`;
    return '';
  };

  const submit = () => {
    // Offline, the status line above the box already says so; the draft simply waits.
    if (!online || (!text.trim() && files.length === 0)) return;
    const why = problem();
    setFileError(why);
    if (why) return;
    send({ t: 'send', channelId, text, threadId, files: files.length ? files : undefined });
    setText('');
    setFiles([]);
  };

  const onChange = (value: string) => {
    setText(value);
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
    setFiles((prev) => [...prev, ...accepted].slice(0, 5));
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
      {mentionMatches.length > 0 && (
        <div className="popover mention-pop">
          {mentionMatches.map((x) => (
            <button
              key={x.key}
              onClick={() => {
                setText(text.replace(/@\w*$/, `${x.token} `));
                ref.current?.focus();
              }}
            >
              {x.label}
            </button>
          ))}
        </div>
      )}
      {files.length > 0 && (
        <div className="file-chips">
          {files.map((f, i) => (
            <span key={i} className="chip">
              <Icon n="paperclip" /> {f.name}
              <button aria-label="Remove file" onClick={() => setFiles(files.filter((_, j) => j !== i))}>
                ×
              </button>
            </span>
          ))}
        </div>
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
      <div className={`composer-box ${stacked ? 'stacked' : ''}`}>
        <textarea
          ref={ref}
          rows={1}
          value={text}
          placeholder={placeholder}
          aria-label={placeholder}
          aria-keyshortcuts="Enter Shift+Enter"
          onChange={(e) => onChange(e.target.value)}
          onPaste={onPaste}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              e.preventDefault();
              submit();
            }
          }}
        />
        <div className="composer-actions">
          {canUpload && (
            <label className="icon-btn" title="Attach files (up to 5, 4 MB each)" aria-label="Attach files">
              <Icon n="plus" size={15} />
              <input type="file" multiple hidden onChange={(e) => { void addFiles(e.target.files); e.target.value = ''; }} />
            </label>
          )}
          <button className="icon-btn" title="Emoji" aria-label="Emoji" aria-expanded={picker} onClick={() => setPicker(!picker)}><Icon n="smile" /></button>
          <button className="icon-btn" title="Mention someone" aria-label="Mention someone" onClick={() => { setText(text + (text && !/\s$/.test(text) ? ' @' : '@')); ref.current?.focus(); }}>@</button>
          {recording ? (
            <span className="clip-live" role="status" aria-live="off">
              <span className="clip-dot" aria-hidden="true" />
              <time aria-label="Recording time">{clipClock(elapsed)}</time>
              <button className="ghost-btn danger" onClick={() => recorderRef.current?.stop()}><Icon n="stop" /> Stop {recording} clip</button>
            </span>
          ) : canUpload && (
            <>
              <button className="icon-btn" title="Record audio clip" aria-label="Record audio clip" onClick={() => void startClip('audio')}><Icon n="mic" /></button>
              <button className="icon-btn" title="Record screen clip" aria-label="Record screen clip" onClick={() => void startClip('screen')}><Icon n="video" /></button>
            </>
          )}
          <span className="spacer" />
          <span className="composer-hint" aria-hidden="true"><kbd>Enter</kbd> to send · <kbd>Shift</kbd>+<kbd>Enter</kbd> new line</span>
          {onSchedule && (
            <button className="ghost-btn" aria-label="Schedule" title="Schedule" disabled={!text.trim()} onClick={() => { const why = problem(); setFileError(why); if (!why) onSchedule(text, () => setText('')); }}>
              <Icon n="clock" /> <span className="btn-label">Schedule</span>
            </button>
          )}
          <button className="send-btn" aria-label="Send" disabled={!online || (!text.trim() && files.length === 0)} title={online ? 'Send (Enter)' : 'Reconnecting…'} onClick={submit}>
            <span className="btn-label">Send</span> <Icon n="send" />
          </button>
        </div>
        {picker && (
          <div className="popover emoji-pop">
            {EMOJI.map((e) => (
              <button key={e} onClick={() => { setText(text + e); setPicker(false); ref.current?.focus(); }}>{e}</button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
