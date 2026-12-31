// The whiteboard's two bars. The main one, down the left side, holds what goes on the board. The second one, along the
// bottom, holds what happens around it: templates, Relay AI, comments, the timer, votes, presenting and history.
import { useEffect, useRef, useState } from 'react';
import { STAMPS, TIMER_SECONDS, VOTE_DOTS, timerLeft, type SessionOp, type SessionView } from '../../boardSession.ts';
import type { BoardTemplate } from '../../boardTemplates.ts';
import { toast } from '../../dialogs.ts';
import type { Color, ShapeKind } from '../../whiteboard.ts';
import { Btn, Fly, KIND_LABEL, MOD, Svg, Swatches } from './boardLook.tsx';

export type Tool = 'select' | 'hand' | 'draw' | 'marker' | 'eraser' | 'comment' | 'arrow' | 'stamp' | 'text' | 'frame' | 'section' | 'sticky' | 'rect' | 'ellipse' | 'diamond' | 'triangle' | 'mind';
export const SHAPE_TOOLS = ['rect', 'ellipse', 'diamond', 'triangle'] as const;
export type ShapeTool = (typeof SHAPE_TOOLS)[number];
export type Open = { id: string; from: HTMLElement } | null;
export type LiveKind = 'table' | 'board' | 'timeline';

const KEY: Partial<Record<Tool, string>> = { select: 'V', hand: 'H', sticky: 'N', text: 'T', rect: 'R', ellipse: 'O', diamond: 'D', triangle: 'G', arrow: 'A', frame: 'F', section: 'S', draw: 'P', marker: 'M', eraser: 'E', stamp: 'Q', mind: 'B', comment: 'C' };
export const TOOL_BY_KEY = Object.fromEntries(Object.entries(KEY).map(([t, k]) => [k.toLowerCase(), t])) as Record<string, Tool>;
const NAME: Record<Tool, string> = {
  select: 'Select', hand: 'Hand', sticky: 'Sticky note', text: 'Text', rect: 'Rectangle', ellipse: 'Ellipse', diamond: 'Diamond', triangle: 'Triangle', arrow: 'Connector', frame: 'Frame', section: 'Section',
  draw: 'Pen', marker: 'Highlighter', eraser: 'Eraser', stamp: 'Stamp', mind: 'Mind map', comment: 'Comment',
};
const nameOf = (t: Tool) => `${NAME[t]}${KEY[t] ? ` (${KEY[t]})` : ''}`;
const INK: Color[] = ['black', 'red', 'orange', 'yellow', 'green', 'teal', 'blue', 'violet', 'pink', 'gray'];

interface MainProps {
  tool: Tool;
  onTool: (t: Tool, e?: React.MouseEvent) => void;
  canEdit: boolean;
  canTalk: boolean;
  open: Open;
  setOpen: (o: Open) => void;
  shapeTool: ShapeTool;
  ink: { draw: Color; marker: Color };
  setInk: (t: 'draw' | 'marker', c: Color) => void;
  stamp: string;
  setStamp: (s: string) => void;
  onFiles: (files: File[]) => void;
  onLink: () => void;
  onNewData: (kind: LiveKind) => void;
  onData: (dbId: string) => void;
  databases: { id: string; title: string }[];
}

