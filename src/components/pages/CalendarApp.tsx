// Calendar: every dated row from every database you can open, in month, week and day views.
// Events are database rows, so adding, moving, editing and deleting here are the same row events the
// database views use, and the server checks the person may edit each row.
import { useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { localDay } from '../../dbquery.ts';
import { useRelayCtx } from '../../ctx.ts';
import { addDay, buildSpan, clock, daysBetween, endAt, hasTime, lanes, localeFirstDay, minutesOf, moveToDay, moveToTime, nudge, sourceHues, spanOf, stepAnchor, stretch, viewDays, type SpanInput } from '../../calendarMath.ts';
import { SOURCES, sourceItems } from '../../calendarSources.ts';
import { channelLabel } from '../../format.tsx';
import type { CalendarDb, CalendarItem, DateValue } from '../../types.ts';
import { Icon } from '../Icon.tsx';
import { Popover } from '../ui/Popover.tsx';
import { CalendarSubscribe } from './CalendarSubscribe.tsx';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const FIRST_DAY = localeFirstDay(typeof navigator === 'undefined' ? 'en-US' : navigator.language);
const WEEKDAYS = [...DAYS.slice(FIRST_DAY), ...DAYS.slice(0, FIRST_DAY)];
const HOUR = 44; // px per hour in the week and day grids
type View = 'month' | 'week' | 'day';
// Days an arrow key moves by: one sideways, a week up or down.
const STEP = new Map([['ArrowLeft', -1], ['ArrowRight', 1], ['ArrowUp', -7], ['ArrowDown', 7]]);

const keyOf = (it: CalendarItem) => `${it.dbId}.${it.rowId}.${it.propId}`;
const valueOf = (it: CalendarItem): DateValue => (it.end ? { start: it.start, end: it.end } : { start: it.start });
const long = (d: string, o: Intl.DateTimeFormatOptions) => new Date(`${d}T00:00:00Z`).toLocaleDateString(undefined, { ...o, timeZone: 'UTC' });
const today = () => localDay();

interface Draft { item?: CalendarItem; dbId: string; title: string; f: SpanInput; error: string }

export function CalendarApp({ onOpen, onPipelineItem }: { onOpen: (id: string) => void; onPipelineItem: (id: string) => void }) {
  const { send, listen, snap, openChannel } = useRelayCtx();
  // "+2 more": everything on that day, in a small panel at the button.
  const [more, setMore] = useState<{ day: string; anchor: HTMLElement } | null>(null);
  const [subscribing, setSubscribing] = useState(false);
  const [items, setItems] = useState<CalendarItem[] | null>(null);
  const [dbs, setDbs] = useState<CalendarDb[]>([]);
  const [view, setView] = useState<View>('month');
  const [anchor, setAnchor] = useState(today());
  const [hidden, setHidden] = useState<Record<string, boolean>>({});
  const [selected, setSelected] = useState<string>(today());
  const [draft, setDraft] = useState<Draft | null>(null);
  const [undo, setUndo] = useState<{ text: string; dbId: string; rowId: string } | null>(null);
  const dragged = useRef<CalendarItem | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  // The empty state's button stays off until the new database shows up, so a double click makes one.
  const [creating, setCreating] = useState(false);
  // Minutes since midnight, for the now-line; moves once a minute.
  const [nowMins, setNowMins] = useState(() => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); });
  useEffect(() => {
    const t = setInterval(() => { const d = new Date(); setNowMins(d.getHours() * 60 + d.getMinutes()); }, 60_000);
    return () => clearInterval(t);
  }, []);

  const refresh = () => send({ t: 'calendarFeed' });
  // One fetch for a burst of changes: our own edits (a moment later, so a refusal is set right) and the server's
  // notices that a database with dates changed.
  const soon = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const refreshSoon = (ms: number) => { clearTimeout(soon.current); soon.current = setTimeout(refresh, ms); };
  useEffect(() => () => clearTimeout(soon.current), []);
  useEffect(() => {
    const off = listen((ev) => {
      if (ev.t === 'calendarFeed') { setItems(ev.items); setDbs(ev.dbs); if (ev.dbs.length) setCreating(false); }
      if (ev.t === 'calendarChanged') refreshSoon(500);
    });
    refresh();
    return off;
  }, [listen, send]);
  // Changes are announced as they happen; this catches anything a notice can't (a database trashed, say).
  useEffect(() => {
    const t = setInterval(() => { if (!document.hidden) refresh(); }, 30_000);
    return () => clearInterval(t);
  }, [send]);
  // The week and day grids open scrolled to the morning, with the 07:00 label in full under the header.
  useEffect(() => { if (view !== 'month' && gridRef.current) gridRef.current.scrollTop = 7 * HOUR - 8; }, [view]);

  const editable = dbs.filter((d) => d.canEdit);
  // Reminders, scheduled messages and pipeline due dates, read-only, each with its own toggle.
  const extra = useMemo(
    () => sourceItems({ scheduled: snap.scheduled, channels: snap.channels, pipelines: snap.pipelines, botId: 'relaybot' }, (c) => (c.kind === 'dm' ? channelLabel(c, snap.users, snap.me) : `#${c.name}`)),
    [snap.scheduled, snap.channels, snap.pipelines, snap.users, snap.me],
  );
  const filters = [...dbs.map((d) => ({ id: d.id, title: d.title })), ...SOURCES.filter((s) => extra.some((i) => i.dbId === s.id))];
  const hues = useMemo(() => sourceHues([...dbs.map((d) => d.id), ...SOURCES.map((s) => s.id)]), [dbs]);
  const hueOf = (id: string) => `src-${hues.get(id) ?? 'gray'}`;
  const days = viewDays(view, anchor, FIRST_DAY);
  const month = anchor.slice(0, 7);

  // Items per day: an all-day item covers every day of its range; a timed one is cut to the day shown.
  const byDay = useMemo(() => {
    const m = new Map<string, CalendarItem[]>();
    for (const it of [...(items ?? []), ...extra]) {
      if (hidden[it.dbId]) continue;
      const s = it.start.slice(0, 10);
      const e = (it.end ?? it.start).slice(0, 10);
      for (let d = s, n = 0; d <= e && n < 62; d = addDay(d, 1), n++) (m.get(d) ?? m.set(d, []).get(d)!).push(it);
    }
    for (const list of m.values()) list.sort((a, b) => (minutesOf(a.start) ?? -1) - (minutesOf(b.start) ?? -1));
    return m;
  }, [items, extra, hidden]);

  // ---- Changes. Each updates the screen at once and asks the server; a refresh sets right any refusal.
  const settle = () => refreshSoon(350);
  function move(it: CalendarItem, v: DateValue) {
    setItems((list) => (list ?? []).map((x) => (keyOf(x) === keyOf(it) ? { ...x, start: v.start, end: v.end } : x)));
    send({ t: 'rowUpdate', id: it.dbId, rowId: it.rowId, props: { [it.propId]: v } });
    settle();
  }
  function remove(it: CalendarItem) {
    setItems((list) => (list ?? []).filter((x) => !(x.dbId === it.dbId && x.rowId === it.rowId)));
    send({ t: 'rowRemove', id: it.dbId, rowId: it.rowId });
    setUndo({ text: it.title, dbId: it.dbId, rowId: it.rowId });
    setDraft(null);
    settle();
  }
  function restore() {
    if (!undo) return;
    send({ t: 'rowRemove', id: undo.dbId, rowId: undo.rowId, restore: true });
    setUndo(null);
    settle();
  }
  function save() {
    if (!draft) return;
    const span = buildSpan(draft.f);
    if (typeof span === 'string') return setDraft({ ...draft, error: span });
    const title = draft.title.trim();
    if (draft.item) {
      const db = dbs.find((d) => d.id === draft.item!.dbId);
      send({ t: 'rowUpdate', id: draft.item.dbId, rowId: draft.item.rowId, props: { ...(db ? { [db.titleProp]: title } : {}), [draft.item.propId]: span } });
    } else {
      const db = dbs.find((d) => d.id === draft.dbId);
      if (!db) return setDraft({ ...draft, error: 'Pick a database.' });
      send({ t: 'rowCreate', id: db.id, props: { [db.titleProp]: title, [db.dateProp]: span } });
      setSelected(draft.f.date);
    }
    setDraft(null);
    settle();
  }
  function openNew(day: string, mins?: number) {
    setSelected(day);
    setUndo(null);
    setDraft({ dbId: editable[0]?.id ?? '', title: '', error: '', f: { date: day, time: mins === undefined ? '' : clock(mins), endDate: '', endTime: mins === undefined ? '' : clock(mins + 60) } });
  }
  // What opening an item does: edit it, open the row's page, or go where a Relay item lives.
  function activate(it: CalendarItem) {
    if (it.goTo && 'channel' in it.goTo) openChannel(it.goTo.channel);
    else if (it.goTo) onPipelineItem(it.goTo.pipelineItem);
    else if (it.canEdit) openEdit(it);
    else onOpen(`${it.dbId}.${it.rowId}`);
  }
  function openEdit(it: CalendarItem) {
    setUndo(null);
    setDraft({ item: it, dbId: it.dbId, title: it.title === 'Untitled' ? '' : it.title, error: '', f: spanOf(valueOf(it)) });
  }

  // ---- Dragging an event to another day (or hour) reschedules its row.
  const dragProps = (it: CalendarItem) => it.canEdit
    ? { draggable: true, onDragStart: (e: DragEvent) => { if (resizing.current) { e.preventDefault(); return; } dragged.current = it; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', keyOf(it)); }, onDragEnd: () => { dragged.current = null; } }
    : {};

  // ---- Dragging a timed event's bottom edge changes when it ends, in 15-minute steps, shown as it moves. Pointer
  // events rather than drag and drop, so it works with a finger and never starts moving the event instead.
  const [stretching, setStretching] = useState<{ key: string; day: string; end: number } | null>(null);
  const resizing = useRef(false);
  const skipClick = useRef(false);
  function startResize(e: ReactPointerEvent, it: CalendarItem, day: string, startMins: number) {
    e.preventDefault();
    e.stopPropagation();
    const column = (e.currentTarget as HTMLElement).closest('.cal-day-col');
    if (!column) return;
    const at = (y: number) => Math.min(1440, Math.max(startMins + 15, Math.round(((y - column.getBoundingClientRect().top) / HOUR) * 4) * 15));
    const key = keyOf(it);
    resizing.current = true;
    setStretching({ key, day, end: at(e.clientY) });
    const onMove = (ev: PointerEvent) => setStretching({ key, day, end: at(ev.clientY) });
    const onUp = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      resizing.current = false;
      setStretching(null);
      // The release would otherwise click the event and open its form.
      skipClick.current = true;
      setTimeout(() => { skipClick.current = false; }, 0);
      if (ev.type === 'pointercancel') return;
      const v = valueOf(it);
      const next = endAt(v, day, at(ev.clientY));
      if (next.end !== v.end) move(it, next);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  }
  const dropOn = (day: string, mins?: number) => ({
    onDragOver: (e: DragEvent) => { if (dragged.current) e.preventDefault(); },
    onDrop: (e: DragEvent) => {
      const it = dragged.current;
      dragged.current = null;
      if (!it) return;
      e.preventDefault();
      const v = valueOf(it);
      move(it, mins === undefined ? moveToDay(v, day) : moveToTime(v, day, mins));
    },
  });

  const chip = (it: CalendarItem, grid: 'month' | 'time') => (
    <button
      key={keyOf(it)}
      className={`db-cal-item ${hueOf(it.dbId)}`}
      title={`${it.title} · ${it.dbTitle}`}
      onClick={(e) => { e.stopPropagation(); setMore(null); setSelected(it.start.slice(0, 10)); activate(it); }}
      onKeyDown={(e) => eventKey(e, it, grid)}
      data-focus={`ev:${keyOf(it)}`}
      {...dragProps(it)}
    >
      {hasTime(it.start) && <b>{it.start.slice(11, 16)} </b>}{it.title}
    </button>
  );

  const title = view === 'month' ? long(`${month}-01`, { month: 'long', year: 'numeric' })
    : view === 'day' ? long(anchor, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
    : `${long(days[0], { month: 'short', day: 'numeric' })} – ${long(days[6], { month: 'short', day: 'numeric', year: 'numeric' })}`;
  const go = (dir: 1 | -1) => { const a = stepAnchor(view, anchor, dir); setAnchor(a); if (view === 'day') setSelected(a); };
  const dayItems = byDay.get(selected) ?? [];

  // ---- Keyboard (UI audit C7). One day of the grid is in the tab order: the selected one when it's shown.
  // Arrows move it by a day or a week (the view follows), N adds an event on it, and Alt+arrows move a focused
  // event by a day, or up and down by 15 minutes (a week in the month view).
  const focusDay = days.includes(selected) ? selected : days.includes(today()) ? today() : view === 'month' ? `${month}-01` : days[0];
  const focusNext = useRef<string | null>(null);
  useEffect(() => {
    const want = focusNext.current;
    focusNext.current = null;
    if (want) document.querySelector<HTMLElement>(`.cal-app [data-focus="${CSS.escape(want)}"]`)?.focus();
  });
  const showDay = (d: string) => { if (view === 'month' ? d.slice(0, 7) !== month : !days.includes(d)) setAnchor(d); };
  function dayKey(e: KeyboardEvent, day: string) {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const step = STEP.get(e.key);
    if (step !== undefined) {
      e.preventDefault();
      const next = addDay(day, step);
      setSelected(next);
      showDay(next);
      focusNext.current = `day:${next}`;
    } else if (e.key.toLowerCase() === 'n' && editable.length) {
      e.preventDefault();
      openNew(day);
    }
  }
  function eventKey(e: KeyboardEvent, it: CalendarItem, grid: 'month' | 'time') {
    const step = STEP.get(e.key);
    if (!e.altKey || !it.canEdit || step === undefined) return;
    e.preventDefault();
    const v = valueOf(it);
    // Alt+Shift+Up/Down: end 15 minutes earlier or later.
    if (e.shiftKey && grid === 'time' && hasTime(v.start) && Math.abs(step) === 7) {
      move(it, stretch(v, Math.sign(step) * 15));
      focusNext.current = `ev:${keyOf(it)}`;
      return;
    }
    const across = Math.abs(step) === 1;
    const next = across || grid === 'month' ? nudge(v, step) : nudge(v, 0, Math.sign(step) * 15);
    if (next.start === v.start) return;
    move(it, next);
    setSelected(next.start.slice(0, 10));
    showDay(next.start.slice(0, 10));
    focusNext.current = `ev:${keyOf(it)}`;
  }
  const dayKeys = (day: string) => ({ tabIndex: day === focusDay ? 0 : -1, 'data-focus': `day:${day}`, onKeyDown: (e: KeyboardEvent) => dayKey(e, day), 'aria-describedby': 'cal-keys' });

  // ---- Week and day grid: an all-day band, then 24 hour rows with timed events laid over them.
  function timeGrid() {
    return (
      <div className="cal-time" role="group" aria-label={title}>
        <div className="cal-time-head" style={{ gridTemplateColumns: `44px repeat(${days.length}, minmax(0, 1fr))` }}>
          <span />
          {days.map((d) => (
            <button key={d} className={`cal-col-head ${d === today() ? 'today' : ''} ${d === selected ? 'sel' : ''}`} onClick={() => setSelected(d)} {...dayKeys(d)} aria-label={dayLabel(d)} aria-current={d === today() ? 'date' : undefined}>
              {long(d, { weekday: 'short' })} <b>{Number(d.slice(8))}</b>
            </button>
          ))}
        </div>
        <div className="cal-time-allday" style={{ gridTemplateColumns: `44px repeat(${days.length}, minmax(0, 1fr))` }}>
          <span className="muted">all day</span>
          {days.map((d) => <div key={d} className="cal-allday-cell" {...dropOn(d)}>{(byDay.get(d) ?? []).filter((it) => !hasTime(it.start)).map((it) => chip(it, 'time'))}</div>)}
        </div>
        <div className="cal-time-scroll" ref={gridRef}>
          <div className="cal-time-body" style={{ gridTemplateColumns: `44px repeat(${days.length}, minmax(0, 1fr))`, height: 24 * HOUR }}>
            <div className="cal-hours">{Array.from({ length: 24 }, (_, h) => <span key={h} style={{ height: HOUR }}>{h === 0 ? '' : clock(h * 60)}</span>)}</div>
            {days.map((d) => {
              const timed = (byDay.get(d) ?? []).filter((it) => hasTime(it.start));
              const spans = timed.map((it) => {
                const s = it.start.slice(0, 10) === d ? minutesOf(it.start)! : 0;
                const e = it.end && it.end.slice(0, 10) >= d && hasTime(it.end) ? (it.end.slice(0, 10) === d ? minutesOf(it.end)! : 1440) : s + 60;
                const live = stretching && stretching.key === keyOf(it) && stretching.day === d ? stretching.end : e;
                return { start: s, end: Math.min(Math.max(live, s + 20), 1440) };
              });
              const place = lanes(spans);
              return (
                <div key={d} className={`cal-day-col ${d === today() ? 'today' : ''}`}>
                  {Array.from({ length: 24 }, (_, h) => (
                    <div key={h} className="cal-slot" style={{ height: HOUR }} onClick={() => openNew(d, h * 60)} {...dropOn(d, h * 60)} />
                  ))}
                  {d === today() && <div className="cal-now" style={{ top: (nowMins / 60) * HOUR }} aria-hidden />}
                  {timed.map((it, i) => (
                    <button
                      key={keyOf(it)}
                      className={`cal-event ${hueOf(it.dbId)}${spans[i].end - spans[i].start < 45 ? ' short' : ''}`}
                      style={{ top: (spans[i].start / 60) * HOUR, height: Math.max(((spans[i].end - spans[i].start) / 60) * HOUR - 2, 18), left: `${(place[i].lane / place[i].of) * 100}%`, width: `calc(${100 / place[i].of}% - 2px)` }}
                      title={`${it.title} · ${it.dbTitle}`}
                      onClick={(e) => { e.stopPropagation(); if (skipClick.current) return; setSelected(d); activate(it); }}
                      onKeyDown={(e) => eventKey(e, it, 'time')}
                      data-focus={`ev:${keyOf(it)}`}
                      {...dragProps(it)}
                    >
                      <b>{it.start.slice(11, 16)}</b> {it.title}
                      {/* Only on the day it ends; Alt+Shift+Up/Down does the same from the keyboard. */}
                      {it.canEdit && (!it.end || it.end.slice(0, 10) === d) && (
                        <span className="cal-resize" aria-hidden onPointerDown={(e) => startResize(e, it, d, spans[i].start)} onClick={(e) => e.stopPropagation()} />
                      )}
                    </button>
                  ))}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  const dayLabel = (day: string) => { const n = byDay.get(day)?.length ?? 0; return `${long(day, { weekday: 'long', month: 'long', day: 'numeric' })}, ${n} item${n === 1 ? '' : 's'}`; };

  function monthGrid() {
    return (
      <div className="db-cal-grid" role="grid" aria-label={title}>
        <div role="row" className="cal-row">{WEEKDAYS.map((d) => <div key={d} className="db-cal-dow" role="columnheader">{d}</div>)}</div>
        {Array.from({ length: days.length / 7 }, (_, w) => days.slice(w * 7, w * 7 + 7)).map((week) => <div key={week[0]} role="row" className="cal-row">{week.map((day) => {
          const list = byDay.get(day) ?? [];
          return (
            <div key={day} role="gridcell" aria-selected={selected === day} className={`db-cal-day ${day.slice(0, 7) !== month ? 'out' : ''} ${day === today() ? 'today' : ''} ${selected === day ? 'sel' : ''}`} onClick={() => setSelected(day)} onDoubleClick={() => openNew(day)} {...dropOn(day)}>
              <button className="db-cal-num" aria-label={dayLabel(day)} aria-current={day === today() ? 'date' : undefined} onClick={() => setSelected(day)} {...dayKeys(day)}>{Number(day.slice(8))}</button>
              {editable.length > 0 && <button className="db-cal-add icon-btn" aria-label={`Add an event on ${long(day, { month: 'long', day: 'numeric' })}`} onClick={(e) => { e.stopPropagation(); openNew(day); }}>+</button>}
              {list.slice(0, 3).map((it) => chip(it, 'month'))}
              {list.length > 3 && <button className="db-cal-more" aria-haspopup="dialog" aria-expanded={more?.day === day} aria-label={`${list.length - 3} more on ${long(day, { month: 'long', day: 'numeric' })}`} onClick={(e) => { e.stopPropagation(); setSelected(day); setMore(more ? null : { day, anchor: e.currentTarget }); }}>+{list.length - 3}<span> more</span></button>}
            </div>
          );
        })}</div>)}
      </div>
    );
  }

  function form() {
    if (!draft) return null;
    const set = (patch: Partial<SpanInput>) => setDraft({ ...draft, error: '', f: { ...draft.f, ...patch } });
    const timed = !!draft.f.time;
    return (
      <form className="cal-form" onSubmit={(e) => { e.preventDefault(); save(); }} onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); setDraft(null); focusNext.current = `day:${selected}`; } }}>
        <h2>{draft.item ? 'Edit event' : 'New event'}</h2>
        <label>Title<input autoFocus value={draft.title} placeholder="Untitled" maxLength={200} onChange={(e) => setDraft({ ...draft, title: e.target.value })} /></label>
        {!draft.item && (
          <label>Database
            <select value={draft.dbId} onChange={(e) => setDraft({ ...draft, dbId: e.target.value })}>
              {editable.map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}
            </select>
          </label>
        )}
        <div className="cal-form-row">
          <label>Date<input type="date" required value={draft.f.date} onChange={(e) => set({ date: e.target.value })} /></label>
          <label>Time<input type="time" value={draft.f.time} onChange={(e) => set({ time: e.target.value, ...(e.target.value ? {} : { endTime: '' }) })} /></label>
        </div>
        <div className="cal-form-row">
          <label>Ends<input type="date" min={draft.f.date} value={draft.f.endDate} onChange={(e) => set({ endDate: e.target.value })} /></label>
          <label>At<input type="time" disabled={!timed} value={draft.f.endTime} onChange={(e) => set({ endTime: e.target.value })} /></label>
        </div>
        {draft.error && <p className="cal-error" role="alert">{draft.error}</p>}
        <div className="cal-form-actions">
          <button type="submit" className="primary">{draft.item ? 'Save' : 'Add event'}</button>
          <button type="button" className="ghost-btn" onClick={() => setDraft(null)}>Cancel</button>
          {draft.item && (
            <>
              <button type="button" className="ghost-btn" onClick={() => onOpen(`${draft.item!.dbId}.${draft.item!.rowId}`)}>Open page</button>
              <button type="button" className="ghost-btn danger" onClick={() => remove(draft.item!)}>Delete</button>
            </>
          )}
        </div>
      </form>
    );
  }

  const noPlace = items !== null && dbs.length === 0 && extra.length === 0;
  const createDb = () => { setCreating(true); send({ t: 'dbCreate', parentId: null, title: 'Events', preset: 'tasks', layout: 'calendar', teamspaceId: 'general', shared: true }); settle(); setTimeout(() => setCreating(false), 5000); };
  return (
    <div className="home-view cal-app">
      <header className="cal-head">
        <div className="cal-title">
          <h1 className="page-title">{title}</h1>
          <p className="muted">Everything with a date: database rows, pipeline due dates, your reminders and scheduled messages.</p>
        </div>
        <span className="cal-controls">
          <span className="cal-views" role="group" aria-label="View">
            {(['month', 'week', 'day'] as const).map((v) => (
              <button key={v} className={`ghost-btn ${view === v ? 'on' : ''}`} aria-pressed={view === v} onClick={() => { setView(v); setAnchor(selected); }}>{v[0].toUpperCase() + v.slice(1)}</button>
            ))}
          </span>
          <button className="icon-btn" aria-label={`Previous ${view}`} onClick={() => go(-1)}><span className="cal-back"><Icon n="chevronRight" /></span></button>
          <button className="ghost-btn" onClick={() => { setAnchor(today()); setSelected(today()); }}>Today</button>
          <button className="icon-btn" aria-label={`Next ${view}`} onClick={() => go(1)}><Icon n="chevronRight" /></button>
          <button className="ghost-btn" onClick={() => setSubscribing(true)}>Subscribe</button>
        </span>
        {editable.length > 0 && <button className="primary cal-new" onClick={() => openNew(selected)}><Icon n="plus" /> New event</button>}
      </header>
      {subscribing && <CalendarSubscribe onClose={() => setSubscribing(false)} />}
      {filters.length > 1 && (
        <div className="cal-filters" role="group" aria-label="Shown on the calendar">
          {filters.map((d) => (
            <label key={d.id} className="db-check-row"><input type="checkbox" checked={!hidden[d.id]} onChange={(e) => setHidden((h) => ({ ...h, [d.id]: !e.target.checked }))} /> <span className={`cal-swatch ${hueOf(d.id)}`} aria-hidden /> {d.title}</label>
          ))}
        </div>
      )}
      {undo && (
        <p className="cal-undo" role="status">Deleted “{undo.text}”. <button className="ghost-btn" onClick={restore}>Undo</button></p>
      )}
      {items === null ? <p className="muted">Loading…</p> : noPlace ? (
        <div className="empty-card">
          <p><b>Nothing on the calendar yet.</b></p>
          <p className="muted">Events are rows in a database with a date property.</p>
          <button className="primary" disabled={creating} onClick={createDb}>{creating ? 'Creating…' : 'Create a calendar database'}</button>
          {snap.pages.some((n) => n.kind === 'database') && <p className="muted db-note">Or add a date property to a database you already have.</p>}
        </div>
      ) : (
        <div className="cal-layout">
          <p id="cal-keys" className="sr-only">Arrow keys move between days, N adds an event, Alt and an arrow key move the focused event, and Alt+Shift+Up or Down make it end earlier or later.</p>
          {view === 'month' ? monthGrid() : timeGrid()}
          {more && (
            <Popover anchor={more.anchor} onClose={() => setMore(null)} label={long(more.day, { weekday: 'long', month: 'long', day: 'numeric' })} width={260} className="cal-more">
              <h2>{long(more.day, { weekday: 'long', month: 'long', day: 'numeric' })}</h2>
              {(byDay.get(more.day) ?? []).map((it) => chip(it, 'month'))}
            </Popover>
          )}
          <aside className="cal-day" aria-label="Selected day">
            {draft ? form() : (
              <>
                <h2>{long(selected, { weekday: 'long', month: 'long', day: 'numeric' })}</h2>
                {dayItems.length === 0 ? <p className="muted">Nothing on this day.</p> : (
                  <ul className="home-list">
                    {dayItems.map((it) => (
                      <li key={keyOf(it)}>
                        <button className="cal-day-item" onClick={() => activate(it)}>
                          <span className={`cal-swatch ${hueOf(it.dbId)}`} aria-hidden />
                          <b>{it.title}</b>
                          <small>{it.dbTitle} · {it.prop}{hasTime(it.start) ? ` · ${it.start.slice(11, 16)}${it.end && hasTime(it.end) ? `–${it.end.slice(11, 16)}` : ''}` : ''}{it.end && daysBetween(it.start, it.end) > 0 ? ` · until ${long(it.end.slice(0, 10), { month: 'short', day: 'numeric' })}` : ''}</small>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {editable.length > 0 && <button className="ghost-btn" onClick={() => openNew(selected)}><Icon n="plus" /> Add an event on this day</button>}
                {editable.length === 0 && dbs.length > 0 && <p className="muted db-note">You can view these events but not change them.</p>}
                {dbs.length === 0 && (
                  <>
                    <p className="muted db-note">Your reminders, scheduled messages and due dates show here. Events of your own need a database with a date.</p>
                    <button className="ghost-btn" disabled={creating} onClick={createDb}>{creating ? 'Creating…' : 'Create a calendar database'}</button>
                  </>
                )}
              </>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}
