import { useRef, useState, type ReactNode } from 'react';
import { Icon } from './Icon.tsx';
import { ACCENTS, BACKGROUNDS, THEMES, type Appearance, type Background, type Frame } from '../appearance.ts';

// The workspace background: an uploaded image, or nothing, under a theme-coloured veil.
export function Backdrop({ bg, dim }: { bg: Background; dim: number }) {
  return <div className={`main-bg ${bg.kind === 'custom' ? 'on' : ''}`} aria-hidden style={{ ['--bg-dim' as string]: `${dim}%`, backgroundImage: bg.kind === 'custom' ? `url("${bg.src}")` : 'none' }} />;
}

// Each theme in miniature, in its own colours whatever theme is on. "System" is both halves.
const MINI: Record<string, { side: string; paper: string; ink: string; soft: string; accent: string }> = {
  notebook: { side: '#f9f1e8', paper: '#fffbf6', ink: '#1d1210', soft: '#e3d3c3', accent: '#fa5f31' },
  apple: { side: '#ececf1', paper: '#ffffff', ink: '#1d1d1f', soft: '#d9d9e0', accent: '#007aff' },
  'apple-dark': { side: '#2a2a2d', paper: '#1c1c1e', ink: '#f5f5f7', soft: '#4a4a4e', accent: '#0a84ff' },
};
function ThemeArt({ id }: { id: string }) {
  const part = (key: string) => {
    const c = MINI[key];
    return (
      <>
        <rect width="160" height="100" fill={c.paper} />
        <rect width="46" height="100" fill={c.side} />
        <rect x="8" y="10" width="10" height="10" rx="3" fill={c.accent} />
        <rect x="8" y="30" width="30" height="8" rx="4" fill={c.accent} opacity=".28" />
        {[44, 56, 68].map((y) => <rect key={y} x="8" y={y} width={y === 56 ? 22 : 27} height="4" rx="2" fill={c.soft} />)}
        <rect x="58" y="12" width="44" height="7" rx="3.5" fill={c.ink} />
        {[32, 54].map((y) => <g key={y}><rect x="58" y={y} width="12" height="12" rx="4" fill={y === 32 ? c.accent : c.soft} /><rect x="76" y={y} width="30" height="4" rx="2" fill={c.ink} opacity=".8" /><rect x="76" y={y + 8} width={y === 32 ? 66 : 50} height="4" rx="2" fill={c.soft} /></g>)}
        <rect x="58" y="78" width="92" height="13" rx="5" fill="none" stroke={c.soft} strokeWidth="1.5" />
      </>
    );
  };
  if (id !== 'system') return <svg viewBox="0 0 160 100" aria-hidden>{part(id)}</svg>;
  return <svg viewBox="0 0 160 100" aria-hidden>{part('apple')}<svg x="80" width="80" height="100" viewBox="80 0 80 100">{part('apple-dark')}</svg></svg>;
}
const DensityArt = ({ tight }: { tight: boolean }) => (
  <svg viewBox="0 0 120 64" aria-hidden>{(tight ? [6, 19, 32, 45] : [8, 28, 48]).map((y) => <g key={y}><rect x="12" y={y} width={tight ? 8 : 11} height={tight ? 8 : 11} rx="3" className="art-accent" /><rect x="28" y={y + 1} width="32" height="3.5" rx="1.7" className="art-ink" /><rect x="28" y={y + (tight ? 6 : 8)} width={y % 3 ? 74 : 60} height="3" rx="1.5" className="art-soft" /></g>)}</svg>
);
const FrameArt = ({ frame }: { frame: Frame }) => {
  const g = frame === 'framed' ? 7 : 0;
  return (
    <svg viewBox="0 0 120 64" aria-hidden>
      <rect width="120" height="64" className="art-soft" />
      <rect x={g} y={g} width={34 - g} height={64 - g * 2} rx={g / 2} className="art-side" />
      <rect x={34 + g} y={g} width={86 - g * 2} height={64 - g * 2} rx={g / 2} className="art-paper" />
      {frame === 'auto' && <text x="77" y="38" textAnchor="middle" className="art-word">Auto</text>}
    </svg>
  );
};

interface Choice<T extends string> { id: T; label: string; hint?: string; art: ReactNode }
function Tiles<T extends string>({ label, value, onPick, list, className = '' }: { label: string; value: T; onPick: (id: T) => void; list: Choice<T>[]; className?: string }) {
  return (
    <div className={`st-tiles ${className}`} role="radiogroup" aria-label={label}>
      {list.map((c) => (
        <button key={c.id} type="button" role="radio" aria-checked={value === c.id} className={`st-tile ${value === c.id ? 'on' : ''}`} onClick={() => onPick(c.id)}>
          <span className="st-tile-art">{c.art}</span>
          <span className="st-tile-label">{c.label}{value === c.id && <Icon n="check" size={13} />}</span>
          {c.hint && <small>{c.hint}</small>}
        </button>
      ))}
    </div>
  );
}