export function MainBar(p: MainProps) {
  const pictures = useRef<HTMLInputElement | null>(null);
  const files = useRef<HTMLInputElement | null>(null);
  const toggle = (id: string) => (e: React.MouseEvent<HTMLButtonElement>) => p.setOpen(p.open?.id === id ? null : { id, from: e.currentTarget });
  const close = () => p.setOpen(null);
  const pick = (t: Tool) => { p.onTool(t); close(); };
  const tool = (t: Tool) => <Btn label={nameOf(t)} icon={t} on={p.tool === t} onClick={(e) => { close(); p.onTool(t, e); }} />;
  // The button of a tool with choices picks it and shows them.
  const withChoices = (id: string, current: Tool, on: boolean) => (
    <Btn label={`${nameOf(current)}, with more choices`} icon={current} on={on || p.open?.id === id} className="more" menu onClick={(e) => { if (!on) p.onTool(current); toggle(id)(e); }} />
  );
  const [penTool, setPenTool] = useState<'draw' | 'marker'>('draw');
  const [boxTool, setBoxTool] = useState<'frame' | 'section'>('frame');
  useEffect(() => {
    if (p.tool === 'draw' || p.tool === 'marker') setPenTool(p.tool);
    if (p.tool === 'frame' || p.tool === 'section') setBoxTool(p.tool);
  }, [p.tool]);
  const chosen = (input: React.ChangeEvent<HTMLInputElement>) => {
    const list = [...(input.target.files ?? [])];
    // The same file can be chosen again right after.
    input.target.value = '';
    if (list.length) p.onFiles(list);
    close();
  };
  const id = p.open?.id;
  return (
    <>
      <nav className="wb-tools" aria-label="Tools">
        {tool('select')}
        {tool('hand')}
        {p.canEdit && (
          <>
            <span className="wb-sep" />
            {tool('sticky')}
            {tool('text')}
            {withChoices('shapes', p.shapeTool, (SHAPE_TOOLS as readonly Tool[]).includes(p.tool))}
            {tool('arrow')}
            {withChoices('boxes', boxTool, p.tool === 'frame' || p.tool === 'section')}
            {withChoices('pens', penTool, p.tool === 'draw' || p.tool === 'marker')}
            {tool('eraser')}
            {withChoices('stamps', 'stamp', p.tool === 'stamp')}
            <span className="wb-sep" />
            {tool('mind')}
            <Btn label="Tables, kanban and timelines" icon="data" className="more" menu on={id === 'data'} onClick={toggle('data')} />
            <Btn label="Pictures, files and links" icon="image" className="more" menu on={id === 'files'} onClick={toggle('files')} />
          </>
        )}
        {p.canTalk && <><span className="wb-sep" />{tool('comment')}</>}
      </nav>
      {/* Outside the panel: it stays while the browser's file window is open. */}
      <input ref={pictures} type="file" accept="image/*" multiple hidden onChange={chosen} aria-label="Pictures to add" />
      <input ref={files} type="file" multiple hidden onChange={chosen} aria-label="Files to add" />
      {p.open && id === 'shapes' && (
        <Fly from={p.open.from} side="right" label="Shapes" onClose={close}>
          <div className="wb-row">{SHAPE_TOOLS.map((t) => <Btn key={t} label={nameOf(t)} icon={t} on={p.tool === t} onClick={() => pick(t)} />)}</div>
        </Fly>
      )}
      {p.open && id === 'boxes' && (
        <Fly from={p.open.from} side="right" label="Frames and sections" onClose={close}>
          <button type="button" className="wb-choice" onClick={() => pick('frame')}><Svg n="frame" /><span><b>Frame</b><small>A slide, or a part to present</small></span><kbd>F</kbd></button>
          <button type="button" className="wb-choice" onClick={() => pick('section')}><Svg n="section" /><span><b>Section</b><small>A coloured area that keeps things together</small></span><kbd>S</kbd></button>
        </Fly>
      )}
      {p.open && id === 'pens' && (
        <Fly from={p.open.from} side="right" label="Pen and highlighter" onClose={close}>
          <div className="wb-row">
            <Btn label={nameOf('draw')} icon="draw" on={penTool === 'draw'} onClick={() => p.onTool('draw')} />
            <Btn label={nameOf('marker')} icon="marker" on={penTool === 'marker'} onClick={() => p.onTool('marker')} />
          </div>
          <Swatches inline label="Colour" colors={INK} current={p.ink[penTool]} fill={penTool === 'marker'} onPick={(c) => { p.setInk(penTool, c); close(); }} />
        </Fly>
      )}
      {p.open && id === 'stamps' && (
        <Fly from={p.open.from} side="right" label="Stamps" onClose={close}>
          <div className="wb-emojis">{STAMPS.map((s) => <button key={s} type="button" className={p.stamp === s ? 'on' : ''} aria-pressed={p.stamp === s} aria-label={`Stamp ${s}`} onClick={() => { p.setStamp(s); pick('stamp'); }}>{s}</button>)}</div>
        </Fly>
      )}
      {p.open && id === 'data' && (
        <Fly from={p.open.from} side="right" label="Tables, kanban and timelines" onClose={close}>
          <button type="button" className="wb-choice" onClick={() => { p.onNewData('table'); close(); }}><Svg n="data" /><span><b>Table</b><small>Tasks with status, person and date</small></span></button>
          <button type="button" className="wb-choice" onClick={() => { p.onNewData('board'); close(); }}><Svg n="kanban" /><span><b>Kanban board</b><small>Cards to drag from To do to Done</small></span></button>
          <button type="button" className="wb-choice" onClick={() => { p.onNewData('timeline'); close(); }}><Svg n="timeline" /><span><b>Timeline</b><small>Projects laid out over weeks</small></span></button>
          {p.databases.length > 0 && <h4>From this workspace</h4>}
          <div className="wb-scroll">{p.databases.map((d) => <button key={d.id} type="button" className="wb-choice slim" onClick={() => { p.onData(d.id); close(); }}><Svg n="data" size={15} /><span>{d.title || 'Untitled'}</span></button>)}</div>
        </Fly>
      )}
      {p.open && id === 'files' && (
        <Fly from={p.open.from} side="right" label="Pictures, files and links" onClose={close}>
          <button type="button" className="wb-choice" onClick={() => pictures.current?.click()}><Svg n="image" /><span><b>Picture</b><small>Or drop one on the board</small></span></button>
          <button type="button" className="wb-choice" onClick={() => files.current?.click()}><Svg n="file" /><span><b>File</b><small>Up to 10 MB</small></span></button>
          <button type="button" className="wb-choice" onClick={() => { close(); p.onLink(); }}><Svg n="globe" /><span><b>Link</b><small>YouTube, Vimeo, Loom and Figma open right here</small></span></button>
        </Fly>
      )}
    </>
  );
}

