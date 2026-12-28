import '../robot.css';
// Relay Bot, flat: a small round robot with a screen for a face, the logo's loose pixel for an antenna. Sized by --u on
// any ancestor (80 by 98 units). The same character
// as on the public site. The look (.nx-bot-head) and the glance (.nx-face) are layers of their own, so they never fight
// over one transform.
import { useId, type CSSProperties } from 'react';
import { DayPaint as Paint } from './LogoIntro.tsx';

function Head({ id }: { id: string }) {
  const paint = `url(#${id})`;
  return (
    <>
      <rect x="38.4" y="10" width="3.2" height="8" rx="1.6" fill="#4a2a2a" />
      <rect className="nx-pixel" x="34" y="0" width="12" height="12" rx="3.7" fill={paint} />
      <rect x="3" y="28" width="10" height="24" rx="5" fill={paint} /><rect x="67" y="28" width="10" height="24" rx="5" fill={paint} />
      <rect x="7" y="16" width="66" height="50" rx="21" fill="#fff3e7" stroke="#e8c9b2" strokeWidth="1" />
      <rect x="13.5" y="23.5" width="53" height="35" rx="13.5" fill="#241318" />
      <g className="nx-face">
        <g className="nx-eyes" fill="#ffe3c2"><rect x="25.5" y="32" width="7.6" height="11.5" rx="3.8" /><rect x="46.9" y="32" width="7.6" height="11.5" rx="3.8" /></g>
        <path d="M36.6 46.5Q40 50 43.4 46.5" fill="none" stroke="#ffe3c2" strokeWidth="1.9" strokeLinecap="round" />
        <rect x="18.6" y="44.5" width="5" height="3.4" rx="1.3" fill="#ff7068" /><rect x="56.4" y="44.5" width="5" height="3.4" rx="1.3" fill="#ff7068" />
      </g>
    </>
  );
}

export function Robot({ mood = 'happy' }: { mood?: 'happy' | 'focus' }) {
  const id = useId(), paint = `url(#${id})`;
  return (
    <div className={`nx-bot mood-${mood}`} aria-hidden>
      <div className="nx-bot-inner">
        <svg viewBox="0 0 80 98">
          <defs><Paint id={id} /></defs>
          <g className="nx-leg l"><rect x="26" y="82" width="7" height="10" fill="#4a2a2a" /><rect x="22" y="88" width="15" height="10" rx="4.6" fill={paint} /></g>
          <g className="nx-leg r"><rect x="47" y="82" width="7" height="10" fill="#4a2a2a" /><rect x="43" y="88" width="15" height="10" rx="4.6" fill={paint} /></g>
          <g className="nx-arm l"><rect x="13.5" y="66" width="9" height="17" rx="4.5" fill="#fff3e7" stroke="#e8c9b2" /><rect x="12.5" y="77" width="11" height="10" rx="4.6" fill={paint} /></g>
          <g className="nx-arm r"><rect x="57.5" y="66" width="9" height="17" rx="4.5" fill="#fff3e7" stroke="#e8c9b2" /><rect x="56.5" y="77" width="11" height="10" rx="4.6" fill={paint} /></g>
          <rect x="21" y="60" width="38" height="29" rx="12.5" fill="#fff3e7" stroke="#e8c9b2" />
          <rect x="35" y="70" width="10" height="10" rx="3.1" fill={paint} />
        </svg>
        <div className="nx-bot-head"><svg viewBox="0 0 80 98"><Head id={id} /></svg></div>
      </div>
    </div>
  );
}

/** Its head alone, still, at avatar size. */
export function BotFace({ size }: { size: number }) {
  const id = useId();
  return <svg className="nx-avatar" width={size} height={size} viewBox="1 -5 78 78" style={{ flex: 'none' } as CSSProperties} aria-hidden><defs><Paint id={id} /></defs><Head id={id} /></svg>;
}
