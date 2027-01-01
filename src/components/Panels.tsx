import { follows, unreadReplies } from '../threads.ts';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useRelayCtx } from '../ctx.ts';
import { channelLabel, renderCanvas } from '../format.tsx';
import { canPost, gistOf, isAdmin } from '../premium.ts';
import { channelSlug } from '../channelName.ts';
import { confirmDialog, promptDialog } from '../dialogs.ts';
import { personLabel } from '../sidebar.ts';
import { RoleLimit } from './RolesTab.tsx';
import { Composer } from './Composer.tsx';
import { MessageList, MessageRow } from './MessageList.tsx';
import { Avatar } from './Avatar.tsx';
import { PersonButton } from './ProfileCard.tsx';
import { Icon } from './Icon.tsx';

// The frame every side panel shares: a title with where it belongs, its actions, and close. Focus moves in when it
// opens (unless a field inside took it) and goes back to what opened it when it closes.
export function Panel({ title, sub, className = '', actions, onClose, children }: { title: string; sub?: string; className?: string; actions?: ReactNode; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(() => {
    if (ref.current && !ref.current.contains(document.activeElement)) ref.current.focus({ preventScroll: true });
    // Only when the closing panel had the focus, which then falls to the page; anything clicked meanwhile keeps it.
    return () => { setTimeout(() => { if (document.activeElement === document.body && opener?.isConnected) opener.focus({ preventScroll: true }); }, 0); };
  }, [opener]);
  return (
    <aside ref={ref} tabIndex={-1} className={`panel ${className}`} aria-label={sub ? `${title}, ${sub}` : title}>
      <header>
        <h3>{title}{sub && <small>{sub}</small>}</h3>
        <div>
          {actions}
          <button className="icon-btn panel-close" aria-label={`Close ${title.toLowerCase()}`} title="Close (Esc)" onClick={onClose}>×</button>
        </div>
      </header>
      {children}
    </aside>
  );
}

const whereOf = (snap: ReturnType<typeof useRelayCtx>['snap'], channelId: string) => {
  const ch = snap.channels[channelId];
  return ch ? `${ch.kind === 'dm' ? '' : '#'}${channelLabel(ch, snap.users, snap.me)}` : '';
};

// A touch keyboard would cover half of what was just opened, so a field takes focus by itself only beside a pointer.
const hasPointer = () => window.matchMedia('(hover: hover)').matches;

export function ThreadPanel({ parentId, onClose }: { parentId: string; onClose: () => void }) {
  const { snap, send } = useRelayCtx();
  const parent = snap.messages.find((m) => m.id === parentId);
  const replies = snap.messages.filter((m) => m.threadId === parentId);
  const unread = unreadReplies(replies, snap.me, parentId, snap.prefs?.threads, snap.threadsSince ?? 0);
  // Looking at a thread reads it; only while the tab is in front.
  useEffect(() => {
    const read = () => { if (unread > 0 && document.visibilityState === 'visible') send({ t: 'threadRead', id: parentId }); };
    read();
    document.addEventListener('visibilitychange', read);
    return () => document.removeEventListener('visibilitychange', read);
  }, [unread > 0, replies.length, parentId, send]);
  if (!parent) {
    return (
      <Panel title="Thread" onClose={onClose}>
        <div className="empty">
          <div className="empty-mark" aria-hidden><Icon n="message" size={28} /></div>
          <h3>This message isn’t here any more</h3>
          <p className="muted">It was deleted, or it is older than what this page has loaded.</p>
        </div>
      </Panel>
    );
  }
  const following = follows(parent, replies, snap.me, snap.prefs?.threads, snap.groups);
  return (
    <Panel
      title="Thread"
      sub={whereOf(snap, parent.channelId)}
      onClose={onClose}
      actions={<>
        <button className="ghost-btn" aria-pressed={following} title={following ? 'Stop hearing about new replies' : 'Hear about new replies'} onClick={() => send({ t: 'threadFollow', id: parentId, on: !following })}>
          <Icon n={following ? 'bell' : 'bellOff'} /> {following ? 'Following' : 'Follow'}
        </button>
        {replies.length > 0 && <button className="icon-btn" aria-label="Summarize" title="Post a summary in this thread" onClick={() => send({ t: 'send', channelId: parent.channelId, text: '/summarize', threadId: parentId })}>
          <Icon n="sparkles" />
        </button>}
      </>}
    >
      <div className="panel-scroll thread-scroll">
        <MessageRow m={parent} compact={false} inThread />
        <div className="day-divider thread-count"><span>{replies.length === 0 ? 'No replies yet' : `${replies.length} ${replies.length === 1 ? 'reply' : 'replies'}`}</span></div>
        <MessageList messages={replies} inThread sameDayAs={parent.ts} />
      </div>
      {snap.channels[parent.channelId]?.archived ? <p className="muted pad">This channel is archived, so the thread is closed.</p> : <Composer key={parentId} channelId={parent.channelId} threadId={parentId} placeholder="Reply in thread" autoFocus={hasPointer()} />}
    </Panel>
  );
}

export function CanvasPanel({ channelId, onClose }: { channelId: string; onClose: () => void }) {
  const { snap, send, online } = useRelayCtx();
  const content = snap.canvases[channelId] ?? '';
  const [draft, setDraft] = useState(content);
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    if (!editing) setDraft(content);
  }, [content, editing, channelId]);

  useEffect(() => {
    if (!editing || !online || draft === content) return;
    const t = setTimeout(() => send({ t: 'canvas', channelId, content: draft }), 500);
    return () => clearTimeout(t);
  }, [draft, editing, channelId, online]);

  // What was typed in the half second before Done or close is sent right away instead of being dropped.
  const flush = useRef(() => {});
  flush.current = () => { if (editing && draft !== content) send({ t: 'canvas', channelId, content: draft }); };
  useEffect(() => () => flush.current(), []);
  // Offline there is nowhere to put it yet, so the text stays in the field.
  const stuck = !online && draft !== content;
  const done = () => { if (stuck) return; flush.current(); setEditing(false); };

  return (
    <Panel
      title="Canvas"
      sub={whereOf(snap, channelId)}
      className="canvas"
      onClose={onClose}
      actions={
        <>
          {editing && <span className="panel-state" role="status">{!online ? 'Reconnecting' : draft === content ? 'Saved' : 'Saving'}</span>}
          {(editing || content) && <button className="ghost-btn" disabled={editing && stuck} onClick={() => (editing ? done() : setEditing(true))}>{editing ? 'Done' : 'Edit'}</button>}
        </>
      }
    >
      <div className="panel-scroll">
        {editing ? (
          <textarea
            className="canvas-editor"
            autoFocus
            aria-label="Canvas text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            // The first Escape ends editing, the next one closes the panel.
            onKeyDown={(e) => { if (e.key === 'Escape' && !e.nativeEvent.isComposing) { e.preventDefault(); done(); } }}
            placeholder={'# Title\n## Heading\n- Bullet\nPlain text with **bold**, _italic_ and `code`'}
          />
        ) : content ? (
          <div className="canvas-doc">{renderCanvas(content, snap.users)}</div>
        ) : (
          <div className="empty">
            <div className="empty-mark" aria-hidden><Icon n="file" size={28} /></div>
            <h3>Nothing written yet</h3>
            <p className="muted">One shared page for plans and notes. Everyone in this conversation can read and edit it.</p>
            <button className="send-btn" onClick={() => setEditing(true)}>Start writing</button>
          </div>
        )}
      </div>
    </Panel>
  );
}