const clock = (ms: number): string => {
  const s = Math.ceil(ms / 1000);
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(h ? 2 : 1, '0');
  return `${h ? `${h}:` : ''}${mm}:${String(s % 60).padStart(2, '0')}`;
};

// What is left on the shared timer. Only small parts use this: they are drawn again four times a second.
function useTimeLeft(session: SessionView, skew: number): number | null {
  const t = session.timer;
  const [, tick] = useState(0);
  const left = t ? timerLeft(t, Date.now() + skew) : null;
  useEffect(() => {
    if (t?.endsAt === undefined) return;
    const every = window.setInterval(() => tick((n) => n + 1), 250);
    return () => window.clearInterval(every);
  }, [t?.endsAt]);
  return left;
}

// Says when the time is up, once, and only if the timer was still running when this board was opened. While someone
// presents, it also shows the time, as the bar that does so is away.
export function TimeUp({ session, skew, shown }: { session: SessionView; skew: number; shown: boolean }) {
  const t = session.timer;
  const left = useTimeLeft(session, skew);
  const running = useRef<number | null>(null);
  const over = t?.endsAt !== undefined && left === 0;
  useEffect(() => {
    if (t?.endsAt !== undefined && !over) running.current = t.endsAt;
    else if (over && running.current === t!.endsAt) {
      running.current = null;
      toast('Time’s up.', 'info', 6000);
    }
  }, [over, t]);
  return shown && t && left !== null ? <p className={`wb-notice quiet${left <= 10_000 ? ' ending' : ''}`} aria-label={`Timer, ${clock(left)} left`}><Svg n="timer" size={15} /><span className="wb-num">{clock(left)}</span></p> : null;
}

