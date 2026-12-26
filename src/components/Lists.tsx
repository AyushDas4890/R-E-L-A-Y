import { useRef, useState, type ReactNode } from 'react';
import type { ListItem } from '../types.ts';
import { useRelayCtx } from '../ctx.ts';
import { INTERNAL } from '../dnd.ts';
import { channelLabel } from '../format.tsx';
import { personLabel } from '../sidebar.ts';
import { dayOf, dueLabel } from '../taskDue.ts';
import { Avatar } from './Avatar.tsx';
import { Icon } from './Icon.tsx';
import { Panel } from './Panels.tsx';
import '../dnd.css';

const COLUMNS: { status: ListItem['status']; label: string }[] = [
  { status: 'todo', label: 'To do' },
  { status: 'doing', label: 'In progress' },
  { status: 'done', label: 'Done' },
];

// A quiet label exactly as wide as its text, with the browser's own select or date field lying over it: nothing is
// cut off, and the keyboard and phone pickers stay native.
function Field({ children, empty, late }: { children: ReactNode; empty?: boolean; late?: boolean }) {
  return <span className={`task-field ${empty ? 'empty' : ''} ${late ? 'late' : ''}`}>{children}</span>;
}

function Task({ it, members, canEdit, patch, remove, dragging, onDrag }: {
  it: ListItem;
  members: string[];
  canEdit: boolean;
  patch: (change: Partial<ListItem>) => void;
  remove: () => void;
  dragging: boolean;
  onDrag: (on: boolean) => void;
}) {
  const { snap } = useRelayCtx();
  const [title, setTitle] = useState<string | null>(null);
  const titleBtn = useRef<HTMLButtonElement>(null);
  const due = dueLabel(it.due, dayOf(new Date()));
  const status = COLUMNS.find((c) => c.status === it.status)?.label;
  const who = snap.users[it.assignee];
  const finish = (save: boolean) => {
    if (title === null) return;
    if (save && title.trim() && title.trim() !== it.title) patch({ title: title.trim() });
    setTitle(null);
    setTimeout(() => titleBtn.current?.focus(), 0);
  };
  return (
    <li
      className={`list-item ${it.status === 'done' ? 'done' : ''} ${dragging ? 'dnd-dragging' : ''}`}
      draggable={canEdit && title === null}
      onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData(INTERNAL, it.id); onDrag(true); }}
      onDragEnd={() => onDrag(false)}
    >
      <label className="task-check">
        <input type="checkbox" className="fit" disabled={!canEdit} aria-label={`Done: ${it.title}`} checked={it.status === 'done'} onChange={(e) => patch({ status: e.target.checked ? 'done' : 'todo' })} />
      </label>
      <div className="task-main">
        {title === null ? (
          <button ref={titleBtn} className="task-title" title={canEdit ? 'Rename' : undefined} disabled={!canEdit} onClick={() => setTitle(it.title)}>{it.title}</button>
        ) : (
          <textarea
            autoFocus
            rows={1}
            className="task-rename"
            aria-label="Task name"
            maxLength={200}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onBlur={() => finish(true)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); finish(true); }
              if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
            }}
          />
        )}
        <div className="task-meta">
          <Field>
            {status}
            <select aria-label={`Status of ${it.title}`} disabled={!canEdit} value={it.status} onChange={(e) => patch({ status: e.target.value as ListItem['status'] })}>
              {COLUMNS.map((c) => <option key={c.status} value={c.status}>{c.label}</option>)}
            </select>
          </Field>
          <Field empty={!who}>
            {who ? <><Avatar user={who} size={16} /> <span className="task-who">{personLabel(who, snap.users)}</span></> : 'Assign'}
            <select aria-label={`Assignee of ${it.title}`} disabled={!canEdit} value={it.assignee} onChange={(e) => patch({ assignee: e.target.value })}>
              <option value="">Unassigned</option>
              {/* Someone who has left the channel still shows as the assignee until it changes. */}
              {[...members, ...(who && !members.includes(who.id) ? [who.id] : [])].map((id) => <option key={id} value={id}>{personLabel(snap.users[id], snap.users)}</option>)}
            </select>
          </Field>
          <Field empty={!due.text} late={due.late && it.status !== 'done'}>
            <Icon n="calendar" size={13} /> {due.text || 'Due date'}
            {/* The calendar opens from anywhere on the label, not only from the small mark at the field's end. */}
            <input type="date" aria-label={`Due date of ${it.title}`} disabled={!canEdit} value={it.due} onClick={(e) => e.currentTarget.showPicker?.()} onChange={(e) => patch({ due: e.target.value })} />
          </Field>
        </div>
      </div>
      {canEdit && <button className="icon-btn task-remove" aria-label={`Delete ${it.title}`} title="Delete task" onClick={remove}>×</button>}
    </li>
  );
}

