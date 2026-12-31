// The shorter settings pages: Messages, Accessibility, Privacy and the workspace.
import { useRelayCtx } from '../../ctx.ts';
import { confirmDialog, toast } from '../../dialogs.ts';
import { seesAdminTab } from '../../adminTabs.ts';
import { clockOptions, setPersonal, usePersonal } from '../../personal.ts';
import type { User } from '../../types.ts';
import { Avatar } from '../Avatar.tsx';
import { PersonButton } from '../ProfileCard.tsx';
import { Go, Pick, Row, Toggle } from './parts.tsx';

const mod = /mac|iphone|ipad/i.test(navigator.platform) ? '⌘' : 'Ctrl';

export function MessagesTab() {
  const p = usePersonal();
  const now = new Date().toLocaleTimeString([], clockOptions());
  return (
    <section className="st-page">
      <h2 className="st-title">Messages</h2>
      <p className="st-lead">How writing and reading work for you, in this browser.</p>
      <h3 className="st-h">Writing</h3>
      <div className="st-list">
        <Row icon="send" label="The Enter key" hint={p.enterSends ? 'Enter sends. Shift and Enter starts a new line.' : `Enter starts a new line. ${mod} and Enter sends.`}>
          <Pick label="The Enter key" value={p.enterSends ? 'send' : 'line'} list={[['send', 'Sends'], ['line', 'New line']]} onPick={(v) => setPersonal({ enterSends: v === 'send' })} />
        </Row>
      </div>
      <h3 className="st-h">Reading</h3>
      <div className="st-list">
        <Row icon="clock" label="Clock" hint={`Times in chats and reminders look like ${now}.`}>
          <Pick label="Clock" value={p.clock} list={[['auto', 'Automatic'], ['12', '12-hour'], ['24', '24-hour']]} onPick={(clock) => setPersonal({ clock })} />
        </Row>
        <Toggle icon="link" label="Link previews" hint="Show the title and picture of a page someone links to." on={p.previews} onChange={(previews) => setPersonal({ previews })} />
      </div>
    </section>
  );
}

export function AccessibilityTab() {
  const p = usePersonal();
  const { snap } = useRelayCtx();
  const me = snap.users[snap.me];
  return (
    <section className="st-page">
      <h2 className="st-title">Accessibility</h2>
      <p className="st-lead">Make Relay easier to read and calmer to look at, in this browser.</p>
      <div className="st-sample msg" aria-label="Sample message">
        <Avatar user={me} size={36} />
        <div><strong>{me?.name ?? 'You'}</strong><div className="text">Messages will look like this, <a href="#sample" onClick={(e) => e.preventDefault()}>links included</a>.</div></div>
      </div>
      <div className="st-list">
        <Row icon="message" label="Text size in messages">
          <Pick label="Text size in messages" value={p.textSize} list={[['s', 'Small'], ['m', 'Normal'], ['l', 'Large'], ['xl', 'Larger']]} onPick={(textSize) => setPersonal({ textSize })} />
        </Row>
        <Toggle icon="link" label="Underline links" hint="So they stand out without relying on colour." on={p.underline} onChange={(underline) => setPersonal({ underline })} />
        <Toggle icon="sparkles" label="Less motion" hint="Turns off animations. Relay also follows this setting on your device." on={p.motion === 'less'} onChange={(on) => setPersonal({ motion: on ? 'less' : 'auto' })} />
      </div>
      <p className="st-hint st-after">Everything works from the keyboard too. The keys are under Shortcuts.</p>
    </section>
  );
}

const TRACES = ['relay.recent', 'relay.recentEmoji'];

