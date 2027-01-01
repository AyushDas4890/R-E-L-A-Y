// Editing your profile, with the card others open right beside it. Banner and photo are saved as they are picked; the
// words wait for "Save changes".
import { useState } from 'react';
import { BANNERS, cleanLink, cleanStints, linkName, PROFILE_LIMITS, type BannerKind } from '../../profile.ts';
import { CLEAR_AFTER, clearAt, type ClearAfter } from '../../clearAfter.ts';
import { toast } from '../../dialogs.ts';
import { statusLine } from '../../format.tsx';
import { useRelayCtx } from '../../ctx.ts';
import type { Stint, User } from '../../types.ts';
import { Avatar } from '../Avatar.tsx';
import { Banner } from '../Banner.tsx';
import { Icon } from '../Icon.tsx';
import { ProfileCard } from '../ProfileCard.tsx';
import { Popover, usePopover } from '../ui/Popover.tsx';
import { EmojiPicker } from '../../views.tsx';
import { Pick } from './parts.tsx';
import { SkillsEditor, StintsEditor } from './BackgroundEditor.tsx';
import type { PictureTools } from './AccountTab.tsx';

export interface Draft { name: string; title: string; emoji: string; text: string; until: number | null; bio: string; pronouns: string; place: string; tz: string; links: string[]; work: Stint[]; study: Stint[]; skills: string[] }

const PRESETS = [
  { emoji: '🎯', text: 'Focusing', after: '1h' },
  { emoji: '💻', text: 'Working remotely', after: 'today' },
  { emoji: '📅', text: 'In a meeting', after: '1h' },
  { emoji: '☕', text: 'Grabbing coffee', after: '30m' },
  { emoji: '🌴', text: 'On vacation', after: null },
  { emoji: '🤒', text: 'Out sick', after: 'today' },
] as const;
const here = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

