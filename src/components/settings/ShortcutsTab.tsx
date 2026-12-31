// The keys, drawn as keys. Press some and the shortcut they belong to lights up, so they can be tried here safely.
import { useEffect, useState } from 'react';
import { isPressed, keyLabel, keyOf, SHORTCUTS } from '../../shortcutKeys.ts';
import { Icon } from '../Icon.tsx';

const LEFT = new Set(['Get around', 'Write']);
const mac = /mac|iphone|ipad/i.test(navigator.platform);

export function ShortcutsTab() {
  const [query, setQuery] = useState('');
  const [down, setDown] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    const typing = (e: KeyboardEvent) => !!(e.target as Element | null)?.closest?.('input, textarea');
    const press = (e: KeyboardEvent) => {
      if (typing(e) || e.key === 'Tab' || e.repeat) return;
      const key = keyOf(e, mac);
      setDown((d) => {
        const next = new Set(d);
        next.add(key);
        return next;
      });
      // Trying Ctrl+F or Ctrl+D here must not open the browser's own.
      if ((e.ctrlKey || e.metaKey) && SHORTCUTS.some((g) => g.list.some((s) => s.keys.some((k) => k[0] === 'mod') && s.keys.some((k) => k.includes(key) && key !== 'mod')))) e.preventDefault();
    };
    // A Mac doesn't tell when a letter is let go while ⌘ is down, so letting go of anything clears them all.
    const clear = () => setDown((d) => (d.size ? new Set() : d));
    // In the capture phase, since settings keep some of these keys from going any further.
    window.addEventListener('keydown', press, true);
    window.addEventListener('keyup', clear);
    window.addEventListener('blur', clear);
    return () => { window.removeEventListener('keydown', press, true); window.removeEventListener('keyup', clear); window.removeEventListener('blur', clear); };
  }, []);
  const q = query.trim().toLowerCase();
  const groups = SHORTCUTS.map((g) => ({ ...g, list: g.list.filter((s) => !q || `${g.group} ${s.what} ${s.keys.flat().map((k) => keyLabel(k, mac)).join(' ')}`.toLowerCase().includes(q)) })).filter((g) => g.list.length);
  return (
    <section className="st-page">
      <h2 className="st-title">Shortcuts</h2>
      <p className="st-lead">Press some keys to see what they do. Trying them here changes nothing. Only Esc works: it closes settings.</p>
      <div className="st-search"><Icon n="search" size={16} /><input type="text" aria-label="Search shortcuts" placeholder="Search shortcuts" value={query} onChange={(e) => setQuery(e.target.value)} /></div>
      <div className="st-keys">
        {/* Two columns, so that each starts at the top whatever is found. */}
        {[groups.filter((g) => LEFT.has(g.group)), groups.filter((g) => !LEFT.has(g.group))].filter((c) => c.length).map((column) => <div key={column[0].group}>{column.map((g) => (
          <div key={g.group}>
            <h3 className="st-h">{g.group}</h3>
            <ul>
              {g.list.map((s) => (
                <li key={s.what} className={isPressed(s, down) ? 'hit' : ''}>
                  <span>{s.what}</span>
                  <span className="st-combo">{s.keys.map((slot, i) => <span key={i}>{slot.map((k) => <kbd key={k} className={down.has(k) ? 'down' : ''}>{keyLabel(k, mac)}</kbd>)}</span>)}</span>
                </li>
              ))}
            </ul>
          </div>
        ))}</div>)}
      </div>
      {!groups.length && <p className="st-none">No shortcut matches “{query}”.</p>}
    </section>
  );
}
