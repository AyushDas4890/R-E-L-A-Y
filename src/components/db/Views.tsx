// The list-like layouts of a database: table, board, list, gallery and feed.
import { useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import type { DatabaseApi } from '../../db-store.ts';
import { toast, UNDO_SHOWN_MS } from '../../dialogs.ts';
import { pictures } from '../../pictures.ts';
import { Icon } from '../Icon.tsx';
import { CALC_CHOICES, aggregate, asText, cellValue, formatNumber, groupRows, matchRule, opsFor, titleOf, type Group } from '../../dbquery.ts';
import type { DbData, Property, PropValue, Row, View } from '../../types.ts';
import { Popover, usePopover } from '../ui/Popover.tsx';
import { Cell, Chip, PropIcon } from './Cell.tsx';
import { nestRows, progressOf, subItemsOf, type Nested } from '../../subItems.ts';

export interface ViewProps {
  api: DatabaseApi;
  db: DbData;
  view: View;
  rows: Row[];
  onOpen: (rowId: string) => void;
  addRow: (values?: Record<string, PropValue>, after?: string | null) => void;
  onEditProp: (p: Property, anchor: HTMLElement) => void;
  patch: (p: Partial<View>) => void;
  readOnly: boolean;
  // Something typed in the search box is narrowing the rows.
  searching?: boolean;
}

const nothing = (p: ViewProps): string => (p.searching ? 'No rows match your search.' : p.view.filter.items.length ? 'No rows match this filter.' : 'No rows yet.');

export const titleProp = (db: DbData): Property => db.props.find((p) => p.type === 'title') ?? db.props[0];
export const shownProps = (db: DbData, view: View): Property[] =>
  view.visible.map((id) => db.props.find((p) => p.id === id)).filter((p): p is Property => !!p && p.type !== 'title');

// The tint a row gets from the view's color rules.
export function tintOf(api: DatabaseApi, db: DbData, view: View, row: Row): string {
  for (const rule of view.colors) {
    const prop = db.props.find((p) => p.id === rule.prop);
    // A rule with no value yet would tint every row.
    if (rule.value === undefined && !opsFor(prop?.type ?? 'text').find((o) => o.op === rule.op)?.noValue) continue;
    if (prop && matchRule({ prop: rule.prop, op: rule.op, value: rule.value }, prop, cellValue(db, row, prop, api.ctx), api.ctx)) return `bg-${rule.color}`;
  }
  return '';
}

function RowMenu({ api, db, row, onOpen, disabled }: { api: DatabaseApi; db: DbData; row: Row; onOpen: () => void; disabled: boolean }) {
  const pop = usePopover();
  const sub = subItemsOf(db);
  const copy = () => {
    const values: Record<string, PropValue> = {};
    for (const p of db.props) {
      const v = row.props[p.id];
      if (v !== undefined && !['formula', 'rollup', 'createdTime', 'createdBy', 'editedTime', 'editedBy', 'button', 'id'].includes(p.type)) values[p.id] = p.type === 'title' ? `${String(v)} (copy)` : v;
    }
    api.createRow(values);
  };
  return (
    <>
      <button className="icon-btn db-row-menu" aria-label={`Options for ${titleOf(db, row) || 'Untitled'}`} title="Row options" aria-haspopup="menu" onClick={(e) => { e.stopPropagation(); pop.toggle(e); }}><Icon n="more" /></button>
      {pop.isOpen && (
        <Popover anchor={pop.anchor} onClose={pop.close} width={180} label="Row options">
          <button className="db-opt" onClick={() => { pop.close(); onOpen(); }}>Open</button>
          {!disabled && (sub || api.canDesign) && <button className="db-opt" onClick={() => { pop.close(); api.addSubItem(row.id); }}>Add sub-item</button>}
          {!disabled && <button className="db-opt" onClick={() => { pop.close(); copy(); }}>Duplicate</button>}
          {!disabled && <button className="db-opt danger" onClick={() => { pop.close(); api.removeRow(row.id); toast(`“${titleOf(db, row) || 'Untitled'}” deleted.`, 'info', UNDO_SHOWN_MS, { label: 'Undo', onClick: () => api.removeRow(row.id, true) }); }}>Delete</button>}
        </Popover>
      )}
    </>
  );
}

// With sub-items on, a row sits indented under its parent, with an arrow to fold what is inside it and a count
// of its sub-items that are done.
const Nest = ({ db, n, folded, toggle }: { db: DbData; n?: Nested; folded?: boolean; toggle?: () => void }) => {
  if (!n) return null;
  const prog = n.kids ? progressOf(db, n.row) : null;
  return (
    <>
      {n.depth > 0 && <span className="db-indent" style={{ width: `calc(${n.depth} * var(--spacing-5, 20px))` }} aria-hidden />}
      {n.kids > 0
        ? <button className="db-fold" aria-expanded={!folded} aria-label={folded ? 'Show sub-items' : 'Hide sub-items'} onClick={(e) => { e.stopPropagation(); toggle?.(); }}>{folded ? '▸' : '▾'}</button>
        : <span className="db-fold" aria-hidden />}
      {prog && <small className="db-progress" title={`${prog.done} of ${prog.total} sub-items done`}>{prog.done}/{prog.total}</small>}
    </>
  );
};

const TitleCell = ({ api, db, row, readOnly, open, nest }: { api: DatabaseApi; db: DbData; row: Row; readOnly: boolean; open: () => void; nest?: ReactNode }) => (
  <div className="db-title-cell">
    {nest}
    {row.icon && <span aria-hidden>{row.icon}</span>}
    <Cell api={api} db={db} row={row} prop={titleProp(db)} readOnly={readOnly} />
    <button className="db-open" onClick={(e) => { e.stopPropagation(); open(); }} aria-label={`Open ${titleOf(db, row) || 'Untitled'}`}>Open</button>
  </div>
);

// Sub-item nesting for a list of rows (null when the view groups rows, or sub-items are off).
function useNesting(db: DbData, rows: Row[] | null) {
  const [closed, setClosed] = useState<ReadonlySet<string>>(() => new Set());
  const sub = subItemsOf(db);
  const list = sub && rows ? nestRows(rows, sub, closed) : null;
  const byId = new Map(list?.map((n) => [n.row.id, n]));
  const toggle = (id: string) => setClosed((s) => {
    const next = new Set(s);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  return { list, cell: (id: string) => (list ? <Nest db={db} n={byId.get(id)} folded={closed.has(id)} toggle={() => toggle(id)} /> : null) };
}

// ---- Table ----

// Narrow types get narrow columns, so the text ones have the room.
const COL_PX: Partial<Record<Property['type'], number>> = { checkbox: 96, number: 112, id: 88, date: 136, createdTime: 136, editedTime: 136, text: 184, multi: 176, relation: 176, formula: 144, status: 136, select: 136 };

// Arrow keys, Home and End move between cells. A cell's own control takes the focus; a cell without one takes it itself.
function gridKeys(e: KeyboardEvent<HTMLDivElement>) {
  const step = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1], Home: [0, -Infinity], End: [0, Infinity] }[e.key];
  const from = e.target as HTMLElement;
  // Pickers opened from a cell are drawn elsewhere on the page but still send their keys here.
  if (!step || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey || !e.currentTarget.contains(from) || from.closest('input:not([type="checkbox"]), select, textarea')) return;
  const cell = from.closest<HTMLElement>('[role="gridcell"], [role="columnheader"]');
  const row = cell?.closest<HTMLElement>('[role="row"]');
  if (!cell || !row) return;
  const rows = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="row"]:not(.db-foot)')];
  const next = rows[rows.indexOf(row) + step[0]];
  if (!next) return;
  const cells = [...next.children] as HTMLElement[];
  const to = cells[Math.max(0, Math.min(cells.length - 1, [...row.children].indexOf(cell) + step[1]))];
  e.preventDefault();
  (to.querySelector<HTMLElement>('.editable, input, .db-button, .db-row-menu') ?? to).focus();
}

