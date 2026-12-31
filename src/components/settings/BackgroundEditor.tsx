// The part of a profile that says where someone comes from: a few jobs and schools, a line each, and their skills.
import { useRef, useState, type KeyboardEvent } from 'react';
import { useRelayCtx } from '../../ctx.ts';
import { cleanSkills, FIRST_YEAR, PROFILE_LIMITS, skillIdeas } from '../../profile.ts';
import type { Stint } from '../../types.ts';
import { Icon } from '../Icon.tsx';

const THIS_YEAR = new Date().getFullYear();
const span = (from: number, to: number) => Array.from({ length: from - to + 1 }, (_, i) => from - i);

export function StintsEditor({ id, title, add, what, where, examples, max, list, onChange }: { id?: string; title: string; add: string; what: string; where: string; examples: [string, string]; max: number; list: Stint[]; onChange: (list: Stint[]) => void }) {
  const box = useRef<HTMLFieldSetElement>(null);
  const patch = (i: number, p: Partial<Stint>) => onChange(list.map((s, k) => (k === i ? { ...s, ...p } : s)));
  const more = () => {
    onChange([...list, { what: '', where: '', from: THIS_YEAR, to: null }]);
    window.setTimeout(() => [...(box.current?.querySelectorAll<HTMLInputElement>('.st-stint input') ?? [])].at(-2)?.focus(), 0);
  };
  return (
    <fieldset ref={box}>
      <legend>{title}</legend>
      <div className="st-stints">
        {list.map((s, i) => (
          <div key={i} className="st-stint" role="group" aria-label={`${title} ${i + 1}`}>
            <input value={s.what} maxLength={PROFILE_LIMITS.stint} aria-label={what} placeholder={examples[0]} onChange={(e) => patch(i, { what: e.target.value })} />
            <input value={s.where} maxLength={PROFILE_LIMITS.stint} aria-label={where} placeholder={examples[1]} onChange={(e) => patch(i, { where: e.target.value })} />
            <div className="st-years">
              <select aria-label="From" value={s.from} onChange={(e) => { const from = Number(e.target.value); patch(i, { from, to: s.to === null ? null : Math.max(from, s.to) }); }}>{span(THIS_YEAR + 1, FIRST_YEAR).map((y) => <option key={y} value={y}>{y}</option>)}</select>
              <span aria-hidden>to</span>
              <select aria-label="To" value={s.to ?? 'now'} onChange={(e) => patch(i, { to: e.target.value === 'now' ? null : Number(e.target.value) })}><option value="now">Now</option>{span(Math.max(THIS_YEAR + 6, s.from), s.from).map((y) => <option key={y} value={y}>{y}</option>)}</select>
              <button type="button" className="icon-btn" aria-label={`Remove ${s.what || s.where || `${title} ${i + 1}`}`} title="Remove" onClick={() => onChange(list.filter((_, k) => k !== i))}><Icon n="trash" size={15} /></button>
            </div>
          </div>
        ))}
        {list.length < max ? <button type="button" id={id} className="ghost-btn" onClick={more}><Icon n="plus" size={13} /> {add}</button> : <p className="st-hint">That’s all {max}. Keep the ones that matter here.</p>}
      </div>
    </fieldset>
  );
}

export function SkillsEditor({ list, onChange }: { list: string[]; onChange: (list: string[]) => void }) {
  const { snap } = useRelayCtx();
  const [text, setText] = useState('');
  const full = list.length >= PROFILE_LIMITS.skills;
  const ideas = full ? [] : skillIdeas(snap.users, list, text);
  const add = (raw: string) => { onChange(cleanSkills([...list, ...raw.split(',')])); setText(''); };
  const keys = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if ((e.key === 'Enter' || e.key === ',') && text.trim()) { e.preventDefault(); add(text); }
    else if (e.key === 'Backspace' && !text && list.length) onChange(list.slice(0, -1));
  };
  return (
    <div className="st-field" role="group" aria-label="Skills">
      <span>Skills <small>{list.length} of {PROFILE_LIMITS.skills}</small></span>
      <div className="st-skillbox">
        {list.map((s) => <button key={s} type="button" aria-label={`Remove ${s}`} title="Remove" onClick={() => onChange(list.filter((x) => x !== s))}>{s} <Icon n="close" size={12} /></button>)}
        <input id="pf-skills" value={text} disabled={full} maxLength={PROFILE_LIMITS.skill} aria-label="Add a skill" placeholder={full ? 'That’s all of them' : list.length ? 'Add another' : 'Python, onboarding, French'} onChange={(e) => (e.target.value.includes(',') ? add(e.target.value) : setText(e.target.value))} onKeyDown={keys} onBlur={() => { if (text.trim()) add(text); }} />
      </div>
      <p className="st-hint">Press Enter after each one. Teammates can find you by skill in People.</p>
      {ideas.length > 0 && <div className="st-chips"><span className="st-hint">Used here:</span>{ideas.map((s) => <button key={s} type="button" className="st-chip" onMouseDown={(e) => e.preventDefault()} onClick={() => { onChange(cleanSkills([...list, s])); setText(''); }}><Icon n="plus" size={12} /> {s}</button>)}</div>}
    </div>
  );
}
