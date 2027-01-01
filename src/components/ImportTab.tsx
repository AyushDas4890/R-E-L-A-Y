// Admin console, Import: a Slack export (the zip Slack gives) is opened in this browser, shown in numbers, and sent to
// the server in pieces (server/slackImport.ts). Nothing leaves the browser before "Import" is pressed.
import { useEffect, useRef, useState } from 'react';
import { useRelayCtx } from '../ctx.ts';
import { toast } from '../dialogs.ts';
import { emoji as emojiPart } from '../loads.ts';
import { batches, IMPORT_LIMITS, newestOnly, readSlackExport, type SlackExport } from '../slackImport.ts';
import type { ClientEvent, ServerEvent } from '../types.ts';
import { unzip } from '../unzip.ts';
import { Icon } from './Icon.tsx';

type Answer = Extract<ServerEvent, { t: 'slackImported' }>;
type Ask = Extract<ClientEvent, { t: 'slackImport' }>;
const ANSWER_MS = 30_000;
const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

export function ImportTab() {
  const { snap, send, listen, online } = useRelayCtx();
  const [found, setFound] = useState<SlackExport | null>(null);
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [state, setState] = useState<{ kind: 'idle' | 'reading' } | { kind: 'sending'; done: number; total: number } | { kind: 'done'; added: number }>({ kind: 'idle' });
  const [problem, setProblem] = useState('');
  const waiting = useRef<((a: Answer) => void) | null>(null);
  useEffect(() => listen((ev) => { if (ev.t === 'slackImported') waiting.current?.(ev); }), [listen]);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const ask = (ev: Ask) => new Promise<Answer>((resolve, reject) => {
    const late = window.setTimeout(() => reject(new Error('Relay didn’t answer. Import the file again: nothing comes in twice.')), ANSWER_MS);
    waiting.current = (a) => {
      if (a.op !== ev.op) return;
      window.clearTimeout(late);
      waiting.current = null;
      if (a.error) reject(new Error(a.error));
      else resolve(a);
    };
    send(ev);
  });

  const open = async (file: File | undefined) => {
    if (!file) return;
    setProblem('');
    setFound(null);
    setState({ kind: 'reading' });
    try {
      const [files, emoji] = [await unzip(await file.arrayBuffer(), (name) => name.endsWith('.json')), await emojiPart.load().then(() => emojiPart.get())];
      const got = readSlackExport(files, emoji ? { text: (s) => emoji.fillEmoji(s), one: (n) => { const c = emoji.fillEmoji(`:${n}:`); return c === `:${n}:` ? undefined : c; } } : undefined);
      // Private channels are only brought along when someone says so.
      setOff(new Set(got.channels.filter((c) => c.private).map((c) => c.id)));
      setFound(got);
    } catch (err) {
      setProblem((err as Error).message);
    }
    setState({ kind: 'idle' });
  };

  const picked = found ? newestOnly(found.channels.filter((c) => !off.has(c.id))) : null;
  const messages = picked?.channels.reduce((n, c) => n + c.messages.length, 0) ?? 0;
  const run = async () => {
    if (!found || !picked) return;
    setProblem('');
    setState({ kind: 'sending', done: 0, total: messages });
    let added = 0, done = 0;
    try {
      await ask({ t: 'slackImport', op: 'start', people: found.people, channels: picked.channels.map(({ messages: _m, ...c }) => c) });
      for (const c of picked.channels) {
        for (const part of batches(c.messages)) {
          added += (await ask({ t: 'slackImport', op: 'messages', channel: c.id, messages: part })).added ?? 0;
          done += part.length;
          if (alive.current) setState({ kind: 'sending', done, total: messages });
        }
      }
      await ask({ t: 'slackImport', op: 'finish' });
      setState({ kind: 'done', added });
      toast(`${count(added, 'message')} imported from Slack.`);
    } catch (err) {
      setProblem((err as Error).message);
      setState({ kind: 'idle' });
    }
  };

  const busy = state.kind === 'reading' || state.kind === 'sending';
  return (
    <div className="grid-gap">
      <div>
        <h4>Bring your Slack history</h4>
        <p className="muted">In Slack, open Settings, then Import/Export Data, then Export. Choose the zip file you get here. It is opened in your browser first, so you can see what is in it.</p>
      </div>
      <label className={`import-drop ${busy ? 'busy' : ''}`}>
        <Icon n="file" size={18} /> <span>{state.kind === 'reading' ? 'Opening the file…' : 'Choose a Slack export (.zip)'}</span>
        <input type="file" accept=".zip,application/zip" className="sr-only" disabled={busy} onChange={(e) => { void open(e.target.files?.[0]); e.target.value = ''; }} />
      </label>
      {problem && <p className="field-error" role="alert">{problem}</p>}
      {state.kind === 'done' && <p role="status"><Icon n="check" size={14} /> Done. {count(state.added, 'new message')} {state.added === 1 ? 'is' : 'are'} in {snap.workspace.name}.</p>}
      {found && picked && state.kind !== 'done' && (
        <>
          <p>{count(found.people.length, 'person', 'people')}, {count(found.channels.length, 'channel')} and {count(found.found, 'message')} in this file.</p>
          <fieldset className="import-channels" disabled={busy}>
            <legend>Channels to bring along</legend>
            {found.channels.map((c) => (
              <label key={c.id} className="check">
                <input type="checkbox" checked={!off.has(c.id)} onChange={(e) => setOff((s) => { const n = new Set(s); if (e.target.checked) n.delete(c.id); else n.add(c.id); return n; })} />
                <Icon n={c.private ? 'lock' : 'hash'} size={13} /> {c.name} <small className="muted">{count(c.messages.length, 'message')}</small>
              </label>
            ))}
          </fieldset>
          <ul className="import-notes">
            <li>A channel with the same name here is continued. Others are created.</li>
            <li>People are matched by email. Everyone else shows as a name, and gets their messages when they join with that email.</li>
            <li>Direct messages are never imported, and files come in as their names only.</li>
            {picked.left > 0 && <li><b>The oldest {count(picked.left, 'message')} will be left out.</b> A workspace takes up to {IMPORT_LIMITS.messages.toLocaleString()} imported messages.</li>}
            {snap.settings.retentionDays > 0 && <li><b>Messages older than {snap.settings.retentionDays} days are left out,</b> because of your message retention.</li>}
          </ul>
          <div className="row-between">
            <span className="muted" role="status">{state.kind === 'sending' ? `${state.done.toLocaleString()} of ${state.total.toLocaleString()} sent. Keep this open.` : ''}</span>
            <button className="send-btn" disabled={busy || !online || picked.channels.length === 0} onClick={() => void run()}>{state.kind === 'sending' ? 'Importing…' : `Import ${count(messages, 'message')}`}</button>
          </div>
        </>
      )}
    </div>
  );
}
