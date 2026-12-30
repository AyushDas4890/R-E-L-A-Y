// The panels beside a whiteboard: Relay AI and version history. (Comments are the pages' own, SidePanels.tsx.)
import { useEffect, useRef, useState } from 'react';
import type { AiAnswer, AiAsk, AiTask } from '../../boardAi.ts';
import { useRelayCtx } from '../../ctx.ts';
import { confirmDialog, promptDialog, toast } from '../../dialogs.ts';
import type { BoardVersion } from '../../types.ts';
import type { BoardDoc } from '../../whiteboard.ts';
import { ago } from '../pages/SidePanels.tsx';
import { Svg, nid } from './boardLook.tsx';

interface AiProps {
  boardId: string;
  page: string;
  canEdit: boolean;
  // The selected shapes with words on them; Relay AI then works on these alone.
  selected: string[];
  textOf: (id: string) => string;
  onIdeas: (notes: string[]) => void;
  onSummary: (text: string) => void;
  onGroups: (groups: { name: string; ids: string[] }[]) => void;
  onPlan: (goal: string, tasks: AiTask[], as: 'tasks' | 'notes') => void;
  onClose: () => void;
}

const ASKED: Record<AiAsk['kind'], string> = { ideas: 'Thinking of ideas…', summary: 'Reading the board…', group: 'Sorting the notes…', plan: 'Making a plan…' };

export function BoardAiPanel({ boardId, page, canEdit, selected, textOf, onIdeas, onSummary, onGroups, onPlan, onClose }: AiProps) {
  const { send, listen, online } = useRelayCtx();
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState<AiAsk['kind'] | null>(null);
  const [error, setError] = useState('');
  const [got, setGot] = useState<AiAnswer | null>(null);
  // Which ideas or tasks to take: all, until some are unticked.
  const [off, setOff] = useState<Set<number>>(new Set());
  const req = useRef('');
  useEffect(() => listen((ev) => {
    if (ev.t !== 'boardAi' || ev.id !== boardId || ev.req !== req.current) return;
    req.current = '';
    setBusy(null);
    setError(ev.error ?? '');
    setGot(ev.answer ?? null);
    setOff(new Set());
  }), [listen, boardId]);
  // An answer that never comes (the server restarted, the connection dropped) doesn't leave the panel waiting.
  useEffect(() => {
    if (!busy) return;
    const t = window.setTimeout(() => { req.current = ''; setBusy(null); setError('No answer came. Try again.'); }, 200_000);
    return () => window.clearTimeout(t);
  }, [busy]);
  const ask = (a: AiAsk) => {
    req.current = nid();
    setBusy(a.kind);
    setError('');
    setGot(null);
    send({ t: 'boardAi', id: boardId, page, req: req.current, ask: a });
  };
  const flip = (i: number) => setOff((o) => { const n = new Set(o); if (!n.delete(i)) n.add(i); return n; });
  const done = () => setGot(null);
  const off1 = !!busy || !online;
  const some = selected.length ? `the ${selected.length} selected` : 'this page';
  const copy = (text: string) => navigator.clipboard.writeText(text).then(() => toast('Copied.'), () => toast('The browser blocked copying.', 'error'));

  return (
    <aside className="side-panel" aria-label="Relay AI">
      <header><h2>Relay AI</h2><button type="button" className="icon-btn" aria-label="Close Relay AI" title="Close" onClick={onClose}>✕</button></header>
      <p className="muted db-note">The words on this board are sent to Claude, by Anthropic, when you ask. Nothing is added until you say so.</p>
      {canEdit && (
        <form className="cm-form" onSubmit={(e) => { e.preventDefault(); if (prompt.trim()) ask({ kind: 'ideas', prompt, count: 8 }); }}>
          <textarea rows={2} aria-label="What should the ideas be about?" placeholder="Ideas for… a launch event, a shorter sign-up" maxLength={500} value={prompt} onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (prompt.trim() && !off1) ask({ kind: 'ideas', prompt, count: 8 }); } }} />
          <div className="cm-row"><span /><button className="primary" disabled={!prompt.trim() || off1}>Give me ideas</button></div>
        </form>
      )}
      <div className="ai-actions">
        <button type="button" className="ghost-btn" disabled={off1} onClick={() => ask({ kind: 'summary' })}>Summarise the whole board</button>
        {canEdit && <button type="button" className="ghost-btn" disabled={off1} onClick={() => ask({ kind: 'group', ids: selected })}>Group {selected.length ? 'the selected notes' : 'all notes'}</button>}
        {canEdit && <button type="button" className="ghost-btn" disabled={off1} onClick={() => ask({ kind: 'plan', ids: selected })}>Turn {some} into a plan</button>}
      </div>
      <div role="status">
        {busy && <p className="wb-thinking"><Svg n="spark" size={16} /> {ASKED[busy]}</p>}
        {error && <p className="wb-ai-error">{error}</p>}
      </div>
      {got?.kind === 'ideas' && (
        <div className="ai-out">
          <h3>Ideas</h3>
          <ul className="wb-picks">{got.notes.map((n, i) => <li key={i}><label><input type="checkbox" checked={!off.has(i)} onChange={() => flip(i)} /><span>{n}</span></label></li>)}</ul>
          <div className="db-row-btns"><button type="button" className="primary" disabled={off.size === got.notes.length} onClick={() => { onIdeas(got.notes.filter((_, i) => !off.has(i))); done(); }}>Add {got.notes.length - off.size} as sticky notes</button></div>
        </div>
      )}
      {got?.kind === 'summary' && (
        <div className="ai-out">
          <h3>Summary</h3>
          <p>{got.text}</p>
          {got.points.length > 0 && <ul>{got.points.map((x, i) => <li key={i}>{x}</li>)}</ul>}
          {got.questions.length > 0 && <><h3>Still open</h3><ul>{got.questions.map((x, i) => <li key={i}>{x}</li>)}</ul></>}
          <div className="db-row-btns">
            {canEdit && <button type="button" className="primary" onClick={() => { onSummary(summaryText(got)); done(); }}>Add to the board</button>}
            <button type="button" onClick={() => void copy(summaryText(got))}>Copy</button>
          </div>
        </div>
      )}
      {got?.kind === 'group' && (
        <div className="ai-out">
          <h3>{got.groups.length} groups</h3>
          <ul className="wb-groups">{got.groups.map((g, i) => <li key={i}><b>{g.name}</b><ul>{g.ids.map((id) => <li key={id}>{textOf(id).slice(0, 80) || 'A note that is gone'}</li>)}</ul></li>)}</ul>
          <div className="db-row-btns"><button type="button" className="primary" onClick={() => { onGroups(got.groups); done(); }}>Move the notes into sections</button></div>
        </div>
      )}
      {got?.kind === 'plan' && (
        <div className="ai-out">
          <h3>Plan</h3>
          {got.goal && <p>{got.goal}</p>}
          <ul className="wb-picks">{got.tasks.map((x, i) => <li key={i}><label><input type="checkbox" checked={!off.has(i)} onChange={() => flip(i)} /><span><b>{x.title}</b><small>{x.priority}{x.why ? ` · ${x.why}` : ''}</small></span></label></li>)}</ul>
          <div className="db-row-btns">
            <button type="button" className="primary" disabled={off.size === got.tasks.length} onClick={() => { onPlan(got.goal, got.tasks.filter((_, i) => !off.has(i)), 'tasks'); done(); }}>Make {got.tasks.length - off.size} Relay tasks</button>
            <button type="button" disabled={off.size === got.tasks.length} onClick={() => { onPlan(got.goal, got.tasks.filter((_, i) => !off.has(i)), 'notes'); done(); }}>Add as notes</button>
          </div>
        </div>
      )}
    </aside>
  );
}

