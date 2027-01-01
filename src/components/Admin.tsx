import { useEffect, useState } from 'react';
import type { UserGroup } from '../types.ts';
import type { Permission } from '../roles.ts';
import { roleIdOf } from '../roles.ts';
import { useRelayCtx } from '../ctx.ts';
import { channelLabel, timeLabel } from '../format.tsx';
import { inviteEnds, inviteWorks } from '../premium.ts';
import { trapTab } from '../trapTab.ts';
import { Modal } from './Modals.tsx';
import { confirmDialog, toast } from '../dialogs.ts';
import { Icon } from './Icon.tsx';
import { ImportTab } from './ImportTab.tsx';
import { RolesTab } from './RolesTab.tsx';
import { ADMIN_TABS as TABS, type AdminTab } from '../adminTabs.ts';

type Tab = AdminTab;

// `start` opens a given tab (the sidebar's "Manage members" and "Permissions & access"); one the person can't
// see falls back to their first tab.
export function AdminModal({ onClose, start }: { onClose: () => void; start?: AdminTab }) {
  const { snap, send } = useRelayCtx();
  const mine = new Set(snap.myPermissions);
  const tabs = TABS.filter((t) => t.needs.some((p) => mine.has(p)));
  const [picked, setTab] = useState<Tab>(start ?? tabs[0]?.id ?? 'members');
  const tab = tabs.some((t) => t.id === picked) ? picked : tabs[0]?.id;
  const flagCount = snap.admin?.flags.length ?? 0;
  return (
    <Modal title="Admin console" onClose={onClose} wide tall actions={mine.has('manageWorkspace') && <button className="ghost-btn" onClick={() => send({ t: 'export' })}><Icon n="file" size={14} /> Export all data</button>}>
      <nav className="tabs" aria-label="Admin console">
        {tabs.map((t) => (
          <button key={t.id} className={tab === t.id ? 'on' : ''} aria-current={tab === t.id ? 'page' : undefined} onClick={(e) => { setTab(t.id); e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'center' }); }}>
            {t.label}
            {t.id === 'flags' && flagCount > 0 && <b className="tab-count">{flagCount}</b>}
          </button>
        ))}
      </nav>
      {tab === 'analytics' && <AnalyticsTab />}
      {tab === 'members' && <MembersTab />}
      {tab === 'roles' && <RolesTab />}
      {tab === 'invites' && <InvitesTab />}
      {tab === 'groups' && <GroupsTab />}
      {tab === 'policies' && <PoliciesTab />}
      {tab === 'flags' && <FlagsTab />}
      {tab === 'audit' && <AuditTab />}
      {tab === 'import' && <ImportTab />}
    </Modal>
  );
}