export function AppearanceSettings({ a }: { a: Appearance }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const image = a.background.kind === 'custom';
  return (
    <section className="st-page">
      <h2 className="st-title">Appearance</h2>
      <p className="st-lead">Changes show right away and stay in this browser. Other people keep their own look.</p>

      <h3 className="st-h">Theme</h3>
      <Tiles label="Theme" value={a.theme} onPick={a.setTheme} className="themes" list={THEMES.map((t) => ({ id: t.id, label: t.id === 'system' ? 'System' : t.label, hint: ({ notebook: 'Warm paper', system: 'Follows your device', apple: 'Light and plain', 'apple-dark': 'Easy at night' } as Record<string, string>)[t.id], art: <ThemeArt id={t.id} /> }))} />

      <h3 className="st-h">Accent colour</h3>
      <div className="st-accents" role="radiogroup" aria-label="Accent colour">
        {ACCENTS.map((c) => (
          <button key={c.id || 'theme'} type="button" role="radio" aria-checked={a.accent === c.id} className={a.accent === c.id ? 'on' : ''} onClick={() => a.setAccent(c.id)}>
            <i style={c.hex ? { background: c.hex } : { background: `linear-gradient(135deg, ${MINI[a.resolvedTheme === 'apple-notebook' ? 'notebook' : a.resolvedTheme]?.accent ?? '#fa5f31'} 50%, ${MINI[a.resolvedTheme === 'apple-notebook' ? 'notebook' : a.resolvedTheme]?.ink ?? '#1d1210'} 50%)` }} />{c.id ? c.label : 'Theme'}
          </button>
        ))}
      </div>

      <h3 className="st-h">Background</h3>
      <div className="st-tiles small" role="radiogroup" aria-label="Background">
        {BACKGROUNDS.map((b) => (
          <button key={b.id} type="button" role="radio" aria-checked={a.background.id === b.id} className={`st-tile ${a.background.id === b.id ? 'on' : ''}`} onClick={() => a.chooseBackground(b.id)}>
            <span className="st-tile-art plain">Aa</span>
            <span className="st-tile-label">{b.label}{a.background.id === b.id && <Icon n="check" size={13} />}</span>
          </button>
        ))}
        <button type="button" role="radio" aria-checked={image} className={`st-tile ${image ? 'on' : ''}`} onClick={() => (a.hasCustom && !image ? a.chooseBackground('custom') : fileRef.current?.click())}>
          <span className="st-tile-art plain" style={image ? { backgroundImage: `url("${a.background.src}")` } : undefined}>{!image && <Icon n="image" size={20} />}</span>
          <span className="st-tile-label">{a.hasCustom ? 'Your image' : 'Upload'}{image && <Icon n="check" size={13} />}</span>
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          hidden
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) setUploadError(await a.uploadBackground(f));
          }}
        />
      </div>
      {uploadError && <p className="field-error" role="alert">{uploadError}</p>}
      {/* Only an image has a strength to set. */}
      {image && (
        <div className="st-strength">
          <label className="st-zoom"><span>Strength</span><input type="range" min={5} max={95} value={100 - a.dim} onChange={(e) => a.setDim(100 - Number(e.target.value))} aria-label="Background strength" /></label>
          <button type="button" className="ghost-btn" onClick={() => fileRef.current?.click()}>Replace the image</button>
        </div>
      )}

      <div className="st-pair">
        <div>
          <h3 className="st-h">Density</h3>
          <Tiles label="Density" value={a.density} onPick={a.setDensity} className="small" list={[{ id: 'comfortable', label: 'Comfortable', art: <DensityArt tight={false} /> }, { id: 'compact', label: 'Compact', art: <DensityArt tight /> }]} />
        </div>
        <div>
          <h3 className="st-h">Window frame</h3>
          <Tiles label="Window frame" value={a.frame} onPick={a.setFrame} className="small" list={[{ id: 'auto', label: 'Automatic', art: <FrameArt frame="auto" /> }, { id: 'compact', label: 'Edge to edge', art: <FrameArt frame="compact" /> }, { id: 'framed', label: 'Framed', art: <FrameArt frame="framed" /> }]} />
          <p className="st-hint">Automatic goes edge to edge on windows 900 px tall or less.</p>
        </div>
      </div>
    </section>
  );
}