interface SecondProps {
  canEdit: boolean;
  canTalk: boolean;
  open: Open;
  setOpen: (o: Open) => void;
  undo: { can: boolean; go: () => void };
  redo: { can: boolean; go: () => void };
  templates: { list: BoardTemplate[]; fits: number };
  onTemplate: (t: BoardTemplate) => void;
  ai: boolean;
  panel: 'comments' | 'ai' | 'history' | null;
  setPanel: (p: 'comments' | 'ai' | 'history' | null) => void;
  openComments: number;
  session: SessionView;
  skew: number;
  act: (op: SessionOp) => void;
  page: string;
  others: number;
  onSummon: () => void;
  onFind: () => void;
  onPresent: () => void;
}

export function SecondBar(p: SecondProps) {
  const id = p.open?.id;
  const toggle = (what: string) => (e: React.MouseEvent<HTMLButtonElement>) => p.setOpen(id === what ? null : { id: what, from: e.currentTarget });
  const close = () => p.setOpen(null);
  const panel = (what: 'comments' | 'ai' | 'history') => () => { close(); p.setPanel(p.panel === what ? null : what); };
  const vote = p.session.vote;
  const t = p.session.timer;
  const left = useTimeLeft(p.session, p.skew);
  return (
    <>
      <nav className="wb-second" aria-label="Session">
        {p.canEdit && (
          <>
            <Btn label={`Undo (${MOD}Z)`} icon="undo" disabled={!p.undo.can} onClick={p.undo.go} />
            <Btn label={`Redo (${MOD}Shift Z)`} icon="redo" disabled={!p.redo.can} onClick={p.redo.go} />
            <span className="wb-sep" />
            <Btn label="Templates" icon="template" menu on={id === 'templates'} onClick={toggle('templates')} />
          </>
        )}
        {p.ai && p.canTalk && <Btn label="Relay AI" icon="spark" on={p.panel === 'ai'} onClick={panel('ai')} />}
        <Btn label={p.openComments ? `Comments, ${p.openComments} open` : 'Comments'} icon="comment" on={p.panel === 'comments'} onClick={panel('comments')} className={p.openComments ? 'wide' : ''}>{p.openComments ? <span className="wb-num">{p.openComments}</span> : null}</Btn>
        {p.canEdit && <span className="wb-sep" />}
        {(p.canEdit || t) && (
          <Btn label={t ? `Timer, ${clock(left ?? 0)} left` : 'Timer'} icon="timer" menu={p.canEdit} on={id === 'timer'} disabled={!p.canEdit} className={`${t ? 'wide timing' : ''}${t && (left ?? 0) <= 10_000 ? ' ending' : ''}${t && t.endsAt === undefined ? ' waiting' : ''}`} onClick={toggle('timer')}>
            {t ? <span className="wb-num" aria-hidden>{clock(left ?? 0)}</span> : null}
          </Btn>
        )}
        {p.canEdit && <Btn label="Vote" icon="vote" menu on={id === 'vote' || !!vote?.open} disabled={!!vote} onClick={toggle('vote')} />}
        {p.canEdit && <Btn label="Bring everyone to what I see" icon="summon" disabled={!p.others} onClick={() => { close(); p.onSummon(); }} />}
        <span className="wb-sep" />
        <Btn label={`Find on this board (${MOD}F)`} icon="search" onClick={() => { close(); p.onFind(); }} />
        <Btn label="Present" icon="present" onClick={() => { close(); p.onPresent(); }} />
        {p.canEdit && <Btn label="Version history" icon="history" on={p.panel === 'history'} onClick={panel('history')} />}
      </nav>
      {p.open && id === 'templates' && (
        <Fly from={p.open.from} side="up" label="Templates" onClose={close} wide>
          <TemplateList templates={p.templates} onPick={(x) => { close(); p.onTemplate(x); }} />
        </Fly>
      )}
      {p.open && id === 'timer' && <Fly from={p.open.from} side="up" label="Timer" onClose={close}><TimerPanel session={p.session} left={left} act={p.act} onDone={close} /></Fly>}
      {p.open && id === 'vote' && <Fly from={p.open.from} side="up" label="Start a vote" onClose={close}><VotePanel onStart={(question, each) => { p.act({ op: 'vote', do: 'start', question, each, page: p.page }); close(); }} /></Fly>}
    </>
  );
}

