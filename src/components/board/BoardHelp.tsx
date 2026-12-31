// Finding words on a whiteboard, its right-click menu, and the list of its keys.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { findOnBoard } from '../../boardArrange.ts';
import type { BoardDoc } from '../../whiteboard.ts';
import { Modal } from '../db/DbSettings.tsx';
import { Btn, KIND_LABEL, MOD, Svg } from './boardLook.tsx';

export function BoardFind({ doc, here, onGo, onClose }: { doc: BoardDoc; here: string; onGo: (id: string) => void; onClose: () => void }) {
  const [words, setWords] = useState('');
  const [at, setAt] = useState(-1);
  // The page it was opened on: the order stays while going from one to the next.
  const [first] = useState(here);
  const found = useMemo(() => findOnBoard(doc, words, first), [doc, words, first]);
  const list = useRef<HTMLUListElement | null>(null);
  const input = useRef<HTMLInputElement | null>(null);
  useEffect(() => input.current?.focus(), []);
  useEffect(() => { list.current?.children[at]?.scrollIntoView({ block: 'nearest' }); }, [at]);
  const go = (n: number) => {
    if (!found.length) return;
    const next = (n + found.length) % found.length;
    setAt(next);
    onGo(found[next].id);
  };
  return (
    <section className="wb-find" role="search" aria-label="Find on this board"
      onKeyDown={(e) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); }
        else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') { e.preventDefault(); input.current?.select(); }
      }}>
      <div className="wb-find-row">
        <Svg n="search" size={16} />
        <input ref={input} type="text" aria-label="Find on this board" placeholder="Find on this board" value={words} onChange={(e) => { setWords(e.target.value); setAt(-1); }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'Enter') { e.preventDefault(); go(e.shiftKey ? at - 1 : at + 1); }
            else if (e.key === 'ArrowDown') { e.preventDefault(); go(at + 1); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); go(at < 0 ? -1 : at - 1); }
          }} />
        {words.trim() && <span className="wb-num" role="status">{found.length ? `${at + 1 || '–'} of ${found.length}` : 'None'}</span>}
        <Btn label="Close" icon="close" onClick={onClose} />
      </div>
      {found.length > 0 && (
        <ul ref={list}>
          {found.map((f, i) => (
            <li key={`${f.page}:${f.id}`}><button type="button" className={`wb-choice slim${i === at ? ' on' : ''}`} aria-current={i === at || undefined} onClick={() => go(i)}><span><b>{f.shape.text.slice(0, 90) || f.shape.link || KIND_LABEL[f.shape.kind]}</b><small>{KIND_LABEL[f.shape.kind]}{doc.pages.length > 1 ? ` · ${f.pageName}` : ''}</small></span></button></li>
          ))}
        </ul>
      )}
    </section>
  );
}

// The right-click menu: at the pointer, kept inside the board.
export function BoardContext({ at, onClose, children }: { at: { x: number; y: number }; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useLayoutEffect(() => {
    const el = ref.current;
    const stage = el?.offsetParent?.getBoundingClientRect();
    if (!el || !stage) return;
    setPlace({ left: Math.max(8, Math.min(at.x - stage.left, stage.width - el.offsetWidth - 8)), top: Math.max(8, Math.min(at.y - stage.top, stage.height - el.offsetHeight - 8)) });
  }, [at]);
  const ready = place !== null;
  useLayoutEffect(() => { if (ready) ref.current?.querySelector('button')?.focus({ preventScroll: true }); }, [ready]);
  useEffect(() => {
    const away = (e: Event) => { if (!ref.current?.contains(e.target as Node)) close.current(); };
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('wheel', away, true);
    return () => { window.removeEventListener('pointerdown', away, true); window.removeEventListener('wheel', away, true); };
  }, []);
  return (
    <div ref={ref} className="wb-menu wb-context" role="menu" aria-label="Board menu" style={place ?? { left: 0, top: 0, visibility: 'hidden' }}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); onClose(); }
        else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          const all = [...e.currentTarget.querySelectorAll('button')];
          all[(all.indexOf(document.activeElement as HTMLButtonElement) + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus();
        }
      }}>
      {children}
    </div>
  );
}

const ALT = MOD === '⌘' ? '⌥' : 'Alt ';
const KEYS: [string, [string, string][]][] = [
  ['Tools', [['Select', 'V'], ['Hand', 'H, or hold Space'], ['Sticky note', 'N'], ['Text', 'T'], ['Rectangle', 'R'], ['Ellipse', 'O'], ['Connector', 'A'], ['Pen', 'P'], ['Highlighter', 'M'], ['Eraser', 'E'], ['Frame', 'F'], ['Section', 'S'], ['Mind map', 'B'], ['Comment', 'C']]],
  ['Move and size', [['Move around the board', 'Drag an empty spot, or scroll'], ['Move around over things', 'Right or middle drag'], ['Write anywhere', 'Double-click'], ['Select an area', 'Shift drag'], ['Copy while dragging', `${ALT}drag`], ['Move in a straight line', 'Shift drag'], ['Move without lining up', `${MOD}drag`], ['Nudge', 'Arrow keys'], ['Nudge further', 'Shift arrow keys'], ['Keep proportions', 'Shift drag a corner']]],
  ['Edit', [['Undo', `${MOD}Z`], ['Redo', `${MOD}Shift Z`], ['Duplicate', `${MOD}D`], ['Select all', `${MOD}A`], ['Group', `${MOD}G`], ['Ungroup', `${MOD}Shift G`], ['Copy style', `${MOD}${ALT}C`], ['Paste style', `${MOD}${ALT}V`], ['Bring to front', ']'], ['Send to back', '['], ['Edit the words', 'Enter'], ['Delete', 'Del']]],
  ['View', [['Find on this board', `${MOD}F`], ['Zoom to fit', 'Shift 1'], ['Zoom to selection', 'Shift 2'], ['Zoom in or out', `${MOD}+ or ${MOD}−`], ['Actual size', `${MOD}0`], ['This list', '?']]],
];
export function BoardKeys({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="Whiteboard shortcuts" onClose={onClose}>
      <div className="db-modal-body wb-keys">
        {KEYS.map(([name, rows]) => <section key={name}><h4>{name}</h4><dl>{rows.map(([what, key]) => <div key={what}><dt>{what}</dt><dd><kbd>{key}</kbd></dd></div>)}</dl></section>)}
      </div>
    </Modal>
  );
}