export function TableView(p: ViewProps) {
  const { api, db, view, rows, onOpen, addRow, readOnly } = p;
  const props = shownProps(db, view);
  const groupProp = db.props.find((x) => x.id === view.group);
  const groups: Group[] = groupProp ? groupRows(rows, groupProp, db, api.ctx) : [{ key: '', label: '', rows }];
  const [folded, setFolded] = useState<Record<string, boolean>>({});
  const nest = useNesting(db, groupProp ? null : rows);
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<{ id: string; above: boolean } | null>(null);
  const canReorder = !readOnly && view.sorts.length === 0 && !groupProp;
  const widths = props.map((pr) => COL_PX[pr.type] ?? 160);
  const cols = `minmax(var(--db-title), 320fr) ${widths.map((w) => `minmax(${w}px, ${w}fr)`).join(' ')} 40px`;
  const canSchema = api.canDesign && (!db.locked || api.canManage);
  // The header stays at the top of the page while the rows scroll sideways in a box of their own; the two are kept level here.
  const head = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const level = (from: HTMLDivElement | null, to: HTMLDivElement | null) => { if (from && to && to.scrollLeft !== from.scrollLeft) to.scrollLeft = from.scrollLeft; };
  const drop = (target: Row) => {
    if (drag && over && drag !== target.id) {
      const at = rows.findIndex((x) => x.id === target.id);
      const after = over.above ? rows[at - 1]?.id ?? null : target.id;
      if (after !== drag) api.moveRow(drag, after);
    }
    setDrag(null);
    setOver(null);
  };

  return (
    <div className="db-table" role="grid" aria-label={api.meta?.title || 'Database'} aria-rowcount={rows.length + 1} onKeyDown={gridKeys} style={{ '--db-min': `calc(var(--db-title) + ${widths.reduce((t, w) => t + w, 40)}px)` } as CSSProperties}>
      <div className="db-head-box" role="rowgroup" ref={head} onScroll={() => level(head.current, body.current)}>
        <div className="db-head" role="row" style={{ gridTemplateColumns: cols }}>
          {[titleProp(db), ...props].map((pr) => (
            <HeaderCell key={pr.id} prop={pr} disabled={!canSchema} onEdit={p.onEditProp} />
          ))}
          <span role="columnheader" tabIndex={-1}><span className="sr-only">Row options</span></span>
        </div>
      </div>
      <div className="db-scroll" role="rowgroup" ref={body} onScroll={(e) => { level(body.current, head.current); e.currentTarget.parentElement?.toggleAttribute('data-scrolled', e.currentTarget.scrollLeft > 0); }}>
        {groups.map((g) => (
          <div key={g.key} className="db-group" role="presentation">
            {groupProp && (
              <button className="db-group-head" aria-expanded={!folded[g.key]} onClick={() => setFolded((f) => ({ ...f, [g.key]: !f[g.key] }))}>
                <span className={`db-chev ${folded[g.key] ? '' : 'open'}`}><Icon n="chevronRight" size={12} /></span>{g.option ? <Chip color={g.option.color}>{g.label}</Chip> : <span>{g.label}</span>}<small>{g.rows.length}</small>
              </button>
            )}
            {!folded[g.key] && (nest.list ? nest.list.map((n) => n.row) : g.rows).map((row) => (
              <div
                key={row.id}
                data-row={row.id}
                role="row"
                className={`db-row ${tintOf(api, db, view, row)} ${over?.id === row.id ? (over.above ? 'over-above' : 'over') : ''}`}
                style={{ gridTemplateColumns: cols }}
                draggable={canReorder}
                onDragStart={(e) => { setDrag(row.id); e.dataTransfer.effectAllowed = 'move'; }}
                onDragEnd={() => { setDrag(null); setOver(null); }}
                onDragOver={(e) => { if (!drag || drag === row.id) return; e.preventDefault(); const b = e.currentTarget.getBoundingClientRect(); const above = e.clientY < b.top + b.height / 2; if (over?.id !== row.id || over.above !== above) setOver({ id: row.id, above }); }}
                onDrop={(e) => { e.preventDefault(); drop(row); }}
              >
                <div role="gridcell" tabIndex={-1} className={`db-cell title ${view.wrap ? 'wrap' : ''}`}><TitleCell api={api} db={db} row={row} readOnly={readOnly} open={() => onOpen(row.id)} nest={nest.cell(row.id)} /></div>
                {props.map((pr) => (
                  <div role="gridcell" tabIndex={-1} key={pr.id} className={`db-cell ${view.wrap ? 'wrap' : ''}`}><Cell api={api} db={db} row={row} prop={pr} readOnly={readOnly} /></div>
                ))}
                <div role="gridcell" tabIndex={-1} className="db-cell tools"><RowMenu api={api} db={db} row={row} onOpen={() => onOpen(row.id)} disabled={readOnly} /></div>
              </div>
            ))}
            {!folded[g.key] && !readOnly && (
              <button className="db-new-row" onClick={() => addRow(groupProp && g.key ? { [groupProp.id]: groupProp.type === 'multi' ? [g.key] : g.key } : undefined)}>+ New</button>
            )}
          </div>
        ))}
        {rows.length === 0 && <p className="muted db-empty">{nothing(p)}</p>}
        {rows.length > 0 && <Footer {...p} props={props} cols={cols} />}
      </div>
    </div>
  );
}

