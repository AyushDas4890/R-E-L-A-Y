import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { LogoMark } from './LogoIntro.tsx';
import '../boot.css';

// The loading screen shown while the app boots, connects to the server and loads a workspace. It is the
// notebook opening of the public site: the logo on a yellow note, four notes around it, torn strips of grid
// paper. Scrolling pulls the notes apart, and they come back. Once Relay has loaded, the notes slide off and
// the logo note lifts away, uncovering what is underneath. One number, --p (0 closed, 1 open), drives it all.

interface Props {
  // What is happening right now, in words ("Connecting to Relay server…").
  status: string;
  // Extra line shown after a while (for example, that the server may be waking up).
  hint?: string;
  // Rough progress, 0..1. Left out for an indeterminate line.
  progress?: number;
}

const NOTES = [
  { tint: 'pink', kicker: '9:02 AM', text: 'Standup runs itself in a thread' },
  { tint: 'green', kicker: '9:30 AM', text: 'Every task has an owner' },
  { tint: 'blue', kicker: '11:00 AM', text: '/remind keeps the follow-up' },
  { tint: 'purple', kicker: '2:00 PM', text: 'Decisions stay on the page' },
];
const WORDS = ['channels', 'pages', 'huddles', 'databases', 'canvases', 'threads'];
// Wheel distance (px) for the whole opening. While loading, scrolling gets only part of the way.
const TRAVEL = 900;
const PEEK = 0.5;
const OPEN_MS = 900;

const still = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// React has let go of the screen. Put it back on top for a moment and play the opening.
function playOpening(el: HTMLElement, from: number): void {
  el.classList.add('is-leaving');
  el.setAttribute('aria-hidden', 'true');
  el.removeAttribute('role');
  document.body.append(el);
  const start = performance.now();
  const frame = (now: number) => {
    const t = Math.min(1, Math.max(0, (now - start) / OPEN_MS));
    const eased = t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2;
    el.style.setProperty('--p', (from + (1 - from) * eased).toFixed(4));
    if (t < 1) requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  // A timer, because a tab in the background gets no frames.
  setTimeout(() => el.remove(), OPEN_MS + 100);
}

export function Boot({ status, hint, progress }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const [word, setWord] = useState(0);
  const [seconds, setSeconds] = useState(0);

  useLayoutEffect(() => {
    const el = root.current;
    if (!el || still()) return;
    let goal = 0, at = 0, raf = 0, rest = 0, lastY: number | null = null;
    const tick = () => {
      at += (goal - at) * 0.12;
      if (Math.abs(goal - at) < 0.0005) at = goal;
      el.style.setProperty('--p', at.toFixed(4));
      raf = at === goal ? 0 : requestAnimationFrame(tick);
    };
    const go = (to: number) => { goal = to; raf ||= requestAnimationFrame(tick); };
    const nudge = (delta: number) => {
      clearTimeout(rest);
      go(Math.min(PEEK, Math.max(0, goal + delta / TRAVEL)));
      rest = window.setTimeout(() => go(0), 1200);
    };
    const onWheel = (e: WheelEvent) => nudge(e.deltaMode === 1 ? e.deltaY * 32 : e.deltaY);
    const onTouchStart = (e: TouchEvent) => { lastY = e.touches[0].clientY; };
    const onTouchMove = (e: TouchEvent) => {
      const y = e.touches[0].clientY;
      if (lastY !== null) nudge((lastY - y) * 2.2);
      lastY = y;
    };
    el.addEventListener('wheel', onWheel, { passive: true });
    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(rest);
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      // Strict mode runs this without taking the screen away. Another loading screen may also have taken over.
      queueMicrotask(() => { if (!el.isConnected && !document.querySelector('.bt:not(.is-leaving)')) playOpening(el, at); });
    };
  }, []);

  // Rotate the "warming up …" word and count the seconds waited.
  useEffect(() => {
    const w = setInterval(() => setWord((i) => (i + 1) % WORDS.length), 1400);
    const s = setInterval(() => setSeconds((n) => n + 1), 1000);
    return () => { clearInterval(w); clearInterval(s); };
  }, []);

  return (
    <div className="bt" ref={root} role="status" aria-live="polite">
      <i className="bt-strip bt-strip-l" aria-hidden />
      <i className="bt-strip bt-strip-r" aria-hidden />
      {NOTES.map((n, i) => (
        <div key={n.tint} className={`bt-orbit bt-${n.tint}`} aria-hidden>
          <div className="bt-note" style={{ animationDelay: `${0.35 + i * 0.12}s` }}>
            <span className="bt-kicker">{n.kicker}</span>
            <span className="bt-text">{n.text}</span>
          </div>
        </div>
      ))}

      <div className="bt-logo">
        <div className="bt-logo-note">
          <svg className="bt-pin" width="28" height="30" viewBox="0 0 28 30" aria-hidden>
            <ellipse cx="16" cy="25" rx="7" ry="2.6" fill="rgba(27,27,27,.18)" />
            <path d="M14 15 L14 25" stroke="#1b1b1b" strokeWidth="2" strokeLinecap="round" />
            <circle cx="14" cy="11" r="9" fill="#e8578c" stroke="#1b1b1b" strokeWidth="2" />
            <circle cx="11" cy="8" r="2.6" fill="rgba(255,255,255,.7)" />
          </svg>
          <LogoMark size={84} />
          <span className="bt-word" aria-hidden>Relay</span>
          <span className="bt-status">{status}</span>
        </div>
      </div>

      <div className="bt-foot">
        {hint && seconds > 2 && <p className="bt-hint">{hint}</p>}
        <p className="bt-warm" aria-hidden>Warming up <b key={word}>{WORDS[word]}</b></p>
        {/* The pen line that fills as the opening plays on the public site. */}
        <svg className={`bt-line${progress == null ? ' is-busy' : ''}`} viewBox="0 0 200 8" aria-hidden>
          <path className="bt-line-track" d="M2 5 C 50 2, 120 7, 198 4" />
          <path className="bt-line-ink" d="M2 5 C 50 2, 120 7, 198 4" pathLength={100} style={progress == null ? undefined : { strokeDashoffset: 100 - progress * 100 }} />
        </svg>
        <p className="bt-by" aria-hidden>{seconds > 0 ? `${seconds}s · ` : ''}Powered by Flo Studios</p>
      </div>
    </div>
  );
}