// `bare`: only the templates, without headings (the empty board has its own).
export function TemplateList({ templates, onPick, bare }: { bare?: boolean; templates: { list: BoardTemplate[]; fits: number }; onPick: (t: BoardTemplate) => void }) {
  const button = (t: BoardTemplate) => <button key={t.id} type="button" className="wb-choice" onClick={() => onPick(t)}><Preview t={t} /><span><b>{t.name}</b><small>{t.description}</small></span></button>;
  if (bare) return <>{templates.list.map(button)}</>;
  return (
    <>
      {templates.fits > 0 && <h4>Fits this board’s title</h4>}
      {templates.fits > 0 && <div className="wb-templates">{templates.list.slice(0, templates.fits).map(button)}</div>}
      <h4>{templates.fits ? 'All others' : 'Templates'}</h4>
      <div className="wb-templates">{templates.list.slice(templates.fits).map(button)}</div>
    </>
  );
}

// A template in miniature, drawn from its own shapes.
const minis = new Map<string, { box: string; parts: { x: number; y: number; w: number; h: number; c: string; r: number }[] }>();
function Preview({ t }: { t: BoardTemplate }) {
  let mini = minis.get(t.id);
  if (!mini) {
    let n = 0;
    const solid = t.build(() => `t${(n += 1)}`).filter((s) => s.kind !== 'arrow');
    const x = Math.min(...solid.map((s) => s.x));
    const y = Math.min(...solid.map((s) => s.y));
    const w = Math.max(...solid.map((s) => s.x + s.w)) - x;
    const h = Math.max(...solid.map((s) => s.y + s.h)) - y;
    mini = { box: `${x} ${y} ${w} ${h}`, parts: solid.map((s) => ({ x: s.x, y: s.y, w: s.w, h: s.kind === 'text' ? s.h / 2 : s.h, c: s.kind === 'text' ? 'text' : `${s.fill}${s.kind === 'section' ? ' area' : ''}`, r: s.kind === 'ellipse' || s.kind === 'mind' ? s.h / 2 : 12 })) };
    minis.set(t.id, mini);
  }
  return <svg className="wb-mini" viewBox={mini.box} aria-hidden>{mini.parts.map((q, i) => <rect key={i} x={q.x} y={q.y} width={q.w} height={q.h} rx={q.r} className={`mini-${q.c}`} />)}</svg>;
}