function HeaderCell({ prop, disabled, onEdit }: { prop: Property; disabled: boolean; onEdit: (p: Property, a: HTMLElement) => void }) {
  return (
    <button role="columnheader" className="db-th" title={prop.name} disabled={disabled} onClick={(e) => onEdit(prop, e.currentTarget)} aria-label={disabled ? prop.name : `${prop.name}, property settings`}>
      <PropIcon type={prop.type} /> <span>{prop.name}</span>
    </button>
  );
}

function Footer({ api, db, view, rows, props, cols, patch }: ViewProps & { props: Property[]; cols: string }) {
  const any = Object.values(view.calc).some(Boolean);
  const ctx = api.ctx;
  const calcOf = (pr: Property): string => {
    const fn = view.calc[pr.id];
    if (!fn) return '';
    const v = aggregate(fn, rows.map((r) => cellValue(db, r, pr, ctx)), pr, ctx);
    if (v === null) return '';
    if (typeof v === 'number') return fn.startsWith('percent') ? `${v}%` : formatNumber(v, pr.type === 'number' && !['count', 'countValues', 'countUnique', 'countEmpty'].includes(fn) ? pr.format : 'plain');
    if (typeof v === 'object' && !Array.isArray(v)) return v.start;
    return Array.isArray(v) ? v.join(', ') : String(v);
  };
  return (
    <div className={`db-foot ${any ? 'any' : ''}`} role="row" style={{ gridTemplateColumns: cols }}>
      {[titleProp(db), ...props].map((pr) => (
        <label key={pr.id} className="db-calc">
          <select aria-label={`Calculate ${pr.name}`} value={view.calc[pr.id] ?? ''} onChange={(e) => patch({ calc: { ...view.calc, [pr.id]: e.target.value } })}>
            {CALC_CHOICES.filter((c) => !c.types || c.types.includes(pr.type)).map((c) => <option key={c.id} value={c.id}>{c.id ? c.label : 'Calculate'}</option>)}
          </select>
          <span>{calcOf(pr)}</span>
        </label>
      ))}
      <span />
    </div>
  );
}