function AnalyticsTab() {
  const { send, analytics } = useRelayCtx();
  useEffect(() => send({ t: 'analytics' }), []);
  if (!analytics) return <p className="muted">Loading analytics…</p>;
  const peak = Math.max(1, ...analytics.messagesByDay.map((d) => d.count));
  return (
    <div className="admin-grid">
      <div className="stats">
        <div className="stat"><b>{analytics.totalMessages}</b><small>messages</small></div>
        <div className="stat"><b>{analytics.activeUsers7d}</b><small>active in 7 days</small></div>
        <div className="stat"><b>{analytics.filesShared}</b><small>files shared</small></div>
        <div className="stat"><b>{analytics.reactions}</b><small>reactions</small></div>
      </div>
      <h4>Messages per day (last 14 days)</h4>
      <div className="bars" role="img" aria-label="Messages per day">
        {analytics.messagesByDay.map((d) => (
          <div key={d.day} className="bar" title={`${d.day}: ${d.count}`}>
            <i style={{ height: `${(d.count / peak) * 100}%` }} />
            <small>{d.day.slice(3)}</small>
          </div>
        ))}
      </div>
      <div className="admin-tops">
        <div>
          <h4>Most active channels</h4>
          {analytics.topChannels.map((c) => <div key={c.channelId} className="member">#{c.name}<small>{c.count}</small></div>)}
        </div>
        <div>
          <h4>Top posters</h4>
          {analytics.topPosters.map((u) => <div key={u.userId} className="member">{u.name}<small>{u.count}</small></div>)}
        </div>
      </div>
    </div>
  );
}

function MembersTab() {
  const { snap, send } = useRelayCtx();
  const people = Object.values(snap.users).filter((u) => !u.bot && !u.inactive);
  const removed = snap.admin?.removed ?? [];
  const holds = snap.admin?.legalHolds ?? [];
  const mine = new Set(snap.myPermissions);
  const iAmOwner = snap.users[snap.me]?.role === 'owner';
  // Roles you may hand out: never the owner's, and none holding something you can't do yourself.
  const within = (perms: Permission[]) => iAmOwner || perms.every((p) => mine.has(p));
  const givable = snap.roles.filter((r) => r.id !== 'owner' && within(r.permissions));
  const transfer = async (id: string) => {
    const u = snap.users[id];
    if (u && await confirmDialog({ title: `Make ${u.name} the owner?`, message: `${u.name} gets every permission in ${snap.workspace.name}, and you become an admin. Only they can give ownership back.`, confirmLabel: 'Transfer ownership', danger: true })) send({ t: 'transferOwnership', userId: id });
  };
  return (
    <div>
      <p className="muted small">Guests only see channels they're added to. You can give the roles whose permissions you hold yourself; ownership moves only through Transfer ownership.</p>
      {people.map((u) => {
        const current = roleIdOf(u, snap.roles);
        const currentRole = snap.roles.find((r) => r.id === current);
        const mayChange = mine.has('manageRoles') && u.id !== snap.me && u.role !== 'owner' && within(currentRole?.permissions ?? []);
        return (
          <div key={u.id} className="member wide">
            <span className={`dot ${snap.online.includes(u.id) ? 'on' : ''}`} />
            <span className="grow member-name">{u.name}{u.handle && <small className="muted"> @{u.handle}</small>}{u.id === snap.me && ' (you)'}</span>
            {mine.has('manageWorkspace') && (
              <label className="check small">
                <input type="checkbox" checked={holds.includes(u.id)} onChange={(e) => send({ t: 'legalHold', userId: u.id, on: e.target.checked })} />
                Legal hold
              </label>
            )}
            {mayChange
              ? (
                <select className="fit" aria-label={`Role of ${u.name}`} value={current} onChange={(e) => send({ t: 'assignRole', userId: u.id, roleId: e.target.value })}>
                  {givable.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                </select>
              )
              : <small className="muted">{currentRole?.name ?? 'Member'}</small>}
            {iAmOwner && u.id !== snap.me && u.role !== 'guest' && <button className="ghost-btn" onClick={() => void transfer(u.id)}>Make owner</button>}
            {u.id !== snap.me && u.role !== 'owner' && mine.has('removeMembers') && <button className="ghost-btn danger" onClick={async () => { if (await confirmDialog({ title: `Remove ${u.name}?`, message: `They are signed out of ${snap.workspace.name} at once and can't rejoin, even with an invite, until you restore them.`, confirmLabel: 'Remove', danger: true })) send({ t: 'removeMember', userId: u.id }); }}>Remove</button>}
          </div>
        );
      })}
      {removed.length > 0 && <p className="muted small">Removed people</p>}
      {removed.map((id) => (
        <div key={id} className="member wide">
          <span className="grow">{snap.users[id]?.name ?? id}</span>
          {mine.has('inviteMembers') && <button className="ghost-btn" onClick={() => send({ t: 'restoreMember', userId: id })}>Allow back in</button>}
        </div>
      ))}
      <p className="muted small">{snap.admin?.preservedCount ?? 0} edited or deleted messages preserved under legal hold. They're included in exports.</p>
    </div>
  );
}

function GroupsTab() {
  const { snap, send } = useRelayCtx();
  const [groups, setGroups] = useState<UserGroup[]>(snap.groups);
  const people = Object.values(snap.users).filter((u) => !u.bot && !u.inactive);
  const patch = (id: string, change: Partial<UserGroup>) => setGroups(groups.map((g) => (g.id === id ? { ...g, ...change } : g)));
  return (
    <div className="grid-gap">
      <p className="muted small">Mention a whole group with @handle. Groups are also used for information barriers.</p>
      {groups.map((g) => (
        <div key={g.id} className="workflow">
          <div className="row">
            <input className="group-handle" aria-label="Group handle" value={g.handle} onChange={(e) => patch(g.id, { handle: e.target.value })} placeholder="handle" />
            <input className="grow" aria-label={`Name of @${g.handle}`} value={g.name} onChange={(e) => patch(g.id, { name: e.target.value })} placeholder="Display name" />
            <button className="ghost-btn danger" onClick={() => setGroups(groups.filter((x) => x.id !== g.id))}>Delete</button>
          </div>
          <div className="chips">
            {people.map((u) => (
              <label key={u.id} className={`chip toggle ${g.members.includes(u.id) ? 'on' : ''}`}>
                <input
                  type="checkbox"
                  className="sr-only"
                  checked={g.members.includes(u.id)}
                  onChange={(e) => patch(g.id, { members: e.target.checked ? [...g.members, u.id] : g.members.filter((x) => x !== u.id) })}
                />
                {u.name}
              </label>
            ))}
          </div>
        </div>
      ))}
      <div className="row">
        <button className="ghost-btn" onClick={() => setGroups([...groups, { id: crypto.randomUUID(), handle: 'team', name: 'New group', members: [] }])}><Icon n="plus" size={14} /> Add group</button>
        <span className="spacer" />
        <button className="send-btn" onClick={() => { send({ t: 'groups', groups }); toast('Groups saved.'); }}>Save groups</button>
      </div>
    </div>
  );
}

function PoliciesTab() {
  const { snap, send } = useRelayCtx();
  const [retention, setRetention] = useState(snap.settings.retentionDays);
  const [terms, setTerms] = useState(snap.settings.terms);
  const [barriers, setBarriers] = useState(snap.settings.barriers);
  const groupName = (id: string) => snap.groups.find((g) => g.id === id)?.handle ?? '?';
  return (
    <div className="grid-gap">
      <label>Message retention
        <select value={retention} onChange={(e) => setRetention(Number(e.target.value))}>
          <option value={0}>Keep forever</option>
          <option value={30}>30 days</option>
          <option value={90}>90 days</option>
          <option value={365}>1 year</option>
          <option value={730}>2 years</option>
        </select>
      </label>
      <p className="muted small">Messages from people on legal hold are never deleted by retention.</p>
      <label>Custom terms of service
        <textarea rows={4} value={terms} onChange={(e) => setTerms(e.target.value)} placeholder="Leave empty to skip. Changing the text asks everyone to accept again." />
      </label>
      <h4>Information barriers</h4>
      {snap.groups.length < 2 && <p className="muted small">Create at least two user groups first.</p>}
      {barriers.map(([a, b], i) => (
        <div key={i} className="row">
          <span className="grow">@{groupName(a)} ⟷ @{groupName(b)}: no DMs or DM huddles</span>
          <button className="ghost-btn danger" onClick={() => setBarriers(barriers.filter((_, j) => j !== i))}>Remove</button>
        </div>
      ))}
      {snap.groups.length >= 2 && <BarrierAdder onAdd={(pair) => setBarriers([...barriers, pair])} />}
      <div className="ask-actions"><button className="send-btn" onClick={() => { send({ t: 'settings', settings: { retentionDays: retention, terms, barriers } }); toast('Policies saved.'); }}>Save policies</button></div>
    </div>
  );
}

function BarrierAdder({ onAdd }: { onAdd: (pair: [string, string]) => void }) {
  const { snap } = useRelayCtx();
  const [a, setA] = useState(snap.groups[0]?.id ?? '');
  const [b, setB] = useState(snap.groups[1]?.id ?? '');
  return (
    <div className="row barrier-add">
      <select aria-label="First group" value={a} onChange={(e) => setA(e.target.value)}>{snap.groups.map((g) => <option key={g.id} value={g.id}>@{g.handle}</option>)}</select>
      <span>⟷</span>
      <select aria-label="Second group" value={b} onChange={(e) => setB(e.target.value)}>{snap.groups.map((g) => <option key={g.id} value={g.id}>@{g.handle}</option>)}</select>
      <button className="ghost-btn" disabled={a === b} onClick={() => onAdd([a, b])}>Add barrier</button>
    </div>
  );
}

function FlagsTab() {
  const { snap, send } = useRelayCtx();
  const flags = snap.admin?.flags ?? [];
  if (flags.length === 0) return <p className="muted pad">No flagged messages. When someone reports one, it waits here for you.</p>;
  return (
    <div className="grid-gap">
      {flags.map((f) => (
        <div key={f.id} className="sched-item">
          <div>
            <strong>{snap.users[f.by]?.name} flagged a message</strong>
            <small>{snap.channels[f.channelId] ? channelLabel(snap.channels[f.channelId], snap.users, snap.me) : 'private conversation'} · {new Date(f.ts).toLocaleString()}</small>
            <p className="quote-box">{f.excerpt}</p>
            <p>Reason: {f.reason}</p>
          </div>
          <div className="stack">
            <button className="send-btn danger" onClick={() => send({ t: 'resolveFlag', id: f.id, removeMessage: true })}>Remove message</button>
            <button className="ghost-btn" onClick={() => send({ t: 'resolveFlag', id: f.id, removeMessage: false })}>Dismiss</button>
          </div>
        </div>
      ))}
    </div>
  );
}

function SignUpPolicyCard() {
  const { snap, send } = useRelayCtx();
  const [orgName, setOrgName] = useState(snap.settings.orgName ?? '');
  const [domains, setDomains] = useState((snap.settings.allowedDomains ?? []).join('\n'));
  const [defaultRole, setDefaultRole] = useState<'member' | 'guest'>(snap.settings.defaultRole ?? 'member');
  const [defaultChannels, setDefaultChannels] = useState<string[]>(snap.settings.defaultChannels ?? []);
  const [inviteOnly, setInviteOnly] = useState(!!snap.settings.inviteOnly);
  const [saved, setSaved] = useState(false);
  const publicChannels = Object.values(snap.channels).filter((c) => c.kind === 'public');
  const ownerEmailSet = snap.admin?.ownerEmailSet ?? true;
  const save = () => {
    // One domain per line (commas also work). The server lowercases, strips a leading @ and drops invalid entries.
    const allowedDomains = domains.split(/[\n,]/).map((d) => d.trim()).filter(Boolean);
    send({ t: 'settings', settings: { orgName, allowedDomains, defaultRole, defaultChannels, inviteOnly } });
    setSaved(true);
  };
  const edit = <T,>(set: (v: T) => void) => (v: T) => { set(v); setSaved(false); };
  return (
    <div className="workflow grid-gap">
      <h4>Sign-up policy</h4>
      {/* That setting is about Relay HQ; every other workspace belongs to whoever made it. */}
      {!ownerEmailSet && snap.workspace.id === 'hq' && (
        <p className="small" role="note" style={{ padding: '8px 12px', borderRadius: 8, background: 'rgba(255, 177, 16, .18)', color: 'inherit' }}>
          No RELAY_OWNER_EMAIL is set: the first person to sign in became owner. Set it in the server environment for production.
        </p>
      )}
      <label>Organisation name
        <input value={orgName} maxLength={60} onChange={(e) => edit(setOrgName)(e.target.value)} placeholder={snap.workspace.name} />
      </label>
      <label>Allowed email domains
        <textarea rows={3} value={domains} onChange={(e) => edit(setDomains)(e.target.value)} placeholder={'example.com\nexample.org'} />
      </label>
      <p className="muted small">Leave empty to let any email address create an account. Invite links still work for other domains.</p>
      <label>Role for new people
        <select value={defaultRole} onChange={(e) => edit(setDefaultRole)(e.target.value === 'guest' ? 'guest' : 'member')}>
          <option value="member">Member</option>
          <option value="guest">Guest</option>
        </select>
      </label>
      <div>
        <p className="muted small">Channels new people join automatically</p>
        {publicChannels.length === 0 && <p className="muted small">No public channels yet.</p>}
        <div className="chips">
          {publicChannels.map((c) => (
            <label key={c.id} className={`chip toggle ${defaultChannels.includes(c.id) ? 'on' : ''}`}>
              <input
                type="checkbox"
                className="sr-only"
                checked={defaultChannels.includes(c.id)}
                onChange={(e) => edit(setDefaultChannels)(e.target.checked ? [...defaultChannels, c.id] : defaultChannels.filter((x) => x !== c.id))}
              />
              #{c.name}
            </label>
          ))}
        </div>
      </div>
      <label className="check invite-mode">
        <input type="checkbox" checked={inviteOnly} onChange={(e) => edit(setInviteOnly)(e.target.checked)} />
        <span>
          <strong>Require an invite to join</strong>
          <small className="muted">{inviteOnly ? 'People outside the allowed domains need an invite link. Current members can still sign in.' : 'Off: anyone allowed by the domain list can create an account and join.'}</small>
        </span>
      </label>
      <div className="row">
        <span className="spacer" />
        {saved && <small className="muted">Saved</small>}
        <button className="send-btn" onClick={save}>Save sign-up policy</button>
      </div>
    </div>
  );
}

function InvitesTab() {
  const { snap, send } = useRelayCtx();
  const [copied, setCopied] = useState<string | null>(null);
  const invites = (snap.admin?.invites ?? []).slice().reverse();
  const inviteOnly = !!snap.settings.inviteOnly;
  const copy = (code: string) => {
    void navigator.clipboard?.writeText(`${window.location.origin}/?invite=${code}`);
    setCopied(code);
  };
  return (
    <div className="grid-gap">
      <SignUpPolicyCard />
      <h4>Invites</h4>
      <div className="row-between">
        <p className="muted">{inviteOnly ? 'Send these links to people you want to add.' : 'Invite links still work, and pre-fill the code if you turn invites on later.'} Each one lasts a week.</p>
        <button className="send-btn" onClick={() => send({ t: 'inviteCreate' })}>Generate invite link</button>
      </div>
      {invites.length === 0 && <p className="muted">No invites yet.</p>}
      {invites.map((inv) => (
        <div key={inv.code} className={`sched-item invite ${inviteWorks(inv, Date.now()) ? '' : 'revoked'}`}>
          <div>
            <code>{inv.code}</code>
            <small>by {snap.users[inv.createdBy]?.name ?? 'admin'} · {new Date(inv.createdAt).toLocaleDateString()}{inv.revoked ? '' : ` · ${inviteWorks(inv, Date.now()) ? 'ends' : 'ended'} ${new Date(inviteEnds(inv)).toLocaleDateString()}`}</small>
          </div>
          {!inviteWorks(inv, Date.now()) ? (
            <span className="invite-tag">{inv.revoked ? 'Revoked' : 'Expired'}</span>
          ) : (
            <div className="stack">
              <button className="ghost-btn" onClick={() => copy(inv.code)}>{copied === inv.code ? 'Copied' : 'Copy link'}</button>
              <button className="ghost-btn" onClick={() => send({ t: 'inviteRevoke', code: inv.code })}>Revoke</button>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function AuditTab() {
  const { snap } = useRelayCtx();
  const entries = (snap.admin?.audit ?? []).slice().reverse();
  if (entries.length === 0) return <p className="muted">No admin activity yet.</p>;
  return (
    <div className="audit-wrap" tabIndex={0} role="group" aria-label="Audit log">
    <table className="audit">
      <thead><tr><th>When</th><th>Who</th><th>Action</th><th>Detail</th></tr></thead>
      <tbody>
        {entries.map((e, i) => (
          <tr key={i}>
            <td>{new Date(e.ts).toLocaleDateString()} {timeLabel(e.ts)}</td>
            <td>{snap.users[e.actor]?.name ?? e.actor}</td>
            <td><code>{e.action}</code></td>
            <td>{e.detail}</td>
          </tr>
        ))}
      </tbody>
    </table>
    </div>
  );
}

export function TermsGate() {
  const { snap, send } = useRelayCtx();
  if (!snap.settings.terms || snap.termsAccepted >= snap.settings.termsVersion) return null;
  return (
    <div className="scrim">
      <div className="modal" role="dialog" aria-modal="true" aria-label="Terms of service" onKeyDown={trapTab}>
        <header><h2>Workspace terms</h2></header>
        <div className="modal-body">
          <p className="muted">Your admins ask everyone to accept these terms before using {snap.workspace.name}.</p>
          <div className="quote-box terms">{snap.settings.terms}</div>
          <button className="send-btn" autoFocus onClick={() => send({ t: 'acceptTerms' })}>I accept</button>
        </div>
      </div>
    </div>
  );
}
