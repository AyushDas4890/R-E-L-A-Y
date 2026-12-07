// The parts of the Figma sidebar: the brand row with the collapse toggle, the workspace switcher, search, the
// Company rows, the space icons of the collapsed rail, and the user card. App owns the state and passes it in.
import type { ReactNode } from 'react';
import type { Snapshot, Teamspace, User, WorkspaceSummary } from '../types.ts';
import { roleLine, searchHint, type CompanyRow, type CompanyRowInfo } from '../sidebar.ts';
import { Avatar } from './Avatar.tsx';
import { Icon, type IconName } from './Icon.tsx';
import { LogoMark } from './LogoIntro.tsx';
import { SpaceIcon } from './pages/PageTree.tsx';
import { WorkspaceTile } from './Workspaces.tsx';

// On a phone the sidebar is a sheet, so its button closes the sheet rather than collapsing to the rail.
export function SidebarBrand({ rail, phone, onToggle }: { rail: boolean; phone?: boolean; onToggle: () => void }) {
  return (
    <div className="sb-brand">
      <span className="sb-logo"><LogoMark size={24} />{!rail && <b>Relay</b>}</span>
      <button
        type="button"
        className="icon-btn sb-toggle"
        aria-label={phone ? 'Close sidebar' : rail ? 'Expand sidebar' : 'Collapse sidebar'}
        aria-expanded={phone ? undefined : !rail}
        title={phone ? undefined : `${rail ? 'Expand' : 'Collapse'} sidebar (Ctrl+\\)`}
        onClick={onToggle}
      >
        <Icon n={rail ? 'chevronRight' : 'back'} size={14} />
      </button>
    </div>
  );
}

export function WorkspaceSwitcher(p: {
  snap: Snapshot;
  mine: WorkspaceSummary[];
  rail: boolean;
  open: 'switcher' | 'workspace' | null;
  onOpen: (m: 'switcher' | 'workspace') => void;
  onSwitch: (id: string) => void;
  onCreate: () => void;
  onManage: () => void;
  // The ⋯ menu's items (invite, preferences, admin, leave, sign out), which App already builds.
  moreItems: ReactNode;
}) {
  const ws = p.snap.workspace;
  // The open workspace is always listed, even before the workspace list has arrived.
  const list = p.mine.some((w) => w.id === ws.id) ? p.mine : [{ id: ws.id, name: ws.name, color: ws.color, members: 0, inviteOnly: p.snap.settings.inviteOnly }, ...p.mine];
  return (
    <div className="menu-anchor sb-ws">
      <button type="button" className="sb-ws-btn" aria-haspopup="menu" aria-expanded={p.open === 'switcher'} title={p.rail ? ws.name : undefined} onClick={() => p.onOpen('switcher')}>
        <WorkspaceTile ws={ws} size={p.rail ? 32 : 34} />
        {!p.rail && (
          <span className="sb-ws-text">
            <strong>{ws.name}<Icon n="chevronDown" size={11} /></strong>
            <small>Company Space</small>
          </span>
        )}
      </button>
      {!p.rail && (
        <button type="button" className="icon-btn sb-ws-more" aria-label="Workspace options" aria-haspopup="menu" aria-expanded={p.open === 'workspace'} onClick={() => p.onOpen('workspace')}>
          <Icon n="more" size={15} />
        </button>
      )}
      {p.open === 'switcher' && (
        <div className="menu sb-ws-menu" role="menu" aria-label="Switch workspace">
          {list.map((w) => (
            <button key={w.id} role="menuitemradio" aria-checked={w.id === ws.id} className="sb-ws-item" onClick={() => p.onSwitch(w.id)}>
              <WorkspaceTile ws={w} size={30} />
              <span className="sb-ws-text"><strong>{w.name}</strong><small>Company Space</small></span>
              {w.id === ws.id && <Icon n="check" size={14} />}
            </button>
          ))}
          <hr />
          <button role="menuitem" onClick={p.onCreate}><Icon n="plus" size={14} /> Create workspace</button>
          <button role="menuitem" onClick={p.onManage}><Icon n="settings" size={14} /> Manage workspaces</button>
        </div>
      )}
      {p.open === 'workspace' && <div className="menu ws-menu" role="menu">{p.moreItems}</div>}
    </div>
  );
}

