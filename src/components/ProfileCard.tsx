// A person, as everyone in the workspace sees them. The small card opens from a name in a chat and is the preview in
// settings; from there the full profile has their experience, education and skills, and what you have in common.
import { clockOptions } from '../personal.ts';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useRelayCtx } from '../ctx.ts';
import { alsoKnow, linkName, localTime, yearsOf } from '../profile.ts';
import { trapTab } from '../trapTab.ts';
import type { Stint, User } from '../types.ts';
import { Avatar } from './Avatar.tsx';
import { Banner } from './Banner.tsx';
import { Icon } from './Icon.tsx';
import { Popover, usePopover } from './ui/Popover.tsx';
import '../profile.css';

export function StatusNote({ user }: { user: User }) {
  const { emoji, text } = user.status ?? { emoji: '', text: '' };
  return emoji || text ? <p className="pf-note">{emoji && <span>{emoji}</span>}{text && <span>{text}</span>}</p> : null;
}

// Where they are and what time it is there. The time moves while it is on screen.
export function Whereabouts({ user, self }: { user: User; self?: boolean }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if (!user.tz) return;
    const t = window.setInterval(() => setNow(new Date()), 20_000);
    return () => window.clearInterval(t);
  }, [user.tz]);
  const there = user.tz ? localTime(user.tz, now, undefined, clockOptions()) : null;
  if (!user.place && !there) return null;
  return (
    <>
      {user.place && <span className="pf-fact"><Icon n="globe" size={14} />{user.place}</span>}
      {there && <span className="pf-fact"><Icon n="clock" size={14} />{there.time}{!self && <span className="muted">, {there.gap}</span>}</span>}
    </>
  );
}

export const ProfileLinks = ({ user }: { user: User }) => (user.links?.length
  ? <p className="pf-links">{user.links.map((l) => <a key={l.href} href={l.href} target="_blank" rel="noopener noreferrer nofollow" title={l.href}><Icon n="link" size={13} />{linkName(l.href)}</a>)}</p>
  : null);

const FEW_SKILLS = 4;
export const hasBackground = (u: User): boolean => !!(u.work?.length || u.study?.length || u.skills?.length);

const Stints = ({ title, list }: { title: string; list: Stint[] | undefined }) => (list?.length ? (
  <section className="pf-part">
    <h4>{title}</h4>
    <ul>{list.map((s, i) => (
      <li key={i} className="pf-stint">
        <span className="pf-stint-mark" aria-hidden>{(s.where || s.what).slice(0, 1).toUpperCase()}</span>
        <div><b>{s.what || s.where}</b><small>{[s.what && s.where, yearsOf(s)].filter(Boolean).join(', ')}</small></div>
      </li>
    ))}</ul>
  </section>
) : null);

// Experience, education and skills. Pressing a skill shows who else here has it.
export function Background({ user, onPerson }: { user: User; onPerson?: (id: string) => void }) {
  const { snap } = useRelayCtx();
  const [skill, setSkill] = useState<string | null>(null);
  const others = skill ? alsoKnow(skill, snap.users, user.id) : [];
  return (
    <>
      {(!!user.work?.length || !!user.study?.length) && <div className="pf-stints"><Stints title="Experience" list={user.work} /><Stints title="Education" list={user.study} /></div>}
      {!!user.skills?.length && (
        <section className="pf-part">
          <h4>Skills</h4>
          <div className="pf-skills">{user.skills.map((s) => (onPerson
            ? <button key={s} type="button" aria-pressed={skill === s} onClick={() => setSkill(skill === s ? null : s)}>{s}</button>
            : <span key={s}>{s}</span>))}</div>
          {skill && (
            <div className="pf-also" role="status">
              {others.length ? <>Also {others.length === 1 ? 'knows' : 'know'} {skill}: {others.slice(0, 6).map((u) => <button key={u.id} type="button" onClick={() => { setSkill(null); onPerson?.(u.id); }}><Avatar user={u} size={22} />{u.name}</button>)}{others.length > 6 && <span className="muted">and {others.length - 6} more</span>}</> : `Nobody else here lists ${skill} yet.`}
            </div>
          )}
        </section>
      )}
    </>
  );
}