export function PrivacyTab({ me }: { me: User }) {
  const { snap, send, connections } = useRelayCtx();
  const blocked = connections?.blocked ?? [];
  const forget = () => {
    try { for (const k of TRACES) localStorage.removeItem(k); } catch { /* nothing was kept */ }
    toast('Recent searches and emoji are cleared.');
  };
  const erase = async () => {
    if (await confirmDialog({ title: `Delete your account in ${snap.workspace.name}?`, message: 'Your messages stay but show "Deleted user", and your saved items, reminders and settings here are erased. This cannot be undone.', confirmLabel: 'Delete account', danger: true })) send({ t: 'deleteMyAccount' });
  };
  return (
    <section className="st-page">
      <h2 className="st-title">Privacy</h2>
      <p className="st-lead">What others can see, and who can’t reach you.</p>
      <h3 className="st-h">Who sees what</h3>
      <div className="st-list">
        <Row icon="user" label="Your profile" hint={`Everyone in ${snap.workspace.name}: name, photo, banner, status and what you wrote about yourself.`} />
        <Row icon="inbox" label="Your email address" hint="Only you, and the admins of this workspace." />
        <Row icon="message" label="Direct messages" hint="Only the people in them. Someone you aren’t connected to has to ask first." />
        <Toggle icon="clock" label="Your local time" hint={me.tz ? 'Teammates see what time it is for you.' : 'Hidden.'} on={!!me.tz} onChange={(on) => send({ t: 'profile', tz: on ? Intl.DateTimeFormat().resolvedOptions().timeZone : '' })} />
      </div>
      <h3 className="st-h">Blocked people</h3>
      {blocked.length === 0 ? <p className="st-hint">Nobody. You can block someone on Home, under Connections.</p> : (
        <div className="st-list">{blocked.map((b) => (
          <div key={b.id} className="st-way"><Avatar user={{ id: b.id, name: b.name, color: '#8a8f98', title: '', status: { emoji: '', text: '' }, avatarUrl: b.avatarUrl }} size={40} /><div><b>{b.name}</b><small>@{b.handle}</small></div><button type="button" className="ghost-btn" onClick={() => send({ t: 'block', userId: b.id, on: false })}>Unblock</button></div>
        ))}</div>
      )}
      <h3 className="st-h">Your data</h3>
      <div className="st-list">
        <Go icon="search" label="Clear recent searches and emoji" hint="They are only kept in this browser." onClick={forget} />
        <Go icon="trash" label="Delete my account here" hint={`Removes you from ${snap.workspace.name} for good. Your messages stay without your name.`} danger onClick={() => void erase()} />
      </div>
    </section>
  );
}

export type Place = 'invite' | 'spaces' | 'plan' | 'admin' | 'members' | 'roles';
export function WorkspaceTab({ me, onGo }: { me: User; onGo: (to: Place) => void }) {
  const { snap, send } = useRelayCtx();
  const people = Object.values(snap.users).filter((u) => !u.bot && !u.inactive);
  const leads = people.filter((u) => u.role === 'owner' || u.role === 'admin').sort((a, b) => Number(b.role === 'owner') - Number(a.role === 'owner') || a.name.localeCompare(b.name));
  const role = snap.roles.find((r) => r.id === (me.customRole ?? me.role))?.name ?? 'Member';
  const leave = async () => {
    if (await confirmDialog({ title: `Leave ${snap.workspace.name}?`, message: 'You can rejoin later if it is open or you have an invite.', confirmLabel: 'Leave', danger: true })) send({ t: 'leaveWorkspace' });
  };
  const may = (tab: 'members' | 'roles') => seesAdminTab(snap.myPermissions, tab);
  return (
    <section className="st-page">
      <h2 className="sr-only">Workspace</h2>
      <div className="st-space">
        <span className="ws-tile" style={{ background: snap.workspace.color }} aria-hidden>{snap.workspace.name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase()}</span>
        <div><p className="st-hero-name">{snap.workspace.name}</p><p className="st-hero-title">{people.length} {people.length === 1 ? 'person' : 'people'}, {people.filter((u) => snap.online.includes(u.id)).length} online. You are {/^[aeiou]/i.test(role) ? 'an' : 'a'} {role.toLowerCase()}.</p></div>
      </div>
      <h3 className="st-h">Who looks after it</h3>
      <div className="st-leads">{leads.map((u) => <PersonButton key={u.id} user={u} className="st-lead-person"><Avatar user={u} size={32} online={snap.online.includes(u.id)} /><span><b>{u.name}</b><small>{u.role === 'owner' ? 'Owner' : 'Admin'}</small></span></PersonButton>)}</div>
      <h3 className="st-h">Manage</h3>
      <div className="st-list">
        <Go icon="userPlus" label="Invite people" hint="Send a link to join." onClick={() => onGo('invite')} />
        <Go icon="sitemap" label="Spaces" hint="Where pages, databases and whiteboards live." onClick={() => onGo('spaces')} />
        {may('members') && <Go icon="users" label="Members" hint="Change a role, or remove someone." onClick={() => onGo('members')} />}
        {may('roles') && <Go icon="shield" label="Roles and permissions" hint="What each role may do." onClick={() => onGo('roles')} />}
        {snap.myPermissions.includes('manageWorkspace') && <Go icon="settings" label="Admin console" hint="Policies, analytics, the audit log and exports." onClick={() => onGo('admin')} />}
        <Go icon="gem" label="Plan" onClick={() => onGo('plan')} />
        <Go icon="logout" label="Leave this workspace" danger onClick={() => void leave()} />
      </div>
    </section>
  );
}
