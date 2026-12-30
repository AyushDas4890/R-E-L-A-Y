// The emoji picker: search, the ones used lately, every group, and the workspace's own (which people add here).
import { useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useRelayCtx } from '../ctx.ts';
import { EMOJI_GROUPS, emojiByName, fillEmoji, findEmoji } from '../emojiData.ts';
import { EMOJI_TYPES, emojiName, MAX_EMOJI_BYTES } from '../customEmoji.ts';
import { Emoji, EMOJI } from '../format.tsx';
import { confirmDialog, toast } from '../dialogs.ts';
import { recentEmoji, usedEmoji } from '../recentEmoji.ts';
import { Icon } from './Icon.tsx';

// For the composer's :name: menu and what it sends, which have this part anyway.
export { fillEmoji, findEmoji };

interface Choice { value: string; name: string }
const COLUMNS = 8;

export function EmojiPicker({ onPick }: { onPick: (value: string) => void }) {
  const { snap, send } = useRelayCtx();
  const [query, setQuery] = useState('');
  const [adding, setAdding] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const custom = snap.emoji ?? [];
  const groups = useMemo((): { label: string; list: Choice[] }[] => {
    const own = custom.map((e) => ({ value: `:${e.name}:`, name: e.name }));
    if (query.trim()) {
      const q = emojiName(query);
      return [{ label: 'Results', list: [...own.filter((e) => q && e.name.includes(q)), ...findEmoji(query).map((e) => ({ value: e.char, name: e.name }))] }];
    }
    const recent = recentEmoji().filter((v) => !v.startsWith(':') || own.some((e) => e.value === v));
    return [
      { label: recent.length ? 'Used lately' : 'Popular', list: (recent.length ? recent : EMOJI).map((value) => ({ value, name: value })) },
      ...(own.length ? [{ label: snap.workspace.name, list: own }] : []),
      ...EMOJI_GROUPS.map((g) => ({ label: g.label, list: g.list.map((e) => ({ value: e.char, name: e.name })) })),
    ];
  }, [query, custom, snap.workspace.name]);
  const pick = (value: string) => { usedEmoji(value); onPick(value); };
  // The arrows walk the grid; from the search field, down goes to the first emoji.
  const keys = (e: KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: COLUMNS, ArrowUp: -COLUMNS }[e.key];
    const cells = [...(box.current?.querySelectorAll<HTMLElement>('.emoji-cell') ?? [])];
    const at = cells.indexOf(e.target as HTMLElement);
    if (at < 0) {
      if (e.key === 'ArrowDown' && cells[0]) { e.preventDefault(); cells[0].focus(); }
      if (e.key === 'Enter' && query.trim() && cells[0]) { e.preventDefault(); cells[0].click(); }
      return;
    }
    if (!step) return;
    e.preventDefault();
    const next = cells[Math.min(cells.length - 1, at + step)];
    if (at + step < 0) box.current?.querySelector('input')?.focus();
    else next.focus();
  };
  const canAdd = snap.users[snap.me]?.role !== 'guest' && snap.myPermissions.includes('uploadFiles');
  const mayRemove = (name: string) => snap.myPermissions.includes('manageWorkspace') || custom.find((e) => e.name === name)?.by === snap.me;
  const removable = custom.filter((e) => mayRemove(e.name));
  if (adding) return <AddEmoji onDone={() => setAdding(false)} removable={removable.map((e) => e.name)} onRemove={async (name) => { if (await confirmDialog({ title: `Remove :${name}:?`, message: 'Messages that use it will show its name instead.', confirmLabel: 'Remove', danger: true })) send({ t: 'emojiRemove', name }); }} />;
  return (
    <div className="emoji-full" ref={box} onKeyDown={keys}>
      <input type="search" autoFocus={window.matchMedia('(pointer: fine)').matches} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search emoji" aria-label="Search emoji" />
      <div className="emoji-scroll">
        {groups.map((g) => (
          <section key={g.label} aria-label={g.label}>
            <h4>{g.label}</h4>
            {g.list.length === 0 && <p className="muted small">No emoji found.</p>}
            <div className="emoji-grid">
              {g.list.map((e) => <button key={e.value} type="button" className="emoji-cell" title={e.name.replace(/_/g, ' ')} aria-label={e.name.replace(/_/g, ' ')} onClick={() => pick(e.value)}><Emoji value={e.value} /></button>)}
            </div>
          </section>
        ))}
      </div>
      {canAdd && <button type="button" className="ghost-btn emoji-add" onClick={() => setAdding(true)}><Icon n="plus" size={13} /> Add your own</button>}
    </div>
  );
}

function AddEmoji({ onDone, removable, onRemove }: { onDone: () => void; removable: string[]; onRemove: (name: string) => void }) {
  const { send } = useRelayCtx();
  const [name, setName] = useState('');
  const [file, setFile] = useState<{ name: string; type: string; size: number; dataUrl: string } | null>(null);
  const [problem, setProblem] = useState('');
  const clean = emojiName(name);
  const choose = (f: File | undefined) => {
    setProblem('');
    if (!f) return;
    if (!EMOJI_TYPES.includes(f.type)) return setProblem('Use a PNG, GIF, WebP or JPEG picture.');
    if (f.size > MAX_EMOJI_BYTES) return setProblem('That picture is over 256 KB. Use a smaller one.');
    const reader = new FileReader();
    reader.onload = () => { setFile({ name: f.name, type: f.type, size: f.size, dataUrl: String(reader.result) }); if (!name) setName(emojiName(f.name.replace(/\.\w+$/, ''))); };
    reader.onerror = () => setProblem('That picture couldn’t be read.');
    reader.readAsDataURL(f);
  };
  const add = () => {
    if (!file || clean.length < 2) return;
    if (emojiByName(clean)) return setProblem(`:${clean}: is already an emoji. Pick another name.`);
    send({ t: 'emojiAdd', name: clean, file });
    toast(`Adding :${clean}:`);
    onDone();
  };
  return (
    <form className="emoji-full emoji-form" onSubmit={(e) => { e.preventDefault(); add(); }}>
      <label className="emoji-drop">{file ? <img src={file.dataUrl} alt="" /> : <Icon n="plus" size={18} />}<span>{file ? 'Choose another picture' : 'Choose a picture'}</span><input type="file" className="sr-only" accept={EMOJI_TYPES.join(',')} onChange={(e) => choose(e.target.files?.[0])} /></label>
      <label>Name<input value={name} onChange={(e) => setName(e.target.value)} placeholder="party_parrot" maxLength={40} /></label>
      <p className="muted small">{clean ? `People type :${clean}: to use it.` : 'Letters, numbers and underscores.'}</p>
      {problem && <p className="form-problem" role="alert">{problem}</p>}
      <div className="ask-actions">
        <button type="button" className="ghost-btn" onClick={onDone}>Back</button>
        <button className="send-btn" disabled={!file || clean.length < 2}>Add</button>
      </div>
      {removable.length > 0 && <div className="emoji-mine">{removable.map((n) => <button key={n} type="button" className="ghost-btn" aria-label={`Remove ${n}`} title={`Remove :${n}:`} onClick={() => onRemove(n)}><Emoji value={`:${n}:`} /> <Icon n="trash" size={12} /></button>)}</div>}
    </form>
  );
}
