import { useEffect, useRef, useState } from 'react';
import { PLAN_FEATURES } from '../types.ts';
import type { Workflow } from '../types.ts';
import { useRelayCtx } from '../ctx.ts';
import { channelLabel, timeLabel } from '../format.tsx';
import { WORKFLOW_TEMPLATES } from '../premium.ts';
import type { Appearance } from '../appearance.ts';
import { AppearanceSettings } from './Appearance.tsx';
import { Icon } from './Icon.tsx';

// Modals can stack (a confirm opened from inside another modal), so only the newest one answers Escape.
const openModals: object[] = [];

/** Keeps Tab and Shift+Tab inside the dialog: from the last focusable control Tab wraps to the first, and back. */
function trapTab(e: React.KeyboardEvent<HTMLDivElement>) {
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

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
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
      restore = window.setTimeout(() => { if (opener && opener.isConnected && typeof opener.focus === 'function') opener.focus(); }, 0);
      // A re-mount (StrictMode) cancels the pending restore; a real close lets it run.
      pending.current = restore;
    };
  }, [opener]);
  const pending = useRef(0);
  useEffect(() => { if (pending.current) { clearTimeout(pending.current); pending.current = 0; } });
  return (
    <div className="scrim" onMouseDown={onClose}>
      <div ref={dialog} tabIndex={-1} className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} onKeyDown={trapTab} onMouseDown={(e) => e.stopPropagation()}>
        <header>
          <h2>{title}</h2>
          <button className="icon-btn" aria-label="Close" onClick={onClose}>×</button>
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
      <button className="send-btn" disabled={!name.trim()} onClick={create}>Create</button>
    </Modal>
  );
}

export function ProfileModal({ onClose, appearance }: { onClose: () => void; appearance: Appearance }) {
  const { snap, send } = useRelayCtx();
  const me = snap.users[snap.me];
  const [name, setName] = useState(me.name);
  const [title, setTitle] = useState(me.title);
  const [emoji, setEmoji] = useState(me.status.emoji);
  const [text, setText] = useState(me.status.text);
  return (
    <Modal title="Profile & preferences" onClose={onClose}>
      <label>Display name<input value={name} onChange={(e) => setName(e.target.value)} /></label>
      <label>Title<input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="What do you do?" /></label>
      <div className="row">
        <label style={{ width: 80 }}>Status<input value={emoji} onChange={(e) => setEmoji(e.target.value)} placeholder="🌴" /></label>
        <label className="grow">&nbsp;<input value={text} onChange={(e) => setText(e.target.value)} placeholder="On vacation" /></label>
      </div>
      {me.email && (
        <label className="check">
          <input type="checkbox" checked={snap.prefs?.email !== false} onChange={(e) => send({ t: 'setEmail', on: e.target.checked })} />
          Email me about mentions and DMs when I'm away ({me.email})
        </label>
      )}
      <AppearanceSettings a={appearance} />
      <button className="send-btn" onClick={() => { send({ t: 'profile', name, title, status: { emoji, text } }); onClose(); }}>Save</button>
    </Modal>
  );
}

// The keyboard shortcuts, opened with ? or from the command palette.
const SHORTCUTS: [string, string][] = [
  ['Ctrl/⌘ + K', 'Open the command palette'],
  ['Alt + ↑ / ↓', 'Previous / next channel'],
  ['Alt + Shift + ↑ / ↓', 'Previous / next unread channel'],
  ['Ctrl/⌘ + Shift + K', 'Direct messages'],
  ['Ctrl/⌘ + Shift + A', 'Activity'],
  ['Ctrl/⌘ + \\', 'Show or hide the sidebar (Notion and Apple looks)'],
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
      <button className="send-btn" disabled={!online} onClick={() => { send({ t: 'schedule', channelId, text, at: Date.now() + minutes * 60_000 }); onScheduled(); onClose(); }}>
        Schedule for {timeLabel(Date.now() + minutes * 60_000)}
      </button>
    </Modal>
  );
}

