// What a message can carry besides its text: a forwarded message, a poll, and a preview of a message it links to.
import { clockOptions } from '../personal.ts';
import { useEffect, useReducer } from 'react';
import { useRelayCtx } from '../ctx.ts';
import { channelLabel, fileSize, RichText, safeUrl, timeLabel } from '../format.tsx';
import { peekedMessage } from '../peeked.ts';
import type { Forwarded, Message, Snapshot } from '../types.ts';
import { Avatar } from './Avatar.tsx';
import { Icon } from './Icon.tsx';

const when = (ts: number) => new Date(ts).toLocaleString([], { month: 'short', day: 'numeric', ...clockOptions() });
// Only named when this person can see the channel.
const place = (snap: Snapshot, channelId: string) => {
  const ch = snap.channels[channelId];
  return !ch ? '' : ch.kind === 'dm' ? 'a direct message' : `#${channelLabel(ch, snap.users, snap.me)}`;
};

function Quote({ m, label }: { m: Omit<Forwarded, 'gone'>; label: string }) {
  const { snap, openMessage } = useRelayCtx();
  const where = place(snap, m.channelId);
  return (
    <div className="msg-quote">
      <div className="msg-quote-by"><Avatar user={snap.users[m.userId]} size={18} /> <b>{snap.users[m.userId]?.name ?? 'Someone'}</b> <span>{label}</span></div>
      {m.text && <div className="msg-quote-text"><RichText text={m.text} users={snap.users} groups={snap.groups} /></div>}
      {m.files?.map((f, i) => {
        const src = safeUrl(f.url ?? f.dataUrl);
        return f.type.startsWith('image/')
          ? <a key={i} href={src} target="_blank" rel="noopener noreferrer"><img className="attach-img" src={src} alt={f.name} loading="lazy" decoding="async" /></a>
          : <a key={i} className="attach-file" href={src} download={f.name} target="_blank" rel="noopener noreferrer"><Icon n="file" /> <span className="attach-name">{f.name}</span> <small>{fileSize(f.size)}</small></a>;
      })}
      {where && <button type="button" className="msg-quote-open" onClick={() => openMessage(m.id)}>{when(m.ts)} in {where}</button>}
    </div>
  );
}

export function ForwardedMessage({ f }: { f: Forwarded }) {
  const { snap } = useRelayCtx();
  if (f.gone) return <div className="msg-quote gone">The forwarded message was deleted.</div>;
  const by = f.note && snap.users[f.note.userId];
  return (
    <>
      {f.note && <div className="msg-context"><Icon n="forward" size={11} /> <b>{by?.name ?? 'Someone'}:</b> <span className="msg-quote-text"><RichText text={f.note.text} users={snap.users} groups={snap.groups} /></span></div>}
      <Quote m={f} label="wrote" />
    </>
  );
}

export function LinkedMessage({ id }: { id: string }) {
  const { snap, send, listen } = useRelayCtx();
  const here = snap.messages.find((m) => m.id === id);
  // Read afresh each time: an edit or a deletion draws this again and may have changed it.
  const found = peekedMessage(id);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (here || found !== undefined) return;
    const stop = listen((ev) => {
      if (ev.t === 'messagePeek' && ev.id === id) redraw();
    });
    send({ t: 'peekMessage', id });
    return stop;
  }, [id, !!here, found === undefined, listen, send]);
  const m = here ?? found;
  // Nothing at all while it is on its way or can't be seen: the link itself is still there.
  if (!m || (!m.text && !m.poll && !m.files?.length)) return null;
  return <Quote m={{ ...m, text: m.text || (m.poll ? `Poll: ${m.poll.question}` : '') }} label={timeLabel(m.ts)} />;
}

export function PollCard({ m }: { m: Message }) {
  const { snap, send } = useRelayCtx();
  const poll = m.poll!;
  const mine = snap.votes?.[m.id] ?? [];
  const names = (id: string) => (poll.names?.[id] ?? []).map((u) => snap.users[u]?.name ?? 'Someone').join(', ');
  const archived = !!snap.channels[m.channelId]?.archived;
  const shut = !!poll.closed || archived;
  const mayClose = !shut && (m.userId === snap.me || snap.myPermissions.includes('deleteMessages'));
  return (
    <div className="poll">
      <h4 id={`poll-${m.id}`}>{poll.question}</h4>
      <div className="poll-options" role="group" aria-labelledby={`poll-${m.id}`}>
        {poll.options.map((o) => {
          const on = mine.includes(o.id);
          const who = names(o.id);
          return (
            <button key={o.id} type="button" className={`poll-option ${on ? 'mine' : ''}`} aria-pressed={on} disabled={shut} title={who || undefined} onClick={() => send({ t: 'vote', id: m.id, option: o.id })}>
              <span className="poll-bar" style={{ transform: `scaleX(${o.count / Math.max(1, poll.voters)})` }} aria-hidden />
              <span className="poll-check" aria-hidden>{on && <Icon n="check" size={12} />}</span>
              <span className="poll-text">{o.text}</span>
              <span className="poll-count" aria-label={`${o.count} ${o.count === 1 ? 'vote' : 'votes'}${who ? `: ${who}` : ''}`}>{o.count}</span>
            </button>
          );
        })}
      </div>
      <p className="poll-foot">
        {poll.closed ? 'Closed' : poll.multi ? 'Pick as many as you like' : 'Pick one'} · {poll.voters} {poll.voters === 1 ? 'person' : 'people'} voted{poll.anonymous ? ' · Anonymous' : ''}
        {mayClose && <button type="button" className="link-btn" onClick={() => send({ t: 'pollClose', id: m.id })}>Close poll</button>}
      </p>
    </div>
  );
}
