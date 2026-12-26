import { useEffect, useRef, useState } from 'react';
import { PLAN_FEATURES } from '../types.ts';
import { useRelayCtx } from '../ctx.ts';
import { channelLabel, timeLabel } from '../format.tsx';
import { Icon } from './Icon.tsx';

// The Workflows page lives in its own file; App has always taken it from here.
export { WorkflowsView } from './WorkflowsView.tsx';

// Modals can stack (a confirm opened from inside another modal), so only the newest one answers Escape.
const openModals: object[] = [];

/** Keeps Tab and Shift+Tab inside the dialog: from the last focusable control Tab wraps to the first, and back. */
export function trapTab(e: React.KeyboardEvent<HTMLElement>) {
  if (e.key !== 'Tab') return;
  const focusable = [...e.currentTarget.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')]
    .filter((el) => !(el as HTMLButtonElement).disabled && el.offsetParent !== null);
  if (focusable.length === 0) { e.preventDefault(); return; }
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  const active = document.activeElement;
  if (e.shiftKey && (active === first || active === e.currentTarget)) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
}

// `actions` sit in the header beside Close; `tall` holds one height while the content changes (tabs).
export function Modal({ title, onClose, children, wide, tall, actions }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean; tall?: boolean; actions?: React.ReactNode }) {
  const [token] = useState(() => ({}));
  useEffect(() => {
    openModals.push(token);
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && openModals[openModals.length - 1] === token) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      const at = openModals.indexOf(token);
      if (at >= 0) openModals.splice(at, 1);
    };
  }, [onClose, token]);
  // Focus moves into the dialog on open (unless a field inside already took it with autoFocus) and goes
  // back to whatever had it before when the dialog closes.
  const dialog = useRef<HTMLDivElement>(null);
  const [opener] = useState(() => (typeof document === 'undefined' ? null : (document.activeElement as HTMLElement | null)));
  useEffect(() => {
    const el = dialog.current;
    if (el && !el.contains(document.activeElement)) el.focus();
    // The restore waits a tick and is cancelled if the effect re-runs (StrictMode mounts twice in dev), so an
    // autoFocus field inside the dialog is never robbed of focus by the development double-mount.
    let restore = 0;
    return () => {
      restore = window.setTimeout(() => {
        // Not when another dialog opened meanwhile (the palette, right after Escape): it has the focus now.
        if (opener?.isConnected && !document.activeElement?.closest('[role="dialog"]')) opener.focus();
      }, 0);
      // A re-mount (StrictMode) cancels the pending restore; a real close lets it run.
      pending.current = restore;
    };
  }, [opener]);
  const pending = useRef(0);
  useEffect(() => { if (pending.current) { clearTimeout(pending.current); pending.current = 0; } });
  return (
    <div className="scrim" onMouseDown={onClose}>
      <div ref={dialog} tabIndex={-1} className={`modal ${wide ? 'wide' : ''} ${tall ? 'tall' : ''}`} role="dialog" aria-modal="true" aria-label={title} onKeyDown={trapTab} onMouseDown={(e) => e.stopPropagation()}>
        <header>
          <h2>{title}</h2>
          {actions}
          <button className="icon-btn" aria-label="Close" onClick={onClose}><Icon n="close" size={18} /></button>
        </header>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

export { SearchPalette } from './Palette.tsx';

export function NewChannelModal({ onClose }: { onClose: () => void }) {
  const { send } = useRelayCtx();
  const [name, setName] = useState('');
  const [topic, setTopic] = useState('');
  const [priv, setPriv] = useState(false);
  const create = () => {
    if (!name.trim()) return;
    send({ t: 'createChannel', name, topic, kind: priv ? 'private' : 'public' });
    onClose();
  };
  // Enter in either field creates the channel, same as the button.
  const onEnter = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
      create();
    }
  };
  return (
    <Modal title="Create a channel" onClose={onClose}>
      <label>Name<input autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={onEnter} placeholder="e.g. launch-plan" /></label>
      <label>Topic<input value={topic} onChange={(e) => setTopic(e.target.value)} onKeyDown={onEnter} placeholder="What is this channel about?" /></label>
      <label className="check"><input type="checkbox" checked={priv} onChange={(e) => setPriv(e.target.checked)} /> Make private</label>
      <div className="ask-actions">
        <button type="button" className="ghost-btn" onClick={onClose}>Cancel</button>
        <button className="send-btn" disabled={!name.trim()} onClick={create}>Create</button>
      </div>
    </Modal>
  );
}