export function DetailsPanel({ channelId, onClose }: { channelId: string; onClose: () => void }) {
  const { snap, send, openThread } = useRelayCtx();
  const ch = snap.channels[channelId];
  if (!ch) return null;
  const pins = snap.messages.filter((m) => m.channelId === channelId && m.pinned);
  const amMember = ch.members.includes(snap.me);
  const admin = isAdmin(snap.users[snap.me]);
  const invitable = Object.values(snap.users).filter((u) => !u.bot && !u.inactive && !ch.members.includes(u.id) && (admin || u.role !== 'guest'));
  const section = snap.sections.find((sec) => sec.channelIds.includes(channelId));
  const moveToSection = (sectionId: string) =>
    send({
      t: 'sections',
      sections: snap.sections.map((sec) => ({
        ...sec,
        channelIds: sec.id === sectionId ? [...sec.channelIds.filter((id) => id !== channelId), channelId] : sec.channelIds.filter((id) => id !== channelId),
      })),
    });
  const mayRename = ch.kind !== 'dm' && !ch.archived && (snap.myPermissions.includes('manageWorkspace') || ch.createdBy === snap.me);
  const mayTopic = ch.kind !== 'dm' && amMember && canPost(ch, snap.users[snap.me]);
  const editTopic = async () => {
    const topic = await promptDialog({ title: `Topic of #${ch.name}`, label: 'What is this channel about?', defaultValue: ch.topic, confirmLabel: 'Save' });
    if (topic !== null) send({ t: 'channelEdit', channelId, topic });
  };
  const rename = async () => {
    const taken = (v: string) => Object.values(snap.channels).some((c) => c.kind !== 'dm' && c.id !== channelId && c.name === channelSlug(v));
    const name = await promptDialog({ title: `Rename #${ch.name}`, label: 'Channel name', defaultValue: ch.name, confirmLabel: 'Rename', validate: (v) => (!channelSlug(v) ? 'Use letters a to z or numbers.' : taken(v) ? `#${channelSlug(v)} already exists.` : '') });
    if (name) send({ t: 'channelEdit', channelId, name });
  };
  // Nobody can walk back into a private channel by themselves.
  const leave = async () => {
    if (ch.kind === 'private' && !(await confirmDialog({ title: `Leave #${ch.name}?`, message: 'It is private: you can only come back if someone in it adds you.', confirmLabel: 'Leave', danger: true }))) return;
    send({ t: 'leave', channelId });
  };
  return (
    <Panel title="Details" sub={whereOf(snap, channelId)} onClose={onClose}>
      <div className="panel-scroll pad">
        {ch.kind !== 'dm' && <>
          <h4>Topic</h4>
          <p className="panel-topic">{ch.topic || <span className="muted">No topic yet.</span>}</p>
          {(mayTopic || mayRename) && (
            <div className="panel-row">
              {mayTopic && <button className="ghost-btn" onClick={() => void editTopic()}><Icon n="pencil" size={13} /> {ch.topic ? 'Edit topic' : 'Add a topic'}</button>}
              {mayRename && <button className="ghost-btn" onClick={() => void rename()}><Icon n="hash" size={13} /> Rename channel</button>}
            </div>
          )}
        </>}
        <h4>Pinned <span>{pins.length}</span></h4>
        {pins.length === 0 && <p className="muted">Nothing pinned yet.</p>}
        {pins.map((p) => (
          <button key={p.id} className="pin-item" onClick={() => openThread(p.id)}>
            <strong>{snap.users[p.userId]?.name ?? 'Unknown'}</strong>
            <span>{gistOf(p, snap.users) || 'Shared a file'}</span>
          </button>
        ))}
        {ch.kind !== 'dm' && (
          <>
            <h4>Sidebar section</h4>
            <select aria-label="Sidebar section" value={section?.id ?? ''} onChange={(e) => moveToSection(e.target.value)}>
              <option value="">Channels (default)</option>
              {snap.sections.map((sec) => <option key={sec.id} value={sec.id}>{sec.name}</option>)}
            </select>
          </>
        )}
        {ch.kind !== 'dm' && admin && (
          <>
            <h4>Who can post</h4>
            <select aria-label="Who can post" value={ch.postingPolicy ?? 'everyone'} onChange={(e) => send({ t: 'channelPolicy', channelId, postingPolicy: e.target.value as 'everyone' | 'admins' })}>
              <option value="everyone">Everyone</option>
              <option value="admins">Admins only (announcement channel)</option>
            </select>
          </>
        )}
        {ch.kind !== 'dm' && snap.myPermissions.includes('manageWorkspace') && <div className="panel-group"><RoleLimit what="channel" value={ch.roles} onChange={(roles) => send({ t: 'channelRoles', channelId, roles })} /></div>}
        <h4>Members <span>{ch.members.filter((id) => !snap.users[id]?.bot).length}</span></h4>
        {ch.members.map((id) => (
          <div key={id} className="member">
            <Avatar user={snap.users[id]} size={24} online={snap.online.includes(id)} /> <PersonButton user={snap.users[id]} className="member-name">{personLabel(snap.users[id], snap.users)}</PersonButton>
            {snap.users[id]?.role === 'guest' && <span className="badge">guest</span>}
            <small>{snap.users[id]?.title}</small>
          </div>
        ))}
        {ch.kind !== 'dm' && amMember && snap.users[snap.me]?.role !== 'guest' && invitable.length > 0 && (
          <select aria-label="Add someone to this channel" value="" onChange={(e) => e.target.value && send({ t: 'addMember', channelId, userId: e.target.value })}>
            <option value="">Add someone…</option>
            {invitable.map((u) => <option key={u.id} value={u.id}>{u.name}{u.role === 'guest' ? ' (guest)' : ''}</option>)}
          </select>
        )}
        {ch.kind !== 'dm' && (
          <button className="ghost-btn danger panel-group" onClick={() => void (amMember ? leave() : send({ t: 'join', channelId }))}>
            {amMember ? 'Leave channel' : 'Join channel'}
          </button>
        )}
      </div>
    </Panel>
  );
}