const summaryText = (a: Extract<AiAnswer, { kind: 'summary' }>): string => [a.text, ...(a.points.length ? ['', ...a.points.map((x) => `• ${x}`)] : []), ...(a.questions.length ? ['', 'Still open:', ...a.questions.map((x) => `• ${x}`)] : [])].join('\n');

export function BoardHistoryPanel({ boardId, locked, onPreview, onClose }: { boardId: string; locked: boolean; onPreview: (v: { id: string; board: BoardDoc } | null) => void; onClose: () => void }) {
  const { snap, send, listen } = useRelayCtx();
  const [versions, setVersions] = useState<BoardVersion[] | null>(null);
  const [seen, setSeen] = useState<string | null>(null);
  const show = useRef(onPreview);
  show.current = onPreview;
  useEffect(() => {
    const off = listen((ev) => {
      if (ev.t !== 'boardHistory' || ev.id !== boardId) return;
      setVersions(ev.versions);
      if (ev.preview) {
        setSeen(ev.preview.id);
        show.current(ev.preview);
      }
    });
    send({ t: 'boardHistory', id: boardId });
    return () => { off(); show.current(null); };
  }, [boardId, listen, send]);
  const back = () => { setSeen(null); onPreview(null); };
  const keep = async () => {
    const name = await promptDialog({ title: 'Keep this version', label: 'Name', placeholder: 'Before the workshop', confirmLabel: 'Keep' });
    if (name !== null) send({ t: 'boardKeep', id: boardId, name });
  };
  const restore = async (id: string) => {
    if (!(await confirmDialog({ title: 'Restore this version?', message: 'It replaces the board for everyone. What is on it now is kept in the history.', confirmLabel: 'Restore' }))) return;
    send({ t: 'boardRestore', id: boardId, versionId: id });
    onClose();
  };
  return (
    <aside className="side-panel" aria-label="Version history">
      <header><h2>Version history</h2><button type="button" className="icon-btn" aria-label="Close version history" title="Close" onClick={onClose}>✕</button></header>
      <button type="button" className="ghost-btn" onClick={() => void keep()}>Keep the board as it is now</button>
      {versions === null && <p className="muted db-note">Loading…</p>}
      {versions?.length === 0 && <div className="side-empty"><Svg n="history" size={20} /><b>No earlier versions yet</b><p className="muted">While people work, a version is kept every ten minutes.</p></div>}
      <ul className="cm-list">
        {versions?.map((v) => (
          <li key={v.id} className={`hist ${seen === v.id ? 'on' : ''}`}>
            <button type="button" aria-pressed={seen === v.id} onClick={() => (seen === v.id ? back() : send({ t: 'boardHistory', id: boardId, versionId: v.id }))}>
              <b>{v.name ?? ago(v.at)}</b><small>{v.name ? `${ago(v.at)} · ` : ''}{snap.users[v.by]?.name ?? 'Someone'}</small>
            </button>
            {seen === v.id && <div className="db-row-btns"><button type="button" className="primary" disabled={locked} onClick={() => void restore(v.id)}>Restore</button><button type="button" onClick={back}>Back to now</button></div>}
          </li>
        ))}
      </ul>
    </aside>
  );
}
