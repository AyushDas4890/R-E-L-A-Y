import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { LogoMark } from './LogoIntro.tsx';
import { Robot } from './Robot.tsx';
import '../boot.css';

// The loading screen shown while the app boots, connects to the server and loads a workspace: Relay Bot walks the
// day's line across a ruled page while the work goes on. It watches the pointer, and hops when poked. Once Relay has
// loaded, the page parts along that line and uncovers what is underneath.

interface Props {
  // What is happening right now, in words ("Connecting to Relay server…").
  status: string;
  // Extra line shown after a while (for example, that the server may be waking up).
  hint?: string;
  // Rough progress, 0..1. Left out, the bot paces up and down the line instead.
  progress?: number;
}

const OPEN_MS = 850;
const still = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// React has let go of the screen. Put it back on top for a moment and play the opening (boot.css, .is-leaving).
function playOpening(el: HTMLElement): void {
  el.classList.add('is-leaving');
  el.setAttribute('aria-hidden', 'true');
  el.removeAttribute('role');
  el.inert = true;
  document.body.append(el);
  // A timer, because a tab in the background gets no frames.
  setTimeout(() => el.remove(), OPEN_MS + 60);
}

export function Boot({ status, hint, progress }: Props) {
  const root = useRef<HTMLDivElement>(null), bot = useRef<HTMLButtonElement>(null);
  const [seconds, setSeconds] = useState(0);

  useLayoutEffect(() => {
    const el = root.current;
    if (!el || still()) return;
    const look = (e: PointerEvent) => {
      const r = bot.current?.getBoundingClientRect();
      if (!r) return;
      const to = (d: number, reach: number) => Math.max(-1, Math.min(1, d / reach)).toFixed(3);
      el.style.setProperty('--lx', to(e.clientX - r.left - r.width / 2, 340));
      el.style.setProperty('--ly', to(e.clientY - r.top - r.height / 3, 280));
    };
    window.addEventListener('pointermove', look, { passive: true });
    return () => {
      window.removeEventListener('pointermove', look);
      // Strict mode runs this without taking the screen away. Another loading screen may also have taken over.
      queueMicrotask(() => { if (!el.isConnected && !document.querySelector('.bt:not(.is-leaving)')) playOpening(el); });
    };
  }, []);

  useEffect(() => {
    const s = setInterval(() => setSeconds((n) => n + 1), 1000);
    return () => clearInterval(s);
  }, []);

  const hop = () => {
    if (!still()) bot.current?.animate([{ transform: 'none' }, { transform: 'translateY(6px) scale(1.06, .9)', offset: 0.18 }, { transform: 'translateY(-46px) rotate(8deg)', offset: 0.5 }, { transform: 'translateY(4px) scale(1.05, .93)', offset: 0.82 }, { transform: 'none' }], { duration: 620, easing: 'ease-in-out' });
  };
  const known = progress !== undefined;
  return (
    <div className="bt" ref={root} role="status" aria-live="polite">
      <i className="bt-half is-top" aria-hidden /><i className="bt-half is-bottom" aria-hidden />
      <div className="bt-brand" aria-hidden><LogoMark size={92} /><span className="bt-word"><span>Relay</span></span></div>
      <div className={`bt-line${known ? '' : ' is-busy'}`} style={known ? { '--at': progress } as CSSProperties : undefined}>
        <i aria-hidden />
        <div className="bt-walker"><button type="button" ref={bot} tabIndex={-1} aria-hidden onClick={hop}><Robot /></button></div>
      </div>
      <div className="bt-foot">
        <p className="bt-status">{status}</p>
        {hint && seconds > 2 && <p className="bt-hint">{hint}</p>}
        <p className="bt-by" aria-hidden>{seconds > 0 ? `${seconds}s · ` : ''}Powered by Flo Studios</p>
      </div>
    </div>
  );
}