export function ListPanel({ channelId, onClose }: { channelId: string; onClose: () => void }) {
  const { snap, send } = useRelayCtx();
  const items = snap.lists[channelId] ?? [];
  const [title, setTitle] = useState('');
  // Drag a task onto another column to change its status.
  const [drag, setDrag] = useState<string | null>(null);
  const [overCol, setOverCol] = useState<ListItem['status'] | null>(null);
  const ch = snap.channels[channelId];
  const members = ch?.members.filter((id) => !snap.users[id]?.bot) ?? [];
  // The server takes changes from members only.
  const canEdit = !!ch?.members.includes(snap.me);

  const patch = (id: string, change: Partial<ListItem>) => send({ t: 'listItem', channelId, id, patch: change });

  const add = () => {
    if (!title.trim()) return;
    send({ t: 'listItem', channelId, id: crypto.randomUUID(), patch: { title: title.trim() } });
    setTitle('');
  };

  return (
    <Panel title="List" sub={ch ? `${ch.kind === 'dm' ? '' : '#'}${channelLabel(ch, snap.users, snap.me)}` : ''} onClose={onClose}>
      <div className="panel-scroll pad">
        {canEdit ? (
          <form className="task-add" onSubmit={(e) => { e.preventDefault(); add(); }}>
            <input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} placeholder="Add a task" aria-label="Add a task" />
            <button className="send-btn" disabled={!title.trim()}>Add</button>
          </form>
        ) : <p className="muted small">Join the channel to change its list.</p>}
        {items.length === 0 && (
          <div className="empty">
            <div className="empty-mark" aria-hidden><Icon n="checkSquare" size={28} /></div>
            <h3>No tasks yet</h3>
            <p className="muted">Everyone in this conversation shares this list. Tasks assigned to you also show in My tasks.</p>
          </div>
        )}
        {items.length > 0 && COLUMNS.map((col) => {
          const colItems = items.filter((it) => it.status === col.status);
          return (
            <section
              key={col.status}
              aria-label={col.label}
              className={`list-col ${overCol === col.status && drag ? 'dnd-over' : ''}`}
              onDragOver={(e) => { if (drag) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setOverCol(col.status); } }}
              onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOverCol(null); }}
              onDrop={(e) => {
                e.preventDefault();
                const it = items.find((x) => x.id === drag);
                if (it && it.status !== col.status) patch(it.id, { status: col.status });
                setDrag(null); setOverCol(null);
              }}
            >
              <h4>{col.label} <span>{colItems.length}</span></h4>
              {colItems.length === 0 && drag && <p className="muted small list-drop">Drop here</p>}
              <ul role="list">
                {colItems.map((it) => (
                  <Task
                    key={it.id}
                    it={it}
                    members={members}
                    canEdit={canEdit}
                    patch={(change) => patch(it.id, change)}
                    remove={() => send({ t: 'listItem', channelId, id: it.id, remove: true })}
                    dragging={drag === it.id}
                    onDrag={(on) => { setDrag(on ? it.id : null); if (!on) setOverCol(null); }}
                  />
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </Panel>
  );
}