// The Workflow Builder, as a full page in the main pane.
export function WorkflowsView() {
  const { snap, send } = useRelayCtx();
  const [list, setList] = useState<Workflow[]>(snap.workflows);
  const [saved, setSaved] = useState(true);
  const setListDirty = (next: Workflow[]) => { setList(next); setSaved(false); };
  const channels = Object.values(snap.channels).filter((c) => c.kind !== 'dm');
  const patch = (id: string, fn: (w: Workflow) => Workflow) => setListDirty(list.map((w) => (w.id === id ? fn(w) : w)));

  const add = () =>
    setListDirty([
      ...list,
      { id: crypto.randomUUID(), name: 'New workflow', enabled: true, trigger: { type: 'keyword', keyword: 'hello', channelId: 'any' }, reply: 'Hi there!' },
    ]);

  return (
    <>
      <header className="channel-head"><div className="channel-title"><h2>Workflows</h2><p className="topic">Teach Relay Bot to reply on its own: on a keyword, when someone joins, or on a schedule</p></div></header>
      <div className="workflows-page">
      {list.map((w) => (
        <div key={w.id} className="workflow">
          <div className="row">
            <input className="grow" value={w.name} onChange={(e) => patch(w.id, (x) => ({ ...x, name: e.target.value }))} />
            <label className="check"><input type="checkbox" checked={w.enabled} onChange={(e) => patch(w.id, (x) => ({ ...x, enabled: e.target.checked }))} /> On</label>
            <button className="ghost-btn danger" onClick={() => setListDirty(list.filter((x) => x.id !== w.id))}>Delete</button>
          </div>
          <div className="row">
            <select
              value={w.trigger.type}
              onChange={(e) =>
                patch(w.id, (x) => ({
                  ...x,
                  trigger:
                    e.target.value === 'join'
                      ? { type: 'join', channelId: 'general' }
                      : e.target.value === 'schedule'
                        ? { type: 'schedule', channelId: 'general', time: '09:30', weekdaysOnly: true }
                        : { type: 'keyword', keyword: 'hello', channelId: 'any' },
                }))
              }
            >
              <option value="keyword">When a message contains…</option>
              <option value="join">When someone new joins…</option>
              <option value="schedule">On a schedule…</option>
            </select>
            {w.trigger.type === 'schedule' && (
              <>
                <input
                  type="time"
                  value={w.trigger.time}
                  onChange={(e) => patch(w.id, (x) => ({ ...x, trigger: { ...(x.trigger as { type: 'schedule'; channelId: string; weekdaysOnly: boolean }), type: 'schedule', time: e.target.value } }))}
                />
                <label className="check">
                  <input
                    type="checkbox"
                    checked={w.trigger.weekdaysOnly}
                    onChange={(e) => patch(w.id, (x) => ({ ...x, trigger: { ...(x.trigger as { type: 'schedule'; channelId: string; time: string }), type: 'schedule', weekdaysOnly: e.target.checked } }))}
                  /> Weekdays only
                </label>
              </>
            )}
            {w.trigger.type === 'keyword' && (
              <input
                value={w.trigger.keyword}
                onChange={(e) => patch(w.id, (x) => ({ ...x, trigger: { ...(x.trigger as { type: 'keyword'; channelId: string }), type: 'keyword', keyword: e.target.value } }))}
              />
            )}
            <select
              value={w.trigger.channelId}
              onChange={(e) => patch(w.id, (x) => ({ ...x, trigger: { ...x.trigger, channelId: e.target.value } as Workflow['trigger'] }))}
            >
              {w.trigger.type === 'keyword' && <option value="any">any channel</option>}
              {channels.map((c) => <option key={c.id} value={c.id}>#{c.name}</option>)}
            </select>
          </div>
          <textarea value={w.reply} onChange={(e) => patch(w.id, (x) => ({ ...x, reply: e.target.value }))} placeholder={w.trigger.type === 'join' ? 'Bot reply. Use {user} to mention the person who joined.' : 'Bot reply. Use {user} to mention the sender, {channel} for the channel name.'} />
          {w.trigger.type === 'keyword' && (
            w.branch ? (
              <div className="branch">
                <div className="row">
                  <span>Otherwise, if the message also contains</span>
                  <input className="grow" value={w.branch.contains} onChange={(e) => patch(w.id, (x) => ({ ...x, branch: { ...x.branch!, contains: e.target.value } }))} />
                  <button className="ghost-btn danger" onClick={() => patch(w.id, (x) => ({ ...x, branch: undefined }))}>Remove branch</button>
                </div>
                <textarea value={w.branch.reply} onChange={(e) => patch(w.id, (x) => ({ ...x, branch: { ...x.branch!, reply: e.target.value } }))} placeholder="Reply for this branch" />
              </div>
            ) : (
              <button className="ghost-btn fit" onClick={() => patch(w.id, (x) => ({ ...x, branch: { contains: 'urgent', reply: 'Escalating this now.' } }))}>
                ＋ Add condition
              </button>
            )
          )}
        </div>
      ))}
      <div className="row">
        <button className="ghost-btn" onClick={add}>＋ Add workflow</button>
        <select
          className="fit"
          value=""
          onChange={(e) => {
            const tpl = WORKFLOW_TEMPLATES[Number(e.target.value)];
            if (tpl) setListDirty([...list, { ...tpl, id: crypto.randomUUID() }]);
          }}
        >
          <option value="">Start from a template…</option>
          {WORKFLOW_TEMPLATES.map((tpl, i) => <option key={tpl.name} value={i}>{tpl.name}</option>)}
        </select>
        <span className="spacer" />
        <button className="send-btn" onClick={() => {
          // Stamp schedules with this browser's time zone so "9:30" means 9:30 where the publisher is.
          const tzOffset = new Date().getTimezoneOffset();
          send({ t: 'workflows', list: list.map((w) => (w.trigger.type === 'schedule' ? { ...w, trigger: { ...w.trigger, tzOffset } } : w)) });
          setSaved(true);
        }}>{saved ? 'Published' : 'Publish'}</button>
      </div>
      </div>
    </>
  );
}
