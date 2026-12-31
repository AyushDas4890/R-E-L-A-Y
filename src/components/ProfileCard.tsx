// A person, as everyone in the workspace sees them: banner, photo, what they do and where to find them. The same card
// opens from a name in a chat and is the preview in settings.
import { useEffect, useState, type ReactNode } from 'react';
import { useRelayCtx } from '../ctx.ts';
import { linkName, localTime } from '../profile.ts';
import type { User } from '../types.ts';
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
  const there = user.tz ? localTime(user.tz, now) : null;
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
            </ProfileCard>
          </Popover>
        </span>
      )}
    </>
  );
}