function TimerPanel({ session, left, act, onDone }: { session: SessionView; left: number | null; act: (op: SessionOp) => void; onDone: () => void }) {
  const [minutes, setMinutes] = useState('5');
  const t = session.timer;
  if (t) {
    return (
      <div className="wb-form">
        <p className="wb-clock">{clock(left ?? 0)}</p>
        <div className="wb-row">
          {t.endsAt !== undefined && (left ?? 0) > 0 && <button type="button" className="ghost-btn" onClick={() => act({ op: 'timer', do: 'pause' })}>Pause</button>}
          {t.endsAt === undefined && <button type="button" className="ghost-btn" onClick={() => act({ op: 'timer', do: 'resume' })}>Go on</button>}
          <button type="button" className="ghost-btn" onClick={() => act({ op: 'timer', do: 'add', seconds: 60 })}>1 more minute</button>
          <button type="button" className="ghost-btn" onClick={() => { act({ op: 'timer', do: 'stop' }); onDone(); }}>Stop</button>
        </div>
      </div>
    );
  }
  const n = Number(minutes.replace(',', '.'));
  const ok = Number.isFinite(n) && n * 60 >= TIMER_SECONDS.min && n * 60 <= TIMER_SECONDS.max;
  const start = (m: number) => { act({ op: 'timer', do: 'start', seconds: Math.round(m * 60) }); onDone(); };
  return (
    <form className="wb-form" onSubmit={(e) => { e.preventDefault(); if (ok) start(n); }}>
      <p>Everyone on the board sees the same time.</p>
      <div className="wb-row">{[1, 3, 5, 10, 25].map((m) => <button key={m} type="button" className="ghost-btn" onClick={() => start(m)}>{m} min</button>)}</div>
      <label>Minutes<input type="text" inputMode="decimal" value={minutes} onChange={(e) => setMinutes(e.target.value)} /></label>
      <button className="primary" disabled={!ok}>Start the timer</button>
    </form>
  );
}

function VotePanel({ onStart }: { onStart: (question: string, each: number) => void }) {
  const [question, setQuestion] = useState('');
  const [each, setEach] = useState<number>(VOTE_DOTS.standard);
  return (
    <form className="wb-form" onSubmit={(e) => { e.preventDefault(); onStart(question, each); }}>
      <label>What are you voting on?<input type="text" maxLength={140} placeholder="Which idea do we try first?" value={question} onChange={(e) => setQuestion(e.target.value)} /></label>
      <label>Votes for each person
        <span className="wb-row">
          <Btn label="Fewer votes" icon="minus" disabled={each <= VOTE_DOTS.min} onClick={() => setEach(each - 1)} />
          <output>{each}</output>
          <Btn label="More votes" icon="plus" disabled={each >= VOTE_DOTS.max} onClick={() => setEach(each + 1)} />
        </span>
      </label>
      <p>Votes stay hidden until you end it.</p>
      <button className="primary">Start voting</button>
    </form>
  );
}

// Over the canvas while a vote runs, and with its result after.
export function VoteBanner({ session, canEdit, nameOf, act, onGo }: { session: SessionView; canEdit: boolean; nameOf: (id: string) => { label: string; kind: ShapeKind } | null; act: (op: SessionOp) => void; onGo: (id: string) => void }) {
  const v = session.vote;
  if (!v) return null;
  const mine = v.mine.filter((id) => nameOf(id)).length;
  const people = `${v.voters} ${v.voters === 1 ? 'person has' : 'people have'} voted`;
  if (v.open) {
    return (
      <section className="wb-banner" aria-label="Vote">
        <p><b>{v.question || 'Vote'}</b><span>{v.each - mine} of {v.each} {v.each === 1 ? 'vote' : 'votes'} left · {people}</span></p>
        {canEdit && <button type="button" className="primary" onClick={() => act({ op: 'vote', do: 'end' })}>End and show result</button>}
      </section>
    );
  }
  const top = Object.entries(v.counts ?? {}).filter(([id]) => nameOf(id)).sort((a, b) => b[1] - a[1]).slice(0, 5);
  return (
    <section className="wb-banner result" aria-label="Vote result">
      <p><b>{v.question || 'Vote'}</b><span>{people}</span></p>
      {top.length ? <ol>{top.map(([id, n]) => { const s = nameOf(id)!; return <li key={id}><button type="button" onClick={() => onGo(id)}><span>{s.label || KIND_LABEL[s.kind]}</span><b>{n}</b></button></li>; })}</ol> : <p>Nobody voted.</p>}
      {canEdit && <button type="button" className="ghost-btn" onClick={() => act({ op: 'vote', do: 'clear' })}>Clear the vote</button>}
    </section>
  );
}