export function SidebarSearch({ rail, onOpen }: { rail: boolean; onOpen: () => void }) {
  const hint = searchHint(typeof navigator === 'undefined' ? '' : navigator.platform);
  return (
    <button type="button" className="sb-search" onClick={onOpen} aria-label="Search" aria-keyshortcuts="Control+K Meta+K" title={rail ? `Search (${hint})` : undefined}>
      <Icon n="search" size={14} />
      {!rail && <><span className="sb-search-text">Search anything…</span><kbd>{hint}</kbd></>}
    </button>
  );
}

export function CompanyNav({ rows, active, rail, onPick }: { rows: CompanyRowInfo[]; active: CompanyRow | null; rail: boolean; onPick: (id: CompanyRow) => void }) {
  return (
    <nav className="sb-company" aria-label="Company">
      {!rail && <p className="side-section sb-head"><span className="side-section-label">Company</span></p>}
      {rows.map((r) => (
        <button
          key={r.id}
          type="button"
          className={`side-item sb-row ${active === r.id ? 'active' : ''}`}
          aria-current={active === r.id ? 'page' : undefined}
          title={rail ? r.label : undefined}
          aria-label={rail ? `${r.label}${r.badge ? `, ${r.badge}` : ''}` : undefined}
          onClick={() => onPick(r.id)}
        >
          <span className="hash" aria-hidden><Icon n={r.icon as IconName} size={17} /></span>
          {!rail && <span className="label">{r.label}</span>}
          {r.badge > 0 && (rail ? <span className="sb-dot" aria-hidden /> : <span className={`count ${r.live ? 'live' : ''}`}>{r.badge}</span>)}
        </button>
      ))}
    </nav>
  );
}

/** The collapsed rail's Spaces: a +, one colored icon per space, and Space structure. Picking a space opens the full sidebar. */
export function RailSpaces({ spaces, onPick, onNew }: { spaces: Teamspace[]; onPick: (id: string) => void; onNew: () => void }) {
  return (
    <div className="sb-rail-spaces" aria-label="Spaces" role="group">
      <button type="button" className="side-item sb-row" title="New space" aria-label="New space" onClick={onNew}><span className="hash"><Icon n="plus" size={16} /></span></button>
      {spaces.map((s) => (
        <button key={s.id} type="button" className="side-item sb-row" title={s.name} aria-label={s.name} onClick={() => onPick(s.id)}>
          <SpaceIcon space={s} size={24} />
        </button>
      ))}
      <button type="button" className="side-item sb-row" title="Space structure" aria-label="Space structure" onClick={onNew}><span className="hash"><Icon n="sitemap" size={16} /></span></button>
    </div>
  );
}

// The card opens your profile and settings; `controls` (mute and deafen) sit beside it, since they also set how you join a call.
export function SidebarUser({ me, customRole, connected, dndActive, rail, onOpen, controls }: { me: User | undefined; customRole?: string; connected: boolean; dndActive: boolean; rail: boolean; onOpen: () => void; controls: ReactNode }) {
  return (
    <div className="sb-user" role="group" aria-label="Your account">
      <button type="button" className="sb-user-card" onClick={onOpen} title="Profile & preferences">
        <span className="sb-user-avatar">
          <Avatar user={me} size={32} online={connected} />
          <span className={`discord-status-dot ${dndActive ? 'dnd' : connected ? 'online' : 'offline'}`} />
        </span>
        {!rail && (
          <span className="sb-user-text">
            <strong>{me?.name || 'You'}</strong>
            <small>{roleLine(me?.role, customRole)}</small>
          </span>
        )}
        {!rail && !controls && <span className="sb-user-go" aria-hidden><Icon n="chevronRight" size={13} /></span>}
      </button>
      {!rail && controls && <span className="sb-user-controls">{controls}</span>}
    </div>
  );
}
