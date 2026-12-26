// The dialogs of the chat features: forwarding a message and making a poll.
import { useMemo, useState, type ComponentProps } from 'react';
import { createPortal } from 'react-dom';
import { useRelayCtx } from '../ctx.ts';
import { channelLabel } from '../format.tsx';
import { POLL_LIMITS } from '../polls.ts';
import { canPost, gistOf } from '../premium.ts';
import type { Message } from '../types.ts';
import { toast } from '../dialogs.ts';
import { Icon } from './Icon.tsx';
import { Modal } from './Modals.tsx';

// These open from inside a message or the composer. A message row is moved with a transform, which would trap a window
// drawn in it, so they are drawn on the page itself.
const OnPage = (p: ComponentProps<typeof Modal>) => createPortal(<Modal {...p} />, document.body);

export function ForwardDialog({ message, onClose }: { message: Message; onClose: () => void }) {
  const { snap, send } = useRelayCtx();
  const [q, setQ] = useState('');
  const [to, setTo] = useState('');
  const [note, setNote] = useState('');
  const places = useMemo(() => Object.values(snap.channels)
    .filter((c) => (c.kind === 'dm' || c.members.includes(snap.me)) && canPost(c, snap.users[snap.me]))
    .map((c) => ({ id: c.id, kind: c.kind, label: channelLabel(c, snap.users, snap.me) }))
    .sort((a, b) => a.label.localeCompare(b.label)), [snap.channels, snap.users, snap.me]);
  const shown = places.filter((p) => p.label.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 50);
  const forward = () => {
    if (!to) return;
    send({ t: 'forward', id: message.id, channelId: to, note });
    toast(`Forwarding to ${places.find((p) => p.id === to)?.label ?? 'the conversation'}.`);
    onClose();
  };
  return (
    <OnPage title="Forward message" onClose={onClose}>
      <blockquote className="forward-of"><b>{snap.users[message.userId]?.name ?? 'Someone'}</b> {gistOf(message, snap.users).slice(0, 200) || 'Shared a file'}</blockquote>
      <label>Send to<input type="search" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a channel or person" /></label>
      <div className="forward-list" role="radiogroup" aria-label="Send to">
        {shown.map((p) => (
          <label key={p.id} className={to === p.id ? 'on' : ''}>
            <input type="radio" name="forward-to" checked={to === p.id} onChange={() => setTo(p.id)} />
            <Icon n={p.kind === 'dm' ? 'user' : p.kind === 'private' ? 'lock' : 'hash'} size={13} /> <span>{p.label}</span>
          </label>
        ))}
        {!shown.length && <p className="muted small">Nothing matches that.</p>}
      </div>
      <label>Add a note<textarea rows={2} value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} placeholder="Optional" /></label>
      <div className="ask-actions">
        <button type="button" className="ghost-btn" onClick={onClose}>Cancel</button>
        <button className="send-btn" disabled={!to} onClick={forward}>Forward</button>
      </div>
    </OnPage>
  );
}

export function PollDialog({ channelId, threadId, question: asked = '', onClose }: { channelId: string; threadId?: string; question?: string; onClose: () => void }) {
  const { send } = useRelayCtx();
  const [question, setQuestion] = useState(asked);
  const [options, setOptions] = useState(['', '']);
  const [multi, setMulti] = useState(false);
  const [anonymous, setAnonymous] = useState(false);
  const filled = new Set(options.map((o) => o.trim().toLowerCase()).filter(Boolean)).size;
  const ready = !!question.trim() && filled >= 2;
  const create = () => {
    if (!ready) return;
    send({ t: 'pollCreate', channelId, threadId, question, options, multi, anonymous });
    onClose();
  };
  return (
    <OnPage title="Create a poll" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); create(); }}>
        <label>Question<input autoFocus value={question} maxLength={POLL_LIMITS.question} onChange={(e) => setQuestion(e.target.value)} placeholder="Where should we eat?" /></label>
        <fieldset className="poll-form">
          <legend>Options</legend>
          {options.map((o, i) => (
            <div key={i}>
              <input aria-label={`Option ${i + 1}`} value={o} maxLength={POLL_LIMITS.option} onChange={(e) => setOptions(options.map((x, j) => (j === i ? e.target.value : x)))} placeholder={`Option ${i + 1}`} />
              {options.length > 2 && <button type="button" className="icon-btn" aria-label={`Remove option ${i + 1}`} onClick={() => setOptions(options.filter((_, j) => j !== i))}><Icon n="close" size={13} /></button>}
            </div>
          ))}
          {options.length < POLL_LIMITS.options && <button type="button" className="ghost-btn" onClick={() => setOptions([...options, ''])}><Icon n="plus" size={13} /> Add an option</button>}
        </fieldset>
        <label className="check"><input type="checkbox" checked={multi} onChange={(e) => setMulti(e.target.checked)} /> People can pick more than one</label>
        <label className="check"><input type="checkbox" checked={anonymous} onChange={(e) => setAnonymous(e.target.checked)} /> Anonymous: nobody sees who picked what, you included</label>
        <div className="ask-actions">
          <button type="button" className="ghost-btn" onClick={onClose}>Cancel</button>
          <button className="send-btn" disabled={!ready}>Create poll</button>
        </div>
      </form>
    </OnPage>
  );
}
