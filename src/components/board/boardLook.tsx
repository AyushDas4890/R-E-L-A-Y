// What the parts of a whiteboard share: colours, type, icons and the small button of its bars.
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { Color, Font, Shape, ShapeKind, Size } from '../../whiteboard.ts';

export const FILL: Record<Color, string> = {
  gray: '#d9d9d9', white: '#ffffff', black: '#2b2b2b', red: '#ffb8b8', orange: '#ffd3ab', yellow: '#fff0a1', green: '#c6ecc3',
  teal: '#b4e9e1', blue: '#bfd8ff', violet: '#dccbff', pink: '#ffc8e3', none: 'transparent',
};
export const LINE: Record<Color, string> = {
  gray: '#9b9b9b', white: '#ffffff', black: 'var(--wb-ink)', red: '#e5484d', orange: '#f76b15', yellow: '#d99e00', green: '#30a46c',
  teal: '#12a594', blue: '#3e7bfa', violet: '#8e4ec6', pink: '#d6409f', none: 'transparent',
};
// The highlighter: bright, and laid over what is under it.
export const MARK: Record<Color, string> = {
  gray: '#b8b8b8', white: '#ffffff', black: '#6b6b6b', red: '#ff7a7a', orange: '#ffab5e', yellow: '#ffe14d', green: '#7fe08a',
  teal: '#5fdccb', blue: '#7db2ff', violet: '#b893ff', pink: '#ff8cc6', none: '#ffe14d',
};
export const PALETTE: Color[] = ['gray', 'white', 'black', 'red', 'orange', 'yellow', 'green', 'teal', 'blue', 'violet', 'pink', 'none'];
export const FONT_SIZE: Record<Size, number> = { s: 14, m: 18, l: 26, xl: 38 };
export const FONT_FAMILY: Record<Font, string> = {
  body: 'var(--wb-font, Inter, system-ui, sans-serif)', heading: 'var(--wb-font, Inter, system-ui, sans-serif)',
  mono: 'ui-monospace, SFMono-Regular, Menlo, monospace', hand: '"Segoe Print", "Bradley Hand", "Comic Sans MS", cursive',
};
export const FONT_LABEL: Record<Font, string> = { body: 'Body', heading: 'Heading', mono: 'Mono', hand: 'Hand' };
export const KIND_LABEL: Record<ShapeKind, string> = {
  rect: 'Rectangle', ellipse: 'Ellipse', diamond: 'Diamond', triangle: 'Triangle', sticky: 'Sticky note', text: 'Text', frame: 'Frame', section: 'Section', draw: 'Drawing', arrow: 'Arrow',
  stamp: 'Stamp', image: 'Picture', file: 'File', embed: 'Link', data: 'Database', mind: 'Idea',
};
export const textColor = (s: Shape) => (s.kind === 'text' || s.kind === 'frame' || s.kind === 'section' || s.kind === 'arrow' || s.fill === 'none' ? LINE[s.stroke === 'none' ? 'black' : s.stroke] : s.fill === 'black' ? '#ffffff' : '#1c1c1c');
export const MOD = typeof navigator !== 'undefined' && /mac|iphone|ipad/i.test(navigator.platform) ? '⌘' : 'Ctrl ';
export const nid = () => globalThis.crypto.randomUUID();

// The corner points of a triangle or a diamond.
export const corners = (s: Shape): string => (s.kind === 'triangle'
  ? `${s.x + s.w / 2},${s.y} ${s.x + s.w},${s.y + s.h} ${s.x},${s.y + s.h}`
  : `${s.x + s.w / 2},${s.y} ${s.x + s.w},${s.y + s.h / 2} ${s.x + s.w / 2},${s.y + s.h} ${s.x},${s.y + s.h / 2}`);

// A freehand stroke through its points, without the kinks.
export const smooth = (pts: [number, number][]): string => {
  if (!pts.length) return '';
  if (pts.length < 3) return `M${pts[0][0]} ${pts[0][1]}${pts.slice(1).map((p) => ` L${p[0]} ${p[1]}`).join('')}`;
  let d = `M${pts[0][0]} ${pts[0][1]}`;
  for (let i = 1; i < pts.length - 1; i += 1) {
    const mx = (pts[i][0] + pts[i + 1][0]) / 2;
    const my = (pts[i][1] + pts[i + 1][1]) / 2;
    d += ` Q${pts[i][0]} ${pts[i][1]} ${mx} ${my}`;
  }
  const last = pts[pts.length - 1];
  return `${d} L${last[0]} ${last[1]}`;
};