export function ProfileTab({ me, draft: d, set, pictures }: { me: User; draft: Draft; set: (patch: Partial<Draft>) => void; pictures: PictureTools }) {
  const { snap, send } = useRelayCtx();
  const emoji = usePopover();
  const [kind, setKind] = useState<BannerKind>(() => BANNERS.find((b) => `preset:${b.id}` === me.cover)?.kind ?? 'drawn');
  const current = BANNERS.find((b) => `preset:${b.id}` === me.cover);
  const credit = current && 'by' in current ? `${current.label}: ${current.by}.` : '';
  const uploaded = !!me.cover && !me.cover.startsWith('preset:');
  const links = [...d.links, ...(d.links.length < PROFILE_LIMITS.links ? [''] : [])];
  const seen: User = { ...me, name: d.name.trim() || me.name, title: d.title, status: { emoji: d.emoji, text: d.text, ...(d.until ? { until: d.until } : {}) }, bio: d.bio, pronouns: d.pronouns, place: d.place, tz: d.tz, links: d.links.map(cleanLink).filter(Boolean).map((href) => ({ href })), work: cleanStints(d.work, PROFILE_LIMITS.work), study: cleanStints(d.study, PROFILE_LIMITS.study), skills: d.skills };
  const setLink = (i: number, v: string) => { const next = [...d.links]; next[i] = v; set({ links: next }); };
  return (
    <section className="st-page">
      <h2 className="st-title">Profile</h2>
      <p className="st-lead">How people in {snap.workspace.name} see you. They open it from your name in a chat.</p>

      <div className="st-split">
        <div className="st-form">
          <fieldset>
            <legend id="pf-banner" tabIndex={-1}>Banner</legend>
            <Pick label="Kind of banner" value={kind} list={[['drawn', 'Drawn'], ['art', 'Art'], ['space', 'Space']]} onPick={setKind} />
            <div className="st-banners" role="radiogroup" aria-labelledby="pf-banner">
              {pictures.can && (
                <button type="button" className={`st-banner upload ${uploaded ? 'on' : ''}`} role="radio" aria-checked={uploaded} disabled={pictures.busy === 'cover'} onClick={() => pictures.pick('cover')}>
                  {uploaded ? <Banner cover={me.cover} color={me.color} /> : <span className="st-banner-plus"><Icon n="image" size={18} /></span>}
                  <span>{pictures.busy === 'cover' ? 'Saving…' : uploaded ? 'Replace yours' : 'Upload your own'}</span>
                </button>
              )}
              {BANNERS.filter((b) => b.kind === kind).map((b) => {
                const cover = b.id ? `preset:${b.id}` : '';
                const on = (me.cover ?? '') === cover;
                return <button key={b.id} type="button" className={`st-banner ${on ? 'on' : ''}`} title={'by' in b ? b.by : undefined} role="radio" aria-checked={on} onClick={() => send({ t: 'profile', cover })}><Banner cover={cover} color={me.color} /><span>{b.label}</span></button>;
              })}
            </div>
            {credit && <p className="st-hint st-credit">{credit}</p>}
          </fieldset>

          <fieldset className="st-photo-row">
            <legend className="sr-only">Photo</legend>
            <Avatar user={me} size={64} />
            <div>
              <div className="st-row">
                <button type="button" className="ghost-btn" id="pf-photo" disabled={!pictures.can || pictures.busy === 'photo'} onClick={() => pictures.pick('photo')}>{pictures.busy === 'photo' ? 'Saving…' : 'Upload a photo'}</button>
                {me.photo && <button type="button" className="ghost-btn" onClick={() => pictures.remove('photo')}>{me.avatarUrl ? 'Use my account’s photo' : 'Remove'}</button>}
              </div>
              <p className="st-hint">{pictures.can ? 'JPG, PNG or WebP. You can place it before it is saved.' : 'Your role here can’t upload files.'}</p>
            </div>
          </fieldset>

          <label className="st-field"><span>Display name</span><input value={d.name} maxLength={PROFILE_LIMITS.name} autoComplete="name" onChange={(e) => set({ name: e.target.value })} placeholder={me.name} /></label>
          <div className="st-two">
            <label className="st-field"><span>What you do</span><input id="pf-title" value={d.title} maxLength={60} onChange={(e) => set({ title: e.target.value })} placeholder="Product designer" /></label>
            <label className="st-field"><span>Pronouns</span><input value={d.pronouns} maxLength={PROFILE_LIMITS.pronouns} onChange={(e) => set({ pronouns: e.target.value })} placeholder="they/them" /></label>
          </div>

          <div className="st-field" role="group" aria-label="Status">
            <span>Status</span>
            <div className="st-status">
              <button type="button" className="st-emoji" aria-label={d.emoji ? `Status emoji ${d.emoji}, change it` : 'Pick a status emoji'} aria-haspopup="dialog" aria-expanded={emoji.isOpen} onClick={emoji.toggle}>{d.emoji || <Icon n="smile" size={18} />}</button>
              <input id="pf-status" value={d.text} maxLength={80} onChange={(e) => set({ text: e.target.value })} aria-label="Status text" placeholder="What are you up to?" />
              {(d.emoji || d.text) && <button type="button" className="ghost-btn" onClick={() => set({ emoji: '', text: '', until: null })}>Clear</button>}
            </div>
            <div className="st-chips">{PRESETS.map((p) => <button key={p.text} type="button" className="st-chip" aria-pressed={d.emoji === p.emoji && d.text === p.text} onClick={() => set({ emoji: p.emoji, text: p.text, until: p.after ? clearAt(p.after) : null })}><span aria-hidden>{p.emoji}</span> {p.text}</button>)}</div>
            {(d.emoji || d.text.trim()) && (
              <label className="st-clear">
                <span>Show it</span>
                <select value={d.until ? 'set' : ''} onChange={(e) => set({ until: e.target.value ? clearAt(e.target.value as ClearAfter) : null })}>
                  {d.until && <option value="set">{statusLine({ emoji: '', text: '', until: d.until })}</option>}
                  <option value="">until I change it</option>
                  {CLEAR_AFTER.map((c) => <option key={c.id} value={c.id}>{c.id === 'today' ? 'until the end of today' : c.id === 'week' ? 'until the end of this week' : `for ${c.label}`}</option>)}
                </select>
              </label>
            )}
          </div>

          <label className="st-field">
            <span>Bio <small className={d.bio.length > PROFILE_LIMITS.bio - 20 ? 'near' : ''}>{PROFILE_LIMITS.bio - d.bio.length} left</small></span>
            <textarea id="pf-bio" rows={3} value={d.bio} maxLength={PROFILE_LIMITS.bio} onChange={(e) => set({ bio: e.target.value })} placeholder="What you work on, and what people can ask you about." />
          </label>

          <label className="st-field"><span>Where you are</span><input id="pf-place" value={d.place} maxLength={PROFILE_LIMITS.place} onChange={(e) => set({ place: e.target.value })} placeholder="City, or office" /></label>
          <label className="st-switch-row">
            <span><b>Show my local time</b><small>{d.tz ? `Uses ${d.tz.replace(/_/g, ' ')}. Teammates see how far ahead or behind you are.` : 'Helps teammates in other time zones pick a good moment.'}</small></span>
            <input type="checkbox" role="switch" className="st-switch" checked={!!d.tz} onChange={(e) => set({ tz: e.target.checked ? here() : '' })} />
          </label>
          {d.tz && d.tz !== here() && <button type="button" className="link-btn" onClick={() => set({ tz: here() })}>Change it to {here().replace(/_/g, ' ')}, where this device is</button>}

          <div className="st-field" role="group" aria-label="Links">
            <span>Links</span>
            {links.map((v, i) => {
              const bad = !!v.trim() && !cleanLink(v);
              return (
                <div key={i} className="st-link">
                  <Icon n="link" size={14} />
                  <input id={i === 0 ? 'pf-links' : undefined} type="url" inputMode="url" value={v} maxLength={PROFILE_LIMITS.link} aria-label={`Link ${i + 1}`} aria-invalid={bad} placeholder={i === 0 ? 'github.com/you' : 'Add another'} onChange={(e) => setLink(i, e.target.value)} />
                  {v && <button type="button" className="icon-btn" aria-label={`Remove link ${i + 1}`} onClick={() => set({ links: d.links.filter((_, k) => k !== i) })}><Icon n="close" size={14} /></button>}
                  {bad ? <small className="field-error">Not a web address yet, so it won’t be saved.</small> : v.trim() ? <small>Shows as {linkName(cleanLink(v))}</small> : null}
                </div>
              );
            })}
          </div>

          <h3 className="st-part">Background</h3>
          <StintsEditor id="pf-work" title="Experience" add="Add a job" what="Role" where="Company" examples={['ML Engineer', 'Northwind Labs']} max={PROFILE_LIMITS.work} list={d.work} onChange={(work) => set({ work })} />
          <StintsEditor title="Education" add="Add a school" what="What you studied" where="School" examples={['BSc Computer Science', 'University']} max={PROFILE_LIMITS.study} list={d.study} onChange={(study) => set({ study })} />
          <SkillsEditor list={d.skills} onChange={(skills) => set({ skills })} />
        </div>

        <aside className="st-preview" aria-label="Preview">
          <p className="st-preview-label">What others see</p>
          <div className="st-preview-card"><ProfileCard user={seen} online={snap.online.includes(snap.me)} self /></div>
        </aside>
      </div>
      {emoji.isOpen && (
        <Popover anchor={emoji.anchor} onClose={emoji.close} width={340} label="Status emoji">
          <EmojiPicker onPick={(e) => { if (e.startsWith(':')) return toast('A status takes one of the standard emoji.'); set({ emoji: e }); emoji.close(); }} />
        </Popover>
      )}
    </section>
  );
}