// ---- Cards shared by board, gallery and feed ----

function Card({ api, db, view, row, onOpen, children, draggable, onDragStart, onDragEnd }: { api: DatabaseApi; db: DbData; view: View; row: Row; onOpen: () => void; children?: ReactNode; draggable?: boolean; onDragStart?: () => void; onDragEnd?: () => void }) {
  // On a board the column already says it.
  const props = shownProps(db, view).filter((p) => view.layout !== 'board' || p.id !== view.group);
  const cover = view.cardCover?.startsWith('prop:') ? cellValue(db, row, db.props.find((p) => p.id === view.cardCover!.slice(5)) ?? db.props[0], api.ctx) : null;
  const img = pictures.src(Array.isArray(cover) ? (cover as string[]).find((u) => /^https:\/\//i.test(u)) : undefined);
  return (
    <div className={`db-card size-${view.cardSize ?? 'medium'} ${tintOf(api, db, view, row)}`} draggable={draggable} onDragStart={onDragStart} onDragEnd={onDragEnd}>
      <button className="db-card-main" onClick={onOpen}>
        {img && <img src={img} alt="" loading="lazy" decoding="async" />}
        <b>{row.icon ? `${row.icon} ` : ''}{titleOf(db, row) || 'Untitled'}</b>
      </button>
      {props.filter((p) => { const v = cellValue(db, row, p, api.ctx); return v !== null && v !== '' && !(Array.isArray(v) && v.length === 0); }).slice(0, 6).map((p) => (
        <div key={p.id} className="db-card-prop"><Cell api={api} db={db} row={row} prop={p} readOnly compact /></div>
      ))}
      {children}
    </div>
  );
}

// ---- Board ----

const BOARDABLE = new Set(['select', 'status', 'multi', 'person', 'checkbox']);

export function BoardView(p: ViewProps) {
  const { api, db, view, rows, onOpen, addRow, readOnly } = p;
  const groupProp = db.props.find((x) => x.id === view.group && BOARDABLE.has(x.type));
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  if (!groupProp) {
    return <p className="muted db-empty">A board needs a select, status, multi-select, person or checkbox property for its columns. Choose one under Group, or add one under Properties.</p>;
  }
  const groups = groupRows(rows, groupProp, db, api.ctx);
  const valueFor = (g: Group): PropValue => {
    if (groupProp.type === 'checkbox') return g.key === 'yes';
    if (!g.key) return null;
    return groupProp.type === 'multi' || groupProp.type === 'person' ? [g.key] : g.key;
  };
  const move = (rowId: string, g: Group, after: string | null) => {
    api.updateRow(rowId, { [groupProp.id]: valueFor(g) });
    api.moveRow(rowId, after);
  };
  return (
    <div className="db-board">
      {groups.map((g) => (
        <section key={g.key} className={`db-col ${over === g.key ? 'over' : ''}`} aria-label={g.label} onDragOver={(e) => { if (drag) { e.preventDefault(); setOver(g.key); } }} onDragLeave={() => setOver(null)} onDrop={(e) => { e.preventDefault(); if (drag) move(drag, g, g.rows.filter((r) => r.id !== drag).at(-1)?.id ?? null); setDrag(null); setOver(null); }}>
          <header>{g.option ? <Chip color={g.option.color}>{g.label}</Chip> : <span className="muted">{g.label}</span>}<small>{g.rows.length}</small>
            {!readOnly && <button className="icon-btn" aria-label={`New row in ${g.label}`} onClick={() => addRow({ [groupProp.id]: valueFor(g) })}><Icon n="plus" size={14} /></button>}</header>
          {g.rows.map((row) => (
            <div key={row.id} onDragOver={(e) => { if (drag && drag !== row.id) e.preventDefault(); }} onDrop={(e) => { e.stopPropagation(); e.preventDefault(); if (drag && drag !== row.id) move(drag, g, row.id); setDrag(null); setOver(null); }}>
              <Card api={api} db={db} view={view} row={row} onOpen={() => onOpen(row.id)} draggable={!readOnly} onDragStart={() => setDrag(row.id)} onDragEnd={() => { setDrag(null); setOver(null); }} />
            </div>
          ))}
          {!readOnly && <button className="db-new-row" onClick={() => addRow({ [groupProp.id]: valueFor(g) })}>+ New</button>}
        </section>
      ))}
    </div>
  );
}

// ---- List ----

export function ListView(p: ViewProps) {
  const { api, db, view, rows, onOpen, addRow, readOnly } = p;
  const props = shownProps(db, view).slice(0, 4);
  const nest = useNesting(db, rows);
  return (
    <div className="db-list" role="list">
      {(nest.list ? nest.list.map((n) => n.row) : rows).map((row) => (
        <div key={row.id} role="listitem" className={`db-list-row ${tintOf(api, db, view, row)}`}>
          {nest.cell(row.id)}
          <button className="db-list-main" onClick={() => onOpen(row.id)}>
            <span className="db-list-icon" aria-hidden>{row.icon || <Icon n="file" size={15} />}</span><b title={titleOf(db, row)}>{titleOf(db, row) || 'Untitled'}</b>
          </button>
          <span className="db-list-props">
            {props.map((pr) => <span key={pr.id} className="db-list-prop"><Cell api={api} db={db} row={row} prop={pr} readOnly compact /></span>)}
          </span>
          <RowMenu api={api} db={db} row={row} onOpen={() => onOpen(row.id)} disabled={readOnly} />
        </div>
      ))}
      {rows.length === 0 && <p className="muted db-empty">{nothing(p)}</p>}
      {!readOnly && <button className="db-new-row" onClick={() => addRow()}>+ New</button>}
    </div>
  );
}

// ---- Gallery ----

export function GalleryView(p: ViewProps) {
  const { api, db, view, rows, onOpen, addRow, readOnly } = p;
  return (
    <div className={`db-gallery size-${view.cardSize ?? 'medium'}`}>
      {rows.map((row) => <Card key={row.id} api={api} db={db} view={view} row={row} onOpen={() => onOpen(row.id)} />)}
      {!readOnly && <button className="db-card new" onClick={() => addRow()}>+ New</button>}
      {rows.length === 0 && <p className="muted db-empty">{nothing(p)}</p>}
    </div>
  );
}

// ---- Feed ----

export function FeedView(p: ViewProps) {
  const { api, db, view, rows, onOpen, addRow, readOnly } = p;
  const props = shownProps(db, view);
  const { snap } = { snap: api.ctx };
  return (
    <div className="db-feed">
      {[...rows].sort((a, b) => b.editedAt - a.editedAt).map((row) => (
        <article key={row.id} className={`db-feed-item ${tintOf(api, db, view, row)}`}>
          <header>
            <button onClick={() => onOpen(row.id)}><b>{row.icon ? `${row.icon} ` : ''}{titleOf(db, row) || 'Untitled'}</b></button>
            <small className="muted">Edited by {snap.userName(row.editedBy)} · {new Date(row.editedAt).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}</small>
          </header>
          <dl>
            {props.map((pr) => {
              const text = asText(pr, cellValue(db, row, pr, api.ctx), api.ctx).join(', ');
              return text ? <div key={pr.id}><dt>{pr.name}</dt><dd><Cell api={api} db={db} row={row} prop={pr} readOnly={readOnly} /></dd></div> : null;
            })}
          </dl>
        </article>
      ))}
      {!readOnly && <button className="db-new-row" onClick={() => addRow()}>+ New</button>}
      {rows.length === 0 && <p className="muted db-empty">{nothing(p)}</p>}
    </div>
  );
}