// Small line icons for the bars, drawn here so the board needs nothing else.
const ICON: Record<string, ReactNode> = {
  select: <path d="M5 3l14 7-6 2-2 6z" />,
  hand: <path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V12M11 11V4.5a1.5 1.5 0 0 1 3 0V12M14 11.5V6a1.5 1.5 0 0 1 3 0v8a6 6 0 0 1-6 6h-1a6 6 0 0 1-5-2.7l-2.6-4a1.5 1.5 0 0 1 2.5-1.6L8 14" />,
  text: <path d="M5 5h14M12 5v14M9 19h6" />,
  frame: <path d="M8 3v18M16 3v18M3 8h18M3 16h18" />,
  section: <><rect x="3" y="5" width="18" height="15" rx="2" /><path d="M3 10h18M7 7.5h4" /></>,
  sticky: <path d="M4 4h16v10l-6 6H4zM14 20v-6h6" />,
  draw: <path d="M4 20l4-1 11-11a2 2 0 0 0-3-3L5 16zM14 6l3 3" />,
  marker: <path d="M9 15l-3-3 9-9 6 6-9 9H8zM6 12l-3 6 3 1 2-1M3 22h18" />,
  eraser: <path d="M8 20l-5-5a1.5 1.5 0 0 1 0-2L13 3a1.5 1.5 0 0 1 2 0l6 6a1.5 1.5 0 0 1 0 2l-9 9zM8 8l8 8M8 20h13" />,
  arrow: <path d="M5 19L19 5M10 5h9v9" />,
  elbow: <path d="M4 19h8V6h8M16 2l4 4-4 4" />,
  rect: <rect x="4" y="5" width="16" height="14" rx="2" />,
  ellipse: <ellipse cx="12" cy="12" rx="9" ry="7" />,
  diamond: <path d="M12 3l9 9-9 9-9-9z" />,
  triangle: <path d="M12 4l9 16H3z" />,
  stamp: <><circle cx="12" cy="12" r="9" /><path d="M8.5 14.5a4.5 4.5 0 0 0 7 0M9 9.5h.01M15 9.5h.01" /></>,
  image: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 17l5-5 4 4 3-3 6 5M15.5 9h.01" /></>,
  file: <path d="M6 3h8l5 5v13H6zM14 3v5h5" />,
  globe: <><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18" /></>,
  data: <path d="M3 5h18v14H3zM3 10h18M9 10v9M15 10v9" />,
  kanban: <path d="M4 4h4v14H4zM10 4h4v9h-4zM16 4h4v16h-4z" />,
  timeline: <path d="M3 6h9M8 12h9M12 18h9" strokeWidth={3} />,
  mind: <><circle cx="5" cy="12" r="2.5" /><circle cx="19" cy="5" r="2.5" /><circle cx="19" cy="19" r="2.5" /><path d="M7.5 12c5 0 4-7 9-7M7.5 12c5 0 4 7 9 7" /></>,
  comment: <path d="M4 5h16v11H11l-5 4v-4H4z" />,
  template: <path d="M3 4h18v5H3zM3 13h8v7H3zM15 13h6v7h-6z" />,
  spark: <path d="M11 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2zM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" />,
  timer: <><circle cx="12" cy="13" r="8" /><path d="M12 9v4l3 2M9 2h6" /></>,
  vote: <path d="M7 11l4-8a2 2 0 0 1 3 2l-1 4h6a2 2 0 0 1 2 2l-1.5 7a2 2 0 0 1-2 1.500H7zM3 11h4v9H3z" />,
  present: <path d="M3 4h18v12H3zM8 21l4-5 4 5M10 7.500l4 2.500-4 2.500z" />,
  history: <path d="M4 5v5h5M4.500 10a8 8 0 1 1-.5 4M12 8v4l3 2" />,
  summon: <path d="M12 3v7M8 7l4 4 4-4M5 14a7 4 0 0 0 14 0M3 13a9 6 0 0 0 18 0" />,
  task: <path d="M4 4h16v16H4zM8 12l3 3 5-6" />,
  undo: <path d="M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3" />,
  redo: <path d="M15 14l5-5-5-5M20 9H10a6 6 0 0 0 0 12h3" />,
  bold: <path d="M7 4h6a4 4 0 0 1 0 8H7zM7 12h7a4 4 0 0 1 0 8H7z" />,
  italic: <path d="M10 4h8M6 20h8M14 4l-4 16" />,
  link: <path d="M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1" />,
  alignLeft: <path d="M4 6h16M4 12h10M4 18h14" />,
  alignCenter: <path d="M4 6h16M7 12h10M5 18h14" />,
  alignRight: <path d="M4 6h16M10 12h10M6 18h14" />,
  objLeft: <path d="M4 3v18M8 7h12v3H8zM8 14h7v3H8z" />,
  objCenter: <path d="M12 3v4M12 10v4M12 17v4M5 7h14v3H5zM8 14h8v3H8z" />,
  objRight: <path d="M20 3v18M4 7h12v3H4zM9 14h7v3H9z" />,
  objTop: <path d="M3 4h18M7 8h3v12H7zM14 8h3v7h-3z" />,
  objMiddle: <path d="M3 12h4M10 12h4M17 12h4M7 5h3v14H7zM14 8h3v8h-3z" />,
  objBottom: <path d="M3 20h18M7 4h3v12H7zM14 9h3v7h-3z" />,
  spreadH: <path d="M4 4v16M20 4v16M10 8h4v8h-4z" />,
  spreadV: <path d="M4 4h16M4 20h16M8 10h8v4H8z" />,
  tidy: <path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z" />,
  search: <><circle cx="11" cy="11" r="7" /><path d="M16 16l5 5" /></>,
  download: <path d="M12 4v11M7 11l5 5 5-5M5 20h14" />,
  keys: <><rect x="2" y="6" width="20" height="12" rx="2" /><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M8 14h8" /></>,
  lock: <path d="M6 11h12v9H6zM8 11V8a4 4 0 0 1 8 0v3" />,
  unlock: <path d="M6 11h12v9H6zM8 11V8a4 4 0 0 1 7.5-2" />,
  dashed: <path d="M3 12h3M9 12h3M15 12h3M21 12h0" />,
  more: <path d="M5 12h.01M12 12h.01M19 12h.01" strokeWidth={3} />,
  plus: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M5 12h14" />,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  play: <path d="M7 4l13 8-13 8z" />,
  open: <path d="M14 4h6v6M20 4l-9 9M18 14v6H4V6h6" />,
  fit: <path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" />,
  chevron: <path d="M6 9l6 6 6-6" />,
  prev: <path d="M15 5l-7 7 7 7" />,
  next: <path d="M9 5l7 7-7 7" />,
  share: <path d="M12 3v12M7 8l5-5 5 5M5 14v6h14v-6" />,
};
export const Svg = ({ n, size = 18 }: { n: string; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>{ICON[n]}</svg>
);

export interface BtnProps { label: string; icon?: string; on?: boolean; onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void; disabled?: boolean; children?: ReactNode; className?: string; menu?: boolean }
export function Btn({ label, icon, on, onClick, disabled, children, className, menu }: BtnProps) {
  return (
    <button type="button" className={`wb-btn${on ? ' on' : ''}${className ? ` ${className}` : ''}`} aria-label={label} title={label} aria-pressed={on === undefined || menu ? undefined : on}
      aria-haspopup={menu ? 'dialog' : undefined} aria-expanded={menu ? on : undefined} disabled={disabled} onClick={onClick}>
      {icon && <Svg n={icon} />}{children}
    </button>
  );
}

// A panel that opens from a button in a bar: to the right of the left bar, above the bottom one. It lives beside the
// bars, not in them, so that a bar that scrolls doesn't cut it off. (On a phone the stylesheet docks it instead.)
export function Fly({ from, side, label, onClose, children, wide }: { from: HTMLElement; side: 'right' | 'up'; label: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [at, setAt] = useState<{ left: number; top?: number; bottom?: number; maxHeight: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    const stage = el?.offsetParent;
    if (!el || !stage) return;
    const s = stage.getBoundingClientRect();
    const b = from.getBoundingClientRect();
    const bar = from.closest('nav')?.getBoundingClientRect() ?? b;
    if (side === 'right') {
      const h = Math.min(el.scrollHeight + 2, s.height - 16);
      setAt({ left: bar.right - s.left + 8, top: Math.max(8, Math.min(b.top - s.top, s.height - h - 8)), maxHeight: s.height - 16 });
    } else {
      const w = el.offsetWidth;
      setAt({ left: Math.max(8, Math.min(b.left - s.left + b.width / 2 - w / 2, s.width - w - 8)), bottom: s.bottom - bar.top + 8, maxHeight: bar.top - s.top - 16 });
    }
  }, [from, side]);
  // Focus goes in once it shows, and back to the button when it closes with the focus still inside.
  const ready = at !== null;
  useLayoutEffect(() => {
    if (!ready) return;
    const el = ref.current;
    el?.querySelector<HTMLElement>('input:not([type=file]), textarea, button')?.focus({ preventScroll: true });
    return () => { if (el?.contains(document.activeElement)) from.focus({ preventScroll: true }); };
  }, [from, ready]);
  return (
    <div ref={ref} className={`wb-fly${wide ? ' wide' : ''}`} role="dialog" aria-label={label} style={at ?? { left: 0, top: 0, visibility: 'hidden' }}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
      {children}
    </div>
  );
}

export function Swatches({ label, colors, current, fill, onPick, inline }: { label: string; colors: Color[]; current: Color; fill?: boolean; onPick: (c: Color) => void; inline?: boolean }) {
  return (
    <div className={`${inline ? 'wb-colors' : 'wb-menu'} swatches`} role="menu" aria-label={label}>
      {colors.map((c) => (
        <button key={c} type="button" role="menuitemradio" aria-checked={current === c} aria-label={c === 'none' ? 'None' : c} title={c === 'none' ? 'None' : c} className={current === c ? 'on' : ''} onClick={() => onPick(c)}>
          <span className={`wb-swatch${fill ? '' : ' ring'}${c === 'none' ? ' none' : ''}`} style={fill ? { background: FILL[c] } : { borderColor: LINE[c] }} />
        </button>
      ))}
    </div>
  );
}
