import { useEffect, useRef, useState } from 'react';
import type { ClipboardEvent } from 'react';
import type { FileAttachment } from '../types.ts';
import { useRelayCtx } from '../ctx.ts';
import { EMOJI } from '../format.tsx';
import { Icon } from './Icon.tsx';
import { useFileDrop } from '../dnd.ts';
import { readDraft, saveDraft } from '../unsent.ts';
import '../dnd.css';

const MAX_FILE = 4 * 1024 * 1024;
// All files of one message travel together, and the server drops a connection that sends more than 12 MB at once.
const MAX_TOTAL = 8 * 1024 * 1024;
// The server cuts longer messages.
const MAX_TEXT = 8000;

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
  const recorderRef = useRef<MediaRecorder | null>(null);
  const lastTyping = useRef(0);
  const ref = useRef<HTMLTextAreaElement>(null);

  const mentionQuery = /(?:^|\s)@(\w*)$/.exec(text)?.[1];
  const mentionMatches =
    mentionQuery === undefined
      ? []
      : [
          ...snap.groups
            .filter((g) => g.handle.includes(mentionQuery.toLowerCase()))
            .map((g) => ({ key: g.id, label: `@${g.handle} · ${g.members.length} people`, token: `<!g:${g.id}>` })),
          ...Object.values(snap.users)
            .filter((u) => !u.inactive && u.name.toLowerCase().includes(mentionQuery.toLowerCase()))
            .map((u) => ({ key: u.id, label: `@${u.name}`, token: `<@${u.id}>` })),
        ].slice(0, 6);

  const startClip = async (kind: 'audio' | 'screen') => {
    setFileError('');
    let stream: MediaStream;
    try {
      stream = kind === 'audio'
        ? await navigator.mediaDevices.getUserMedia({ audio: true })
        : await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
    } catch (err) {
      setFileError(`Can't record: ${(err as Error).message}`);
      return;
    }
    const chunks: Blob[] = [];
    const recorder = new MediaRecorder(stream);
    recorder.ondataavailable = (e) => chunks.push(e.data);
    recorder.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      setRecording(null);
      const blob = new Blob(chunks, { type: recorder.mimeType });
      if (blob.size > MAX_FILE) {
        setFileError('Clip is over 4 MB. Record a shorter one.');
        return;
      }
      const clip = await readBlob(blob, `${kind}-clip-${Date.now()}.webm`);
      setFiles((prev) => [...prev, clip].slice(0, 5));
    };
    // Stopping screen share from the browser bar ends the clip too.
    stream.getVideoTracks()[0]?.addEventListener('ended', () => recorder.state === 'recording' && recorder.stop());
    recorderRef.current = recorder;
    recorder.start();
    setRecording(kind);
  };

  // Why the text can't go out right now, or an empty string.
  const problem = () => {
    if (!online) return 'Relay is reconnecting. Your message stays here; send it again in a moment.';
    if (text.length > MAX_TEXT) return `Messages can have up to ${MAX_TEXT.toLocaleString()} characters. This one has ${text.length.toLocaleString()}.`;
    return '';
  };

  const submit = () => {
    if (!text.trim() && files.length === 0) return;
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

  const wrap = (mark: string) => {
    const el = ref.current;
    if (!el) return;
    const { selectionStart: a, selectionEnd: b } = el;
    setText(text.slice(0, a) + mark + text.slice(a, b) + mark + text.slice(b));
    el.focus();
  };

  const addFiles = async (list: FileList | File[] | null) => {
    if (!list) return;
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
      {fileError && <div className="field-error">{fileError}</div>}
      <div className="composer-box">
        <div className="format-bar">
          <button title="Bold" onClick={() => wrap('**')}><b>B</b></button>
          <button title="Italic" onClick={() => wrap('_')}><i>I</i></button>
          <button title="Strike" onClick={() => wrap('~')}><s>S</s></button>
          <button title="Code" onClick={() => wrap('`')}>{'</>'}</button>
        </div>
        <textarea
          ref={ref}
          rows={1}
          value={text}
          placeholder={placeholder}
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
          <label className="icon-btn" title="Attach files" aria-label="Attach files">
            <Icon n="plus" size={15} />
            <input type="file" multiple hidden onChange={(e) => { void addFiles(e.target.files); e.target.value = ''; }} />
          </label>
          <button className="icon-btn" title="Emoji" onClick={() => setPicker(!picker)}><Icon n="smile" /></button>
          <button className="icon-btn" title="Mention" onClick={() => setText(text + '@')}>@</button>
          {recording ? (
            <button className="ghost-btn danger" onClick={() => recorderRef.current?.stop()}><Icon n="stop" /> Stop {recording} clip</button>
          ) : (
            <>
              <button className="icon-btn" title="Record audio clip" onClick={() => void startClip('audio')}><Icon n="mic" /></button>
              <button className="icon-btn" title="Record screen clip" onClick={() => void startClip('screen')}><Icon n="video" /></button>
            </>
          )}
          <span className="spacer" />
          {onSchedule && (
            <button className="ghost-btn" disabled={!text.trim()} onClick={() => { const why = problem(); setFileError(why); if (!why) onSchedule(text, () => setText('')); }}>
              <Icon n="clock" /> Schedule
            </button>
          )}
          <button className="send-btn" disabled={!text.trim() && files.length === 0} onClick={submit}>
            Send <Icon n="send" />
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