// The full profile, on top of whatever it was opened from.
export function ProfileDialog({ userId, onClose }: { userId: string; onClose: () => void }) {
  const { snap, messagePerson, openChannel } = useRelayCtx();
  const [at, setAt] = useState(userId);
  const user = snap.users[at];
  const self = at === snap.me;
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    // On window: a press on plain text leaves the focus outside of the dialog.
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close.current(); } };
    window.addEventListener('keydown', esc, true);
    return () => { window.removeEventListener('keydown', esc, true); if (opener?.isConnected) opener.focus({ preventScroll: true }); };
  }, []);
  useEffect(() => { box.current?.focus({ preventScroll: true }); box.current?.scrollTo(0, 0); }, [at]);
  if (!user) return null;
  const own = (e: { stopPropagation: () => void }) => e.stopPropagation();
  const shared = self ? [] : Object.values(snap.channels).filter((c) => c.kind !== 'dm' && !c.archived && c.members.includes(at) && c.members.includes(snap.me)).sort((a, b) => a.name.localeCompare(b.name));
  return createPortal(
    <div className="pf-scrim" onPointerDown={own} onClick={own} onContextMenu={own} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }} onKeyDown={(e) => { e.stopPropagation(); }}>
      <div ref={box} className="pf-full" role="dialog" aria-modal="true" aria-label={`${user.name}’s profile`} tabIndex={-1} onKeyDown={trapTab}>
        <Banner cover={user.cover} color={user.color} />
        <button type="button" className="icon-btn pf-full-close" aria-label="Close" onClick={onClose}><Icon n="close" size={18} /></button>
        <div className="pf-full-top">
          <span className="pf-photo"><Avatar user={user} size={104} /><i className={`pf-dot ${snap.online.includes(at) ? 'on' : ''}`} title={snap.online.includes(at) ? 'Online' : 'Away'} /></span>
          <StatusNote user={user} />
          {!self && !user.inactive && !user.bot && <button type="button" className="send-btn" onClick={() => { onClose(); messagePerson(at); }}><Icon n="message" size={14} /> Message</button>}
        </div>
        <div className="pf-full-body">
          <h3>{user.name}</h3>
          {user.title && <p className="pf-title">{user.title}</p>}
          <p className="pf-facts">{[user.handle && `@${user.handle}`, user.pronouns].filter(Boolean).map((t) => <span key={t as string} className="pf-fact muted">{t}</span>)}<Whereabouts user={user} self={self} /></p>
          {user.bio && <p className="pf-bio">{user.bio}</p>}
          <ProfileLinks user={user} />
          <Background key={at} user={user} onPerson={setAt} />
          {shared.length > 0 && (
            <section className="pf-part">
              <h4>Channels you share</h4>
              <div className="pf-skills">{shared.slice(0, 8).map((c) => <button key={c.id} type="button" onClick={() => { onClose(); openChannel(c.id); }}><Icon n={c.kind === 'private' ? 'lock' : 'hash'} size={12} /> {c.name}</button>)}{shared.length > 8 && <span>{shared.length - 8} more</span>}</div>
            </section>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

export function ProfileCard({ user, online, self, children }: { user: User; online: boolean; self?: boolean; children?: ReactNode }) {
  return (
    <article className="pf-card" aria-label={`${user.name}’s profile`}>
      <Banner cover={user.cover} color={user.color} />
      <div className="pf-card-top">
        <span className="pf-photo"><Avatar user={user} size={76} /><i className={`pf-dot ${online ? 'on' : ''}`} title={online ? 'Online' : 'Away'} /></span>
        <StatusNote user={user} />
      </div>
      <div className="pf-card-body">
        <h3>{user.name}</h3>
        {(user.handle || user.pronouns) && <p className="pf-sub">{[user.handle && `@${user.handle}`, user.pronouns].filter(Boolean).join(' · ')}</p>}
        {user.title && <p className="pf-title">{user.title}</p>}
        {user.bio && <p className="pf-bio">{user.bio}</p>}
        {(user.place || user.tz) && <p className="pf-facts"><Whereabouts user={user} self={self} /></p>}
        {!!user.skills?.length && <p className="pf-skills">{user.skills.slice(0, FEW_SKILLS).map((s) => <span key={s}>{s}</span>)}{user.skills.length > FEW_SKILLS && <span>+{user.skills.length - FEW_SKILLS}</span>}</p>}
        <ProfileLinks user={user} />
        {user.inactive && <p className="pf-sub">No longer in this workspace.</p>}
        {children && <div className="pf-card-actions">{children}</div>}
      </div>
    </article>
  );
}

// A name or photo that opens the person's card. The card is drawn elsewhere on the page, but React still sends its
// presses through here, so they are kept from the message underneath.
export function PersonButton({ user, className = '', quiet, children }: { user: User | undefined; className?: string; quiet?: boolean; children: ReactNode }) {
  const { snap, messagePerson } = useRelayCtx();
  const pop = usePopover();
  const [full, setFull] = useState(false);
  if (!user) return <>{children}</>;
  const own = (e: { stopPropagation: () => void }) => e.stopPropagation();
  return (
    <>
      <button type="button" className={`pf-person ${className}`} aria-haspopup="dialog" aria-expanded={pop.isOpen} aria-label={quiet ? undefined : `${user.name}, open profile`} {...(quiet ? { tabIndex: -1, 'aria-hidden': true } : {})} onClick={pop.toggle}>{children}</button>
      {pop.isOpen && (
        <span onPointerDown={own} onClick={own} onKeyDown={own} onContextMenu={own}>
          <Popover anchor={pop.anchor} onClose={pop.close} width={320} label={`${user.name}’s profile`} className="pf-pop">
            <ProfileCard user={user} online={snap.online.includes(user.id)} self={user.id === snap.me}>
              {user.id !== snap.me && !user.inactive && <button type="button" className="send-btn" onClick={() => { pop.close(); messagePerson(user.id); }}><Icon n="message" size={14} /> Message</button>}
              {!user.bot && <button type="button" className="ghost-btn" onClick={() => { pop.close(); setFull(true); }}>Full profile</button>}
            </ProfileCard>
          </Popover>
        </span>
      )}
      {full && <ProfileDialog userId={user.id} onClose={() => setFull(false)} />}
    </>
  );
}
