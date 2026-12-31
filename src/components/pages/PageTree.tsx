// The sidebar's page tree: Favorites, each teamspace, pages shared with me, Private pages and the Trash.
import { useMemo, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import type { ClientEvent, PageNode, Teamspace } from '../../types.ts';
import { DB_PRESETS } from '../../templates.ts';
import { Icon } from '../Icon.tsx';
import { Popover, usePopover } from '../ui/Popover.tsx';
import { SPACES_SHOWN, pageLabel, spaceHue, visibleSpaceIds } from '../../sidebar.ts';
import { confirmDialog, promptDialog, toast } from '../../dialogs.ts';
import { optionKeys } from '../db/Cell.tsx';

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
  // A workspace admin: may rename and delete the spaces that aren't private.
  admin: boolean;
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

const canEdit = (n: PageNode): boolean => n.level === 'edit' || n.level === 'full';
const copyLink = (id: string) => {
  navigator.clipboard.writeText(`${location.origin}/?p=${id}`).then(() => toast('Link copied.'), () => toast('The browser blocked copying. Open the page and copy its address instead.', 'error'));
};

// The menu behind a "+": a page, a database, a whiteboard, or a ready-made one.
function NewMenu({ anchor, onClose, onPick, withTemplates }: { anchor: HTMLElement | null; onClose: () => void; onPick: (o: NewPageOptions) => void; withTemplates: boolean }) {
  return (
    <Popover anchor={anchor} onClose={onClose} width={240} label="New">
      <button className="db-opt with-icon" onClick={() => { onClose(); onPick({}); }}><Icon n="file" /> Page</button>
      <button className="db-opt with-icon" onClick={() => { onClose(); onPick({ db: true }); }}><Icon n="database" /> Database</button>
      <button className="db-opt with-icon" onClick={() => { onClose(); onPick({ board: true }); }}><Icon n="shapes" /> Whiteboard</button>
      <p className="db-group-label">Ready-made databases</p>
      {DB_PRESETS.map((p) => <button key={p.id} className="db-opt" onClick={() => { onClose(); onPick({ db: p.id }); }}><span className="db-opt-name"><span aria-hidden>{p.icon}</span> {p.name}</span></button>)}
      {withTemplates && <><hr className="pt-menu-line" /><button className="db-opt with-icon" onClick={() => { onClose(); onPick({ template: '*' }); }}><Icon n="layout" /> More templates…</button></>}
    </Popover>
  );
}

interface Moves { up?: () => void; down?: () => void; into?: { name: string; run: () => void }; out?: () => void }

function RowMenu({ node: n, anchor, onClose, favorite, mine, moves, send, onRename }: { node: PageNode; anchor: HTMLElement | null; onClose: () => void; favorite: boolean; mine: boolean; moves: Moves; send: (ev: ClientEvent) => void; onRename: () => void }) {
  const item = (label: string, run: () => void, danger = false) => <button className={`db-opt ${danger ? 'danger' : ''}`} onClick={() => { onClose(); run(); }}><span className="pt-menu-label">{label}</span></button>;
  return (
    <Popover anchor={anchor} onClose={onClose} width={220} label={`Options for ${pageLabel(n)}`}>
      <div onKeyDown={optionKeys}>
        {canEdit(n) && item('Rename', onRename)}
        {item(favorite ? 'Remove from favorites' : 'Add to favorites', () => send({ t: 'pageFavorite', id: n.id, on: !favorite }))}
        {item('Duplicate', () => send({ t: 'pageDuplicate', id: n.id }))}
        {item('Copy link', () => copyLink(n.id))}
        {n.level === 'full' && (moves.up || moves.down || moves.into || moves.out) && (
          <>
            <hr className="pt-menu-line" />
            {moves.up && item('Move up', moves.up)}
            {moves.down && item('Move down', moves.down)}
            {moves.into && item(`Move into ${moves.into.name}`, moves.into.run)}
            {moves.out && item('Move out of its parent', moves.out)}
          </>
        )}
        {(canEdit(n) || mine) && <><hr className="pt-menu-line" />{item('Delete (move to trash)', () => send({ t: 'pageTrash', id: n.id }), true)}</>}
      </div>
    </Popover>
  );
}

// The menu of a space, for the people who may manage it.
function SpaceMenu({ space: s, anchor, onClose, hasPages, send }: { space: Teamspace; anchor: HTMLElement | null; onClose: () => void; hasPages: boolean; send: (ev: ClientEvent) => void }) {
  const rename = async () => {
    onClose();
    const name = (await promptDialog({ title: 'Rename space', label: 'Name', defaultValue: s.name, confirmLabel: 'Rename' }))?.trim();
    if (name && name !== s.name) send({ t: 'teamspace', op: 'update', id: s.id, name });
  };
  const remove = async () => {
    onClose();
    if (hasPages) return toast(`Move or delete the pages in ${s.name} first. Pages in the trash count too.`, 'error');
    if (await confirmDialog({ title: `Delete the space “${s.name}”?`, message: 'This can’t be undone.', confirmLabel: 'Delete', danger: true })) send({ t: 'teamspace', op: 'delete', id: s.id });
  };
  return (
    <Popover anchor={anchor} onClose={onClose} width={200} label={`Options for ${s.name}`}>
      <div onKeyDown={optionKeys}>
        <button className="db-opt" onClick={rename}><span className="pt-menu-label">Rename</span></button>
        <button className="db-opt danger" onClick={remove}><span className="pt-menu-label">Delete space</span></button>
      </div>
    </Popover>
  );
}

export function PageTree({ nodes, favorites, teamspaces, me, admin, current, send, onOpen, onCreate, onLibrary, onManageSpaces, between, extraSpaceRows }: Props) {
  const [moreSpaces, setMoreSpaces] = useState(false);
  // Spaces start folded, like the Figma sidebar; the one holding the open page unfolds itself.
  const [openSpaces, setOpenSpaces] = useState<Record<string, boolean>>({});
  const [open, setOpen] = useState<Record<string, boolean>>(loadOpen);
  const [sections, setSections] = useState<Record<string, boolean>>({});
  const menu = usePopover();
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const spaceMenu = usePopover();
  const [spaceMenuFor, setSpaceMenuFor] = useState<string | null>(null);
  // The same rule as the server's: owners, and admins unless the space is private. The default space is fixed.
  const manages = (s: Teamspace) => s.kind !== 'default' && (s.members[me] === 'owner' || (admin && s.kind !== 'private'));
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

  // The pages a page is listed with: same parent, same space. The top level of every space sits in one list.
  const siblings = (n: PageNode) => (kids.get(n.parentId && byId.has(n.parentId) ? n.parentId : null) ?? []).filter((k) => !k.trashed && k.teamspaceId === n.teamspaceId);
  const place = (id: string, beside: PageNode, after: string | null) => send({ t: 'pageMove', id, parentId: beside.parentId, teamspaceId: beside.teamspaceId ?? undefined, shared: beside.teamspaceId !== null, after });
  // Moves without a mouse: a step up or down in the list, into the page above, or out next to the parent.
  const moves = (n: PageNode) => {
    const sibs = siblings(n);
    const i = sibs.findIndex((k) => k.id === n.id);
    const parent = n.parentId ? byId.get(n.parentId) : undefined;
    const above = sibs[i - 1];
    return {
      up: i > 0 ? () => place(n.id, n, sibs[i - 2]?.id ?? null) : undefined,
      down: i >= 0 && i < sibs.length - 1 ? () => place(n.id, n, sibs[i + 1].id) : undefined,
      into: above && (above.level === 'edit' || above.level === 'full') ? { name: pageLabel(above), run: () => { if (!open[above.id]) toggle(above.id); send({ t: 'pageMove', id: n.id, parentId: above.id, after: (kids.get(above.id) ?? []).at(-1)?.id ?? null }); } } : undefined,
      out: parent ? () => place(n.id, parent, parent.id) : undefined,
    };
  };
  const rowKeys = (n: PageNode) => (e: KeyboardEvent<HTMLButtonElement>) => {
    const full = n.level === 'full';
    if (e.key === 'F2' && canEdit(n)) setRenaming(n.id);
    else if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { if (full) moves(n)[e.key === 'ArrowUp' ? 'up' : 'down']?.(); }
    else if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    else if (e.key === 'ArrowRight' && !open[n.id]) toggle(n.id);
    else if (e.key === 'ArrowLeft' && open[n.id]) toggle(n.id);
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      const all = [...document.querySelectorAll<HTMLElement>('.side-scroll .pt-main')];
      all[all.indexOf(e.currentTarget) + (e.key === 'ArrowDown' ? 1 : -1)]?.focus();
    } else return;
    e.preventDefault();
  };

  const dropOn = (target: PageNode) => {
    if (!drag || drag === target.id) return;
    const d = drop?.id === target.id ? drop.where : 'inside';
    const dragged = byId.get(drag);
    if (!dragged) return;
    if (d === 'inside') send({ t: 'pageMove', id: drag, parentId: target.id, after: null });
    else {
      const sibs = siblings(target).filter((n) => n.id !== drag);
      const i = sibs.findIndex((n) => n.id === target.id);
      place(drag, target, d === 'after' ? target.id : i > 0 ? sibs[i - 1].id : null);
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
          onContextMenu={(e) => { if (renaming === n.id) return; e.preventDefault(); setMenuFor(n.id); menu.openAt(e.currentTarget); }}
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
            aria-label={`${isOpen ? 'Collapse' : 'Expand'} ${pageLabel(n)}`}
            aria-expanded={isOpen}
            onClick={(e) => { e.stopPropagation(); toggle(n.id); }}
          >
            <Icon n="chevronRight" size={11} />
          </button>
          {renaming === n.id ? (
            <div className="pt-main" onClick={(e) => e.stopPropagation()}>
              <span className="hash pt-icon" aria-hidden>{iconOf(n)}</span>
              <input
                autoFocus
                className="pt-rename-input"
                defaultValue={n.title || ''}
                placeholder="Untitled"
                aria-label="Page name"
                onBlur={(e) => {
                  const val = e.target.value.trim();
                  if (val !== n.title) send({ t: 'pageUpdate', id: n.id, patch: { title: val } });
                  setRenaming(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                    e.currentTarget.blur();
                  } else if (e.key === 'Escape') {
                    setRenaming(null);
                  }
                }}
              />
            </div>
          ) : (
            <button type="button" className="pt-main" onClick={() => onOpen(n.id)} onDoubleClick={(e) => { e.stopPropagation(); if (canEdit(n)) setRenaming(n.id); }} onKeyDown={rowKeys(n)} title={pageLabel(n)} aria-current={current === n.id ? 'page' : undefined}>
              <span className="hash pt-icon" aria-hidden>{iconOf(n)}</span>
              <span className="label">{pageLabel(n)}</span>
              {n.published && <span className="pt-pub" title="Published to the web" aria-label="Published"><Icon n="globe" size={14} /></span>}
            </button>
          )}
          <span className="pt-tools">
            <button type="button" className="icon-btn" aria-label={`Options for ${pageLabel(n)}`} title="Rename, delete and more" aria-haspopup="menu" aria-expanded={menu.isOpen && menuFor === n.id} onClick={(e) => { setMenuFor(n.id); menu.toggle(e); }}><Icon n="more" size={14} /></button>
            {canEdit(n) && (
              <button
                type="button"
                className="icon-btn"
                aria-label={`New page in ${pageLabel(n)}`}
                title="New page inside"
                onClick={(e) => { if (!isOpen) toggle(n.id); setPlusFor({ parentId: n.id, space: null }); plus.toggle(e); }}
              >
                <Icon n="plus" size={13} />
              </button>
            )}
          </span>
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
              title={`New page in ${label}`}
              aria-label={`New page in ${label}`}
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
                    className={`side-item sb-space-row ${manages(sp) ? 'managed' : ''} ${isOpen ? 'open' : ''} ${currentSpace === sp.id ? 'here' : ''}`}
                    style={{ '--sb-hue': String(spaceHue(sp.id)) } as CSSProperties}
                    onContextMenu={(e) => { if (!manages(sp)) return; e.preventDefault(); setSpaceMenuFor(sp.id); spaceMenu.openAt(e.currentTarget); }}
                    onDragOver={(e) => { if (drag) e.preventDefault(); }}
                    onDrop={(e) => { e.preventDefault(); if (drag) send({ t: 'pageMove', id: drag, parentId: null, teamspaceId: sp.id, shared: true, after: null }); setDrag(null); }}
                  >
                    <button type="button" className="sb-space-main" aria-expanded={isOpen} onClick={() => setOpenSpaces((o) => ({ ...o, [sp.id]: !isOpen }))}>
                      <span className={`sb-chev ${isOpen ? 'open' : ''}`} aria-hidden><Icon n="chevronRight" size={11} /></span>
                      <SpaceIcon space={sp} />
                      <span className="label" title={sp.name}>{sp.name}</span>
                    </button>
                    <span className="pt-tools">
                      {manages(sp) && <button type="button" className="icon-btn" aria-label={`Options for ${sp.name}`} title="Rename or delete" aria-haspopup="menu" aria-expanded={spaceMenu.isOpen && spaceMenuFor === sp.id} onClick={(e) => { setSpaceMenuFor(sp.id); spaceMenu.toggle(e); }}><Icon n="more" size={14} /></button>}
                      <button type="button" className="icon-btn" aria-label={`New page in ${sp.name}`} title={`New page in ${sp.name}`} onClick={(e) => { setOpenSpaces((o) => ({ ...o, [sp.id]: true })); openPlus(null, sp.id)(e.currentTarget); }}><Icon n="plus" size={13} /></button>
                    </span>
                  </div>
                  {isOpen && (
                    <div className="sb-space-tree" role="group" aria-label={sp.name}>
                      {pages.map((n) => row(n, 1, new Set()))}
                      {pages.length === 0 && <p className="side-hint muted">No pages yet</p>}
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
              <span className="hash" aria-hidden><Icon n="sitemap" size={16} /></span>
              <span className="label">Space structure</span>
            </button>
          </>
        );
      })()}
      {between}
      {favs.length > 0 && (
        <>
          {head('pfav', 'Favorites')}
          {!sections.pfav && favs.map((n) => (
            <button key={n.id} className={`side-item ${current === n.id ? 'active' : ''}`} title={pageLabel(n)} onClick={() => onOpen(n.id)}>
              <span className="hash pt-icon" aria-hidden>{iconOf(n)}</span><span className="label">{pageLabel(n)}</span>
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
      {!sections.ppriv && mine.length === 0 && <p className="side-hint muted">Only you can see pages here.</p>}
      <div className="side-nav-actions">
        <button type="button" className="side-item" onClick={onManageSpaces}>
          <span className="hash" aria-hidden><Icon n="plus" size={16} /></span><span className="label">New space</span>
        </button>
        <button type="button" className="side-item" onClick={onLibrary}>
          <span className="hash" aria-hidden><Icon n="template" size={16} /></span><span className="label">Templates</span>
        </button>
      </div>
      {trashed.length > 0 && (
        <>
          {head('ptrash', `Trash (${trashed.length})`)}
          {!sections.ptrash && trashed.map((n) => (
            <div key={n.id} className="side-item pt-row trashed">
              <button className="pt-main" onClick={() => onOpen(n.id)} title={pageLabel(n)}>
                <span className="hash pt-icon" aria-hidden><Icon n="trash" size={14} /></span>
                <span className="label">{pageLabel(n)}</span>
              </button>
              <span className="pt-tools">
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
      {menu.isOpen && menuFor && byId.has(menuFor) && <RowMenu node={byId.get(menuFor)!} anchor={menu.anchor} onClose={menu.close} favorite={favorites.includes(menuFor)} mine={byId.get(menuFor)!.createdBy === me} moves={moves(byId.get(menuFor)!)} send={send} onRename={() => setRenaming(menuFor)} />}
      {spaceMenu.isOpen && teamspaces.filter((s) => s.id === spaceMenuFor).map((s) => <SpaceMenu key={s.id} space={s} anchor={spaceMenu.anchor} onClose={spaceMenu.close} hasPages={nodes.some((n) => n.teamspaceId === s.id)} send={send} />)}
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