// The keyboard shortcuts, opened with ? or from the command palette.
const SHORTCUTS: [string, string][] = [
  ['Ctrl/⌘ + K', 'Open the command palette'],
  ['Alt + ↑ / ↓', 'Previous / next channel'],
  ['Alt + Shift + ↑ / ↓', 'Previous / next unread channel'],
  ['Ctrl/⌘ + Shift + K', 'Go to Messages'],
  ['Ctrl/⌘ + Shift + A', 'Go to Inbox'],
  ['Ctrl/⌘ + \\', 'Show or hide the sidebar'],
  ['Enter', 'Send a message'],
  ['Shift + Enter', 'New line in a message'],
  ['Esc', 'Close the side panel or dialog'],
  ['?', 'Show these shortcuts'],
];

export function ShortcutsModal({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="Keyboard shortcuts" onClose={onClose} wide>
      <dl className="shortcut-list">
        {SHORTCUTS.map(([keys, what]) => (
          <div key={keys} className="shortcut-row">
            <dt><kbd>{keys}</kbd></dt>
            <dd>{what}</dd>
          </div>
        ))}
      </dl>
    </Modal>
  );
}

export function PlanModal({ onClose }: { onClose: () => void }) {
  const { snap } = useRelayCtx();
  return (
    <Modal title="Plan & billing" onClose={onClose}>
      <div className="plan-card">
        <span className="badge">Active</span>
        <h3>{snap.workspace.plan}</h3>
        <p className="muted">Relay is self-hosted, so nothing is gated. Every premium capability is switched on for every member, with no seat limits and no billing.</p>
      </div>
      <ul className="feature-list">
        {PLAN_FEATURES.map((f) => (
          <li key={f}><Icon n="check" /> {f}</li>
        ))}
      </ul>
    </Modal>
  );
}

export function ScheduledModal({ onClose }: { onClose: () => void }) {
  const { snap, send } = useRelayCtx();
  return (
    <Modal title="Scheduled messages" onClose={onClose}>
      {snap.scheduled.length === 0 && <p className="muted">Nothing scheduled. Use Schedule in the composer.</p>}
      {snap.scheduled.map((s) => (
        <div key={s.id} className="sched-item">
          <div>
            <strong>{new Date(s.at).toLocaleString()}</strong>
            <small>{channelLabel(snap.channels[s.channelId], snap.users, snap.me)}</small>
            <p>{s.text}</p>
          </div>
          <button className="ghost-btn danger" onClick={() => send({ t: 'unschedule', id: s.id })}>Cancel</button>
        </div>
      ))}
    </Modal>
  );
}

export function SchedulePicker({ text, channelId, onScheduled, onClose }: { text: string; channelId: string; onScheduled: () => void; onClose: () => void }) {
  const { send, online } = useRelayCtx();
  const [minutes, setMinutes] = useState(30);
  return (
    <Modal title="Schedule message" onClose={onClose}>
      <p className="quote-box">{text}</p>
      <label>Send in
        <select value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
          <option value={1}>1 minute</option>
          <option value={30}>30 minutes</option>
          <option value={60}>1 hour</option>
          <option value={180}>3 hours</option>
          <option value={1440}>Tomorrow</option>
        </select>
      </label>
      <div className="ask-actions">
      <button type="button" className="ghost-btn" onClick={onClose}>Cancel</button>
      <button className="send-btn" disabled={!online} onClick={() => { send({ t: 'schedule', channelId, text, at: Date.now() + minutes * 60_000 }); onScheduled(); onClose(); }}>
        Schedule for {timeLabel(Date.now() + minutes * 60_000)}
      </button>
      </div>
    </Modal>
  );
}
