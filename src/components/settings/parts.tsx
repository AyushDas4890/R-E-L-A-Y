// Rows and choices the settings pages share.
import type { ReactNode } from 'react';
import { Icon, type IconName } from '../Icon.tsx';

export function Row({ icon, label, hint, children }: { icon?: IconName; label: string; hint?: ReactNode; children?: ReactNode }) {
  return <div className="st-way">{icon && <span className="st-way-icon"><Icon n={icon} size={18} /></span>}<div><b>{label}</b>{hint && <small>{hint}</small>}</div>{children}</div>;
}
export function Toggle({ icon, label, hint, on, onChange }: { icon?: IconName; label: string; hint?: ReactNode; on: boolean; onChange: (on: boolean) => void }) {
  return <Row icon={icon} label={label} hint={hint}><input type="checkbox" role="switch" className="st-switch" aria-label={label} checked={on} onChange={(e) => onChange(e.target.checked)} /></Row>;
}
export function Pick<T extends string>({ label, value, list, onPick }: { label: string; value: T; list: [T, string][]; onPick: (v: T) => void }) {
  return <div className="segmented" role="radiogroup" aria-label={label}>{list.map(([id, name]) => <button key={id} type="button" role="radio" aria-checked={value === id} className={value === id ? 'on' : ''} onClick={() => onPick(id)}>{name}</button>)}</div>;
}
export function Go({ icon, label, hint, danger, away, onClick }: { icon: IconName; label: string; hint?: string; danger?: boolean; away?: boolean; onClick: () => void }) {
  return <button type="button" className={`st-way st-go ${danger ? 'danger' : ''}`} onClick={onClick}><span className="st-way-icon"><Icon n={icon} size={18} /></span><span><b>{label}</b>{hint && <small>{hint}</small>}</span>{!danger && <Icon n={away ? 'external' : 'chevronRight'} size={15} />}</button>;
}
