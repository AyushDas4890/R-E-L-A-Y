// The first page of settings: your profile the way others meet it, what is still missing, and your details.
import { useState, type DragEvent } from 'react';
import { useRelayCtx } from '../../ctx.ts';
import { toast } from '../../dialogs.ts';
import { profileSteps, type PictureKind, type ProfileStep } from '../../profile.ts';
import type { User } from '../../types.ts';
import { Avatar } from '../Avatar.tsx';
import { Banner } from '../Banner.tsx';
import { Icon } from '../Icon.tsx';
import { Background, hasBackground, ProfileLinks, StatusNote, Whereabouts } from '../ProfileCard.tsx';

export interface PictureTools { can: boolean; busy: PictureKind | null; pick: (kind: PictureKind) => void; edit: (kind: PictureKind, file: File) => void; remove: (kind: PictureKind) => void }

export function AccountTab({ me, pictures, onEdit }: { me: User; pictures: PictureTools; onEdit: (field?: ProfileStep['id'] | 'status') => void }) {
  const { snap } = useRelayCtx();
  const [over, setOver] = useState(false);
  const steps = profileSteps(me);
  const done = steps.filter((s) => s.done).length;
  const role = snap.roles.find((r) => r.id === (me.customRole ?? me.role))?.name ?? 'Member';
  const counts = [
    { n: Object.values(snap.channels).filter((c) => c.kind !== 'dm' && !c.archived && c.members.includes(snap.me)).length, one: 'channel', many: 'channels' },
    { n: snap.teamspaces.filter((s) => s.kind === 'default' || s.members[snap.me]).length, one: 'space', many: 'spaces' },
    { n: snap.pages.filter((p) => p.createdBy === snap.me && !p.trashed).length, one: 'page made', many: 'pages made' },
    { n: Object.values(snap.users).filter((u) => !u.bot && !u.inactive && u.id !== snap.me).length, one: 'teammate', many: 'teammates' },
  ];
  const copy = (text: string, what: string) => navigator.clipboard.writeText(text).then(() => toast(`${what} copied.`), () => toast('The browser blocked copying.', 'error'));
  const drop = (e: DragEvent) => {
    setOver(false);
    const file = [...e.dataTransfer.files].find((f) => f.type.startsWith('image/'));
    if (!file) return;
    e.preventDefault();
    pictures.edit('cover', file);
  };
  return (
    <section className="st-page">
      <h2 className="sr-only">Account</h2>
      <div className={`st-hero ${over ? 'over' : ''}`} onDragOver={(e) => { if (pictures.can && e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true); } }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false); }} onDrop={pictures.can ? drop : undefined}>
        <div className="st-hero-banner">
          <Banner cover={me.cover} color={me.color} />
          <div className="st-hero-change">
            {pictures.can && <button type="button" disabled={pictures.busy === 'cover'} onClick={() => pictures.pick('cover')}><Icon n="image" size={14} /> {pictures.busy === 'cover' ? 'Saving…' : 'Upload a banner'}</button>}
            <button type="button" onClick={() => onEdit('banner')}><Icon n="grid" size={14} /> Choose one</button>
          </div>
          {over && <p className="st-drop">Drop it to make it your banner</p>}
        </div>
        <div className="st-hero-row">
          <button type="button" className="pf-photo st-hero-photo" disabled={!pictures.can} aria-label="Change your photo" title={pictures.can ? 'Change your photo' : undefined} onClick={() => pictures.pick('photo')}>
            <Avatar user={me} size={124} />
            {pictures.can && <span className="st-photo-veil">{pictures.busy === 'photo' ? 'Saving…' : 'Change'}</span>}
            <i className={`pf-dot ${snap.online.includes(snap.me) ? 'on' : ''}`} />
          </button>
          <StatusNote user={me} />
          <button type="button" className="send-btn" onClick={() => onEdit()}>Edit profile</button>
        </div>
        <div className="st-hero-words">
          <p className="st-hero-name">{me.name}</p>
          {(me.title || me.pronouns) && <p className="st-hero-title">{[me.title, me.pronouns].filter(Boolean).join(' · ')}</p>}
          {me.bio && <p className="pf-bio">{me.bio}</p>}
          {(me.place || me.tz) && <p className="pf-facts"><Whereabouts user={me} self /></p>}
          <ProfileLinks user={me} />
        </div>
        {hasBackground(me) && <div className="st-hero-more"><Background user={me} /></div>}
        <dl className="st-counts">{counts.map((c) => <div key={c.many}><dt>{c.n === 1 ? c.one : c.many}</dt><dd>{c.n}</dd></div>)}</dl>
      </div>

      {done < steps.length && (
        <div className="st-steps">
          <div className="st-steps-head"><h3>Help people know you</h3><span className="muted">{done} of {steps.length} done</span></div>
          <div className="st-bar" role="progressbar" aria-label="Profile" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={done}>{steps.map((s, i) => <i key={s.id} className={i < done ? 'on' : ''} />)}</div>
          <div className="st-step-list">
            {steps.filter((s) => !s.done).map((s) => (
              <button key={s.id} type="button" className="ghost-btn" onClick={() => (s.id === 'photo' && pictures.can ? pictures.pick('photo') : onEdit(s.id))}><Icon n="plus" size={13} /> {s.label}</button>
            ))}
          </div>
        </div>
      )}

      <h3 className="st-h">Your details</h3>
      <dl className="st-details">
        <div><dt>Handle</dt><dd>{me.handle ? `@${me.handle}` : 'None yet'}<small>The same in every workspace. Change it on Home, under Connections.</small></dd>{me.handle && <button type="button" className="ghost-btn" onClick={() => void copy(`@${me.handle}`, 'Handle')}><Icon n="copy" size={13} /> Copy</button>}</div>
        {me.email && <div><dt>Email</dt><dd>{me.email}<small>Only you and admins can see it.</small></dd><button type="button" className="ghost-btn" onClick={() => void copy(me.email!, 'Email')}><Icon n="copy" size={13} /> Copy</button></div>}
        <div><dt>Role</dt><dd>{role} in {snap.workspace.name}</dd></div>
      </dl>
    </section>
  );
}
