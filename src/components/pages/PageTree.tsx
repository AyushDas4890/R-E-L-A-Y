// The sidebar's page tree: Favorites, each teamspace, pages shared with me, Private pages and the Trash.
import { useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import type { ClientEvent, PageNode, Teamspace } from '../../types.ts';
import { DB_PRESETS } from '../../templates.ts';
import { Icon } from '../Icon.tsx';
import { Popover, usePopover } from '../ui/Popover.tsx';
import { SPACES_SHOWN, pageLabel, spaceHue, visibleSpaceIds } from '../../sidebar.ts';
import { confirmDialog } from '../../dialogs.ts';

const loadOpen = (): Record<string, boolean> => {
  try {
    return JSON.parse(localStorage.getItem('relay.pageOpen') ?? '{}') as Record<string, boolean>;
  } catch {
    return {};
  }
};

// What a "+" can make.
export interface NewPageOptions { db?: string | true; template?: string; board?: true }

interface Props {
  nodes: PageNode[];
  favorites: string[];
  teamspaces: Teamspace[];
  me: string;
  current: string | null;
  send: (ev: ClientEvent) => void;
  onOpen: (id: string) => void;
  // Make a page or database (inside a parent, or at the top level of a teamspace; `space` null = Private) and open it.
  onCreate: (parentId: string | null, space: string | null, options?: NewPageOptions) => void;
  onLibrary: () => void;
  onManageSpaces: () => void;
  // Drawn right after the Spaces section (the app puts its channels and direct messages there).
  between?: ReactNode;
  // Extra rows under each open space, after its pages (Phase 5 handoffs).
  extraSpaceRows?: (spaceId: string) => ReactNode;
}

type Drop = { id: string; where: 'before' | 'inside' | 'after' } | null;
export const iconOf = (n: PageNode): ReactNode => {
  if (n.icon) {
    if (n.icon === '📄') return <Icon n="file" size={15} />;
    if (n.icon === '📁') return <Icon n="folder" size={15} />;
    if (n.kind === 'board') return <span style={{ color: '#ec4899', display: 'inline-flex' }}><Icon n="shapes" size={15} /></span>;
    if (n.icon === '🗂️' || n.kind === 'database') return <span style={{ color: '#38bdf8', display: 'inline-flex' }}><Icon n="database" size={15} /></span>;
    if (n.icon === '🏠') return <span style={{ color: '#a855f7', display: 'inline-flex' }}><Icon n="home" size={15} /></span>;
    return <span className="custom-icon">{n.icon}</span>;
  }
  return n.kind === 'database'
    ? <span style={{ color: '#38bdf8', display: 'inline-flex' }}><Icon n="database" size={15} /></span>
    : n.kind === 'board'
      ? <span style={{ color: '#ec4899', display: 'inline-flex' }}><Icon n="shapes" size={15} /></span>
      : <Icon n="file" size={15} />;
};

// The menu behind a "+": a page, a database, a whiteboard, or a ready-made one.
function NewMenu({ anchor, onClose, onPick, withTemplates }: { anchor: HTMLElement | null; onClose: () => void; onPick: (o: NewPageOptions) => void; withTemplates: boolean }) {
  return (
    <Popover anchor={anchor} onClose={onClose} width={240} label="New">
      <button className="db-opt with-icon" onClick={() => { onClose(); onPick({}); }}><Icon n="file" /> Page</button>
      <button className="db-opt with-icon" onClick={() => { onClose(); onPick({ db: true }); }}><Icon n="database" /> Database</button>
      <button className="db-opt with-icon" onClick={() => { onClose(); onPick({ board: true }); }}><Icon n="shapes" /> Whiteboard</button>
      <p className="db-group-label">Ready-made databases</p>
      {DB_PRESETS.map((p) => <button key={p.id} className="db-opt" onClick={() => { onClose(); onPick({ db: p.id }); }}>{p.icon} {p.name}</button>)}
      {withTemplates && <><hr style={{ border: 0, borderTop: '1px solid var(--line)' }} /><button className="db-opt with-icon" onClick={() => { onClose(); onPick({ template: '*' }); }}><Icon n="layout" /> More templates…</button></>}
    </Popover>
  );
}

export function PageTree({ nodes, favorites, teamspaces, me, current, send, onOpen, onCreate, onLibrary, onManageSpaces, between, extraSpaceRows }: Props) {
  const [moreSpaces, setMoreSpaces] = useState(false);
  // Spaces start folded, like the Figma sidebar; the one holding the open page unfolds itself.
  const [openSpaces, setOpenSpaces] = useState<Record<string, boolean>>({});
  const [open, setOpen] = useState<Record<string, boolean>>(loadOpen);
  const [sections, setSections] = useState<Record<string, boolean>>({});
  const [menu, setMenu] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [drag, setDrag] = useState<string | null>(null);
  const [drop, setDrop] = useState<Drop>(null);
  const plus = usePopover();
  const [plusFor, setPlusFor] = useState<{ parentId: string | null; space: string | null } | null>(null);

  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const kids = useMemo(() => {
    const m = new Map<string | null, PageNode[]>();
    for (const n of nodes) {
      // A page whose parent I can't see is shown at the top level of where it lives.
      const key = n.parentId && byId.has(n.parentId) ? n.parentId : null;
      const list = m.get(key);
      if (list) list.push(n);
      else m.set(key, [n]);
    }
    for (const list of m.values()) list.sort((a, b) => a.order - b.order);
    return m;
  }, [nodes, byId]);

  const toggle = (id: string) => {
    const next = { ...open, [id]: !open[id] };
    setOpen(next);
    try {
      localStorage.setItem('relay.pageOpen', JSON.stringify(next));
    } catch { /* not saved */ }
  };

  const top = kids.get(null) ?? [];
  const live = top.filter((n) => !n.trashed);
  // Pages that are mine and private, plus anything shared with me by name (no teamspace, someone else's).
  const mine = live.filter((n) => n.teamspaceId === null && n.createdBy === me);
  const shared = live.filter((n) => n.teamspaceId === null && n.createdBy !== me);
  const trashed = nodes.filter((n) => n.trashed).sort((a, b) => b.editedAt - a.editedAt);
  const favs = favorites.map((id) => byId.get(id)).filter((n): n is PageNode => !!n && !n.trashed);
  const spaceIds = new Set(teamspaces.map((s) => s.id));
  // Pages in a teamspace I can't list (e.g. shared with me by name from a private one) still show up, under Shared.
  const orphans = live.filter((n) => n.teamspaceId !== null && !spaceIds.has(n.teamspaceId));

  const dropOn = (target: PageNode) => {
    if (!drag || drag === target.id) return;
    const d = drop?.id === target.id ? drop.where : 'inside';
    const dragged = byId.get(drag);
    if (!dragged) return;
    if (d === 'inside') send({ t: 'pageMove', id: drag, parentId: target.id, after: null });
    else {
      const sibs = (kids.get(target.parentId && byId.has(target.parentId) ? target.parentId : null) ?? []).filter((n) => n.id !== drag);
      const i = sibs.findIndex((n) => n.id === target.id);
      const after = d === 'after' ? target.id : i > 0 ? sibs[i - 1].id : null;
      send({ t: 'pageMove', id: drag, parentId: target.parentId, teamspaceId: target.teamspaceId ?? undefined, shared: target.teamspaceId !== null, after });
    }
    setDrag(null);
    setDrop(null);
  };

  const row = (n: PageNode, depth: number, seen: Set<string>): ReactNode => {
    if (seen.has(n.id)) return null;
    const sub = (kids.get(n.id) ?? []).filter((k) => !k.trashed);
    const hasChildren = sub.length > 0;
    const isOpen = !!open[n.id];
    const next = new Set(seen).add(n.id);
    const indent = 6 + depth * 12;
    return (
      <div key={n.id} className="pt-node">
        <div
          className={`side-item pt-row ${current === n.id ? 'active' : ''} ${drop?.id === n.id ? `drop-${drop.where}` : ''}`}
          style={{ paddingLeft: `${indent}px` }}
          draggable={n.level === 'full'}
          onDragStart={(e) => { setDrag(n.id); e.dataTransfer.setData('text/plain', n.id); e.dataTransfer.effectAllowed = 'move'; }}
          onDragEnd={() => { setDrag(null); setDrop(null); }}
          onDragOver={(e) => {
            if (!drag || drag === n.id) return;
            e.preventDefault();
            const r = e.currentTarget.getBoundingClientRect();
            const y = (e.clientY - r.top) / r.height;
            setDrop({ id: n.id, where: y < 0.25 ? 'before' : y > 0.75 ? 'after' : 'inside' });
          }}
          onDrop={(e) => { e.preventDefault(); dropOn(n); }}
        >
          <button
            type="button"
            className={`pt-arrow ${isOpen ? 'open' : ''} ${hasChildren ? '' : 'none'}`}
            aria-label={isOpen ? 'Collapse' : 'Expand'}
            aria-expanded={isOpen}
            onClick={(e) => { e.stopPropagation(); toggle(n.id); }}
          >
            <Icon n="chevronRight" size={11} />
          </button>
          {renaming === n.id ? (
            <div className="pt-main" style={{ display: 'flex', alignItems: 'center', gap: 6, flex: 1, minWidth: 0 }} onClick={(e) => e.stopPropagation()}>
              <span className="hash pt-icon" aria-hidden>{iconOf(n)}</span>
              <input
                autoFocus
                className="pt-rename-input"
                defaultValue={n.title || ''}
                placeholder="Untitled"
                style={{
                  background: 'rgba(255,255,255,0.12)',
                  border: '1px solid #7c3aed',
                  borderRadius: 6,
                  color: 'inherit',
                  fontSize: 13,
                  padding: '2px 8px',
                  width: '100%',
                  outline: 'none',
                }}
                onBlur={(e) => {
                  const val = e.target.value.trim();
                  send({ t: 'pageUpdate', id: n.id, patch: { title: val } });
                  setRenaming(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                    const val = e.currentTarget.value.trim();
                    send({ t: 'pageUpdate', id: n.id, patch: { title: val } });
                    setRenaming(null);
                  } else if (e.key === 'Escape') {
                    setRenaming(null);
                  }
                }}
              />
            </div>
          ) : (
            <button type="button" className="pt-main" onClick={() => onOpen(n.id)} onDoubleClick={(e) => { e.stopPropagation(); setRenaming(n.id); }} title={`${pageLabel(n)} (double-click to rename)`}>
              <span className="hash pt-icon" aria-hidden>{iconOf(n)}</span>
              <span className="label">{pageLabel(n)}</span>
              {n.published && <span className="pt-pub" title="Published to the web" aria-label="Published"><Icon n="globe" size={14} /></span>}
            </button>
          )}
          <span className="pt-tools">
            <button type="button" className="icon-btn" aria-label="Page options" onClick={() => setMenu(menu === n.id ? null : n.id)}><Icon n="more" size={14} /></button>
            {(n.level === 'edit' || n.level === 'full') && (
              <button
                type="button"
                className="icon-btn"
                aria-label="Add a page inside"
                onClick={(e) => { if (!isOpen) toggle(n.id); setPlusFor({ parentId: n.id, space: null }); plus.toggle(e); }}
              >
                <Icon n="plus" size={13} />
              </button>
            )}
          </span>
          {menu === n.id && (
            <div className="menu pt-menu" role="menu" onMouseLeave={() => setMenu(null)}>
              <button role="menuitem" onClick={() => { setRenaming(n.id); setMenu(null); }}><Icon n="pencil" size={13} /> Rename</button>
              <button role="menuitem" onClick={() => { send({ t: 'pageFavorite', id: n.id, on: !favorites.includes(n.id) }); setMenu(null); }}>{favorites.includes(n.id) ? 'Remove from favorites' : 'Add to favorites'}</button>
              <button role="menuitem" onClick={() => { send({ t: 'pageDuplicate', id: n.id }); setMenu(null); }}>Duplicate</button>
              <button role="menuitem" onClick={() => { void navigator.clipboard?.writeText(`${location.origin}/?p=${n.id}`); setMenu(null); }}>Copy link</button>
              {(n.level === 'edit' || n.level === 'full' || n.createdBy === me) && (
                <button role="menuitem" className="danger" onClick={() => { send({ t: 'pageTrash', id: n.id }); setMenu(null); }}><Icon n="trash" size={13} /> Move to trash</button>
              )}
            </div>
          )}
        </div>
        {isOpen && sub.map((k) => row(k, depth + 1, next))}
        {isOpen && sub.length === 0 && <p className="side-hint muted" style={{ paddingLeft: `${indent + 36}px` }}>No pages inside</p>}
      </div>
    );
  };

  const head = (key: string, label: string, icon?: ReactNode, add?: (el: HTMLElement) => void, onDropHere?: () => void, extra?: ReactNode) => {
    const isClosed = Boolean(sections[key]);
    return (
      <div
        className="side-section"
        onDragOver={(e) => { if (drag && onDropHere) e.preventDefault(); }}
        onDrop={(e) => { e.preventDefault(); onDropHere?.(); setDrag(null); }}
      >
        <button
          type="button"
          className={`side-toggle ${isClosed ? 'closed' : ''}`}
          aria-expanded={!isClosed}
          onClick={() => setSections((s) => ({ ...s, [key]: !s[key] }))}
        >
          <span className="side-chevron"><Icon n="chevronDown" size={11} /></span>
          {icon && <span className="side-section-icon">{icon}</span>}
          <span className="side-section-label">{label}</span>
        </button>
        <span className="side-section-actions">
          {extra}
          {add && (
            <button
              type="button"
              className="icon-btn section-add-btn"
              title="New page"
              aria-label="New page"
              onClick={(e) => add(e.currentTarget)}
            >
              <Icon n="plus" size={12} />
            </button>
          )}
        </span>
      </div>
    );
  };

  const openPlus = (parentId: string | null, space: string | null) => (el: HTMLElement) => {
    setPlusFor({ parentId, space });
    plus.openAt(el);
  };

  return (
    <>
      <div className="side-section sb-head">
        <span className="side-section-label">Spaces</span>
        <span className="side-section-actions">
          <button type="button" className="icon-btn section-add-btn" title="New space" aria-label="New space" onClick={onManageSpaces}><Icon n="plus" size={12} /></button>
        </span>
      </div>
      {(() => {
        const currentSpace = current ? byId.get(current)?.teamspaceId ?? null : null;
        const { shown, hidden } = visibleSpaceIds(teamspaces.map((sp) => sp.id), moreSpaces, currentSpace);
        return (
          <>
            {shown.map((id) => {
              const sp = teamspaces.find((x) => x.id === id)!;
              const pages = live.filter((n) => n.teamspaceId === sp.id);
              const isOpen = openSpaces[sp.id] ?? currentSpace === sp.id;
              return (
                <div key={sp.id} className="sb-space">
                  <div
                    className={`side-item sb-space-row ${isOpen ? 'open' : ''} ${currentSpace === sp.id ? 'here' : ''}`}
                    style={{ '--sb-hue': String(spaceHue(sp.id)) } as CSSProperties}
                    onDragOver={(e) => { if (drag) e.preventDefault(); }}
                    onDrop={(e) => { e.preventDefault(); if (drag) send({ t: 'pageMove', id: drag, parentId: null, teamspaceId: sp.id, shared: true, after: null }); setDrag(null); }}
                  >
                    <button type="button" className="sb-space-main" aria-expanded={isOpen} onClick={() => setOpenSpaces((o) => ({ ...o, [sp.id]: !isOpen }))}>
                      <span className={`sb-chev ${isOpen ? 'open' : ''}`} aria-hidden><Icon n="chevronRight" size={11} /></span>
                      <SpaceIcon space={sp} />
                      <span className="label">{sp.name}</span>
                    </button>
                    <span className="pt-tools">
                      <button type="button" className="icon-btn" aria-label={`New page in ${sp.name}`} title="New page" onClick={(e) => { setOpenSpaces((o) => ({ ...o, [sp.id]: true })); openPlus(null, sp.id)(e.currentTarget); }}><Icon n="plus" size={13} /></button>
                    </span>
                  </div>
                  {isOpen && (
                    <div className="sb-space-tree" role="group" aria-label={sp.name}>
                      {pages.map((n) => row(n, 1, new Set()))}
                      {pages.length === 0 && <p className="side-hint muted">No docs yet</p>}
                      {extraSpaceRows?.(sp.id)}
                    </div>
                  )}
                </div>
              );
            })}
            {hidden > 0 && (
              <button type="button" className="side-item sb-more" onClick={() => setMoreSpaces(true)}>
                <span className="hash" aria-hidden><Icon n="chevronDown" size={12} /></span><span className="label">Show {hidden} more</span>
              </button>
            )}
            {moreSpaces && teamspaces.length > SPACES_SHOWN && (
              <button type="button" className="side-item sb-more fewer" onClick={() => setMoreSpaces(false)}>
                <span className="hash" aria-hidden><Icon n="chevronDown" size={12} /></span><span className="label">Show fewer</span>
              </button>
            )}
            <button type="button" className="side-item sb-structure" onClick={onManageSpaces}>
              <span className="hash" aria-hidden><Icon n="sitemap" size={15} /></span>
              <span className="label">Space structure</span>
              <span className="sb-structure-go" aria-hidden><Icon n="chevronRight" size={12} /></span>
            </button>
          </>
        );
      })()}
      {between}
      {favs.length > 0 && (
        <>
          {head('pfav', 'Favorites')}
          {!sections.pfav && favs.map((n) => (
            <button key={n.id} className={`side-item ${current === n.id ? 'active' : ''}`} onClick={() => onOpen(n.id)}>
              <span className="hash pt-icon" aria-hidden>{iconOf(n)}</span><span className="label">{n.title || 'Untitled'}</span>
            </button>
          ))}
        </>
      )}
      {(shared.length > 0 || orphans.length > 0) && (
        <>
          {head('pshared', 'Shared')}
          {!sections.pshared && [...shared, ...orphans].map((n) => row(n, 1, new Set()))}
        </>
      )}
      {head('ppriv', 'Private', undefined, openPlus(null, null), () => drag && send({ t: 'pageMove', id: drag, parentId: null, shared: false, after: null }))}
      {!sections.ppriv && mine.map((n) => row(n, 1, new Set()))}
      {!sections.ppriv && mine.length === 0 && <p className="side-hint muted" style={{ paddingLeft: '24px' }}>Only you can see pages here.</p>}
      <div className="side-nav-actions">
        <button type="button" className="side-action-row" onClick={onManageSpaces}>
          <span className="side-action-icon"><Icon n="plus" size={14} /></span>
          <span className="side-action-label">Teamspaces</span>
        </button>
        <button type="button" className="side-action-row" onClick={onLibrary}>
          <span className="side-action-icon"><Icon n="template" size={14} /></span>
          <span className="side-action-label">Templates</span>
        </button>
      </div>
      {trashed.length > 0 && (
        <>
          {head('ptrash', `Trash (${trashed.length})`)}
          {!sections.ptrash && trashed.map((n) => (
            <div key={n.id} className="side-item pt-row" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <button className="pt-main" onClick={() => onOpen(n.id)} title={n.title || 'Untitled'}>
                <span className="hash pt-icon" aria-hidden><Icon n="trash" size={14} /></span>
                <span className="label" style={{ opacity: 0.7 }}>{n.title || 'Untitled'}</span>
              </button>
              <span className="pt-tools" style={{ display: 'flex', gap: 4 }}>
                <button
                  className="icon-btn"
                  title="Restore page"
                  aria-label="Restore page"
                  onClick={(e) => {
                    e.stopPropagation();
                    send({ t: 'pageRestore', id: n.id });
                  }}
                >
                  <Icon n="back" size={12} />
                </button>
                <button
                  className="icon-btn danger"
                  title="Delete permanently"
                  aria-label="Delete permanently"
                  onClick={async (e) => {
                    e.stopPropagation();
                    if (await confirmDialog({ title: `Permanently delete "${n.title || 'Untitled'}"?`, message: 'This cannot be undone.', confirmLabel: 'Delete', danger: true })) {
                      send({ t: 'pageDelete', id: n.id });
                    }
                  }}
                >
                  <Icon n="trash" size={12} />
                </button>
              </span>
            </div>
          ))}
        </>
      )}
      {plus.isOpen && plusFor && (
        <NewMenu
          anchor={plus.anchor}
          onClose={plus.close}
          withTemplates={plusFor.parentId === null}
          onPick={(o) => (o.template === '*' ? onLibrary() : onCreate(plusFor.parentId, plusFor.space, o))}
        />
      )}
    </>
  );
}

/** A space's icon on a colored square, as in the Figma sidebar. The workspace-wide space shows a building. */
export function SpaceIcon({ space, size = 22 }: { space: Pick<Teamspace, 'id' | 'icon' | 'kind'>; size?: number }) {
  const style = { '--sb-hue': String(spaceHue(space.id)), width: size, height: size } as CSSProperties;
  return (
    <span className="sb-space-icon" style={style} aria-hidden>
      {space.kind === 'default' ? <Icon n="building" size={Math.round(size * 0.6)} /> : <span className="sb-space-emoji">{space.icon || '•'}</span>}
    </span>
  );
}
