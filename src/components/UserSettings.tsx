// Settings: a full-screen page with its tabs on the left. Each tab is a file in ./settings; what they share is here:
// the draft of the profile's words with its save bar, and picking, cutting and sending a banner or a photo.
import { useEffect, useRef, useState } from 'react';
import { useRelayCtx } from '../ctx.ts';
import type { Appearance } from '../appearance.ts';
import { confirmDialog, toast } from '../dialogs.ts';
import { cleanLink, cleanSkills, cleanStints, PROFILE_LIMITS, type PictureKind } from '../profile.ts';
import { trapTab } from '../trapTab.ts';
import type { User } from '../types.ts';
import { AppearanceSettings } from './Appearance.tsx';
import { Avatar } from './Avatar.tsx';
import { Icon, type IconName } from './Icon.tsx';
import { AccountTab, type PictureTools } from './settings/AccountTab.tsx';
import { AccessibilityTab, MessagesTab, PrivacyTab, WorkspaceTab, type Place } from './settings/MoreTabs.tsx';
import { NotificationsTab } from './settings/NotificationsTab.tsx';
import { PictureEditor } from './settings/PictureEditor.tsx';
import { ProfileTab, type Draft } from './settings/ProfileTab.tsx';
import { ShortcutsTab } from './settings/ShortcutsTab.tsx';
import { SoundTab } from './settings/SoundTab.tsx';
import { landingUrl } from '../landing.ts';
import '../settings.css';

export type SettingsTab = 'account' | 'profile' | 'privacy' | 'appearance' | 'messages' | 'sound' | 'notifications' | 'accessibility' | 'keybinds' | 'workspace';

const TABS: { group: string; tabs: { id: SettingsTab; label: string; icon: IconName }[] }[] = [
  { group: 'You', tabs: [{ id: 'account', label: 'Account', icon: 'user' }, { id: 'profile', label: 'Profile', icon: 'pencil' }, { id: 'privacy', label: 'Privacy', icon: 'lock' }] },
  { group: 'This app', tabs: [
    { id: 'appearance', label: 'Appearance', icon: 'moon' }, { id: 'messages', label: 'Messages', icon: 'message' }, { id: 'notifications', label: 'Notifications', icon: 'bell' }, { id: 'sound', label: 'Sound and video', icon: 'mic' },
    { id: 'accessibility', label: 'Accessibility', icon: 'smile' }, { id: 'keybinds', label: 'Shortcuts', icon: 'command' },
  ] },
  { group: 'Your team', tabs: [{ id: 'workspace', label: 'Workspace', icon: 'building' }] },
];
// What "Find a setting" knows: the words on a page, the page, and the field to go to on Profile.
const FIND: [string, SettingsTab, string?][] = [
  ['Handle', 'account'], ['Email address', 'account'], ['Your role', 'account'],
  ['Banner, cover picture', 'profile', 'banner'], ['Photo, profile picture, avatar', 'profile', 'photo'], ['Display name', 'profile'], ['Job title', 'profile', 'title'], ['Pronouns', 'profile'], ['Status, clear status after', 'profile', 'status'], ['Bio', 'profile', 'bio'], ['Location', 'profile', 'place'], ['Links', 'profile', 'links'], ['Experience', 'profile', 'work'], ['Education', 'profile', 'work'], ['Skills', 'profile', 'skills'],
  ['Local time, time zone', 'privacy'], ['Blocked people', 'privacy'], ['Clear recent searches', 'privacy'], ['Delete my account', 'privacy'],
  ['Theme, dark mode', 'appearance'], ['Accent colour', 'appearance'], ['Background image', 'appearance'], ['Density, compact', 'appearance'], ['Window frame', 'appearance'],
  ['Enter key sends', 'messages'], ['Clock, 24-hour time', 'messages'], ['Link previews', 'messages'],
  ['Pause notifications, do not disturb', 'notifications'], ['Quiet hours, weekends', 'notifications'], ['Email notifications', 'notifications'], ['Desktop alerts', 'notifications'], ['Channel alerts, mute', 'notifications'],
  ['Microphone', 'sound'], ['Speaker', 'sound'], ['Camera', 'sound'],
  ['Text size', 'accessibility'], ['Underline links', 'accessibility'], ['Less motion, animations', 'accessibility'],
  ['Keyboard shortcuts', 'keybinds'],
  ['Invite people', 'workspace'], ['Members', 'workspace'], ['Roles and permissions', 'workspace'], ['Spaces', 'workspace'], ['Plan', 'workspace'], ['Leave workspace', 'workspace'],
];
const labelOf = (id: SettingsTab) => TABS.flatMap((g) => g.tabs).find((t) => t.id === id)!;
const NOBODY: User = { id: '', name: 'User', title: '', color: '#5865F2', status: { emoji: '', text: '' } };

const saved = (u: User): Draft => ({ name: u.name, title: u.title, emoji: u.status?.emoji ?? '', text: u.status?.text ?? '', until: u.status?.until ?? null, bio: u.bio ?? '', pronouns: u.pronouns ?? '', place: u.place ?? '', tz: u.tz ?? '', links: (u.links ?? []).map((l) => l.href), work: u.work ?? [], study: u.study ?? [], skills: u.skills ?? [] });
// As the server will keep it, so that a stray space or a half-typed link doesn't count as a change.
const tidy = (d: Draft, me: User): Draft => ({ ...d, name: d.name.trim() || me.name, title: d.title.trim(), text: d.text.trim(), until: d.emoji || d.text.trim() ? d.until : null, bio: d.bio.trim(), pronouns: d.pronouns.trim(), place: d.place.trim(), links: [...new Set(d.links.map(cleanLink).filter(Boolean))], work: cleanStints(d.work, PROFILE_LIMITS.work), study: cleanStints(d.study, PROFILE_LIMITS.study), skills: cleanSkills(d.skills) });

interface Props {
  onClose: () => void;
  appearance: Appearance;
  onSignOut?: () => void;
  // Opens another window of the app in place of settings.
  onGo: (to: Place) => void;
  initialTab?: SettingsTab;
}

export function UserSettings({ onClose, appearance, onSignOut, onGo, initialTab = 'account' }: Props) {
  const { snap, send, online } = useRelayCtx();
  const me = snap.users[snap.me] ?? NOBODY;
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  // Only what was changed here, laid over what is saved: news about me from another tab, or a new banner, doesn't
  // throw away what is being typed.
  const [edits, setEdits] = useState<Partial<Draft>>({});
  const draft: Draft = { ...saved(me), ...edits };
  const next = tidy(draft, me);
  const hasChanges = JSON.stringify(next) !== JSON.stringify(tidy(saved(me), me));
  const save = () => {
    send({ t: 'profile', name: next.name, title: next.title, status: { emoji: next.emoji, text: next.text, ...(next.until ? { until: next.until } : {}) }, bio: next.bio, pronouns: next.pronouns, place: next.place, tz: next.tz, links: next.links, work: next.work, study: next.study, skills: next.skills });
    setEdits(next);
  };

  // --- Banner and photo ---
  const input = useRef<HTMLInputElement>(null);
  const wanted = useRef<PictureKind>('cover');
  const [cutting, setCutting] = useState<{ kind: PictureKind; file: File } | null>(null);
  const [busy, setBusy] = useState<PictureKind | null>(null);
  const pictures: PictureTools = {
    can: snap.myPermissions.includes('uploadFiles'),
    busy,
    pick: (kind) => { wanted.current = kind; input.current?.click(); },
    edit: (kind, file) => {
      if (!file.type.startsWith('image/')) return toast('Choose a picture: JPG, PNG or WebP.', 'error');
      setCutting({ kind, file });
    },
    remove: (kind) => send({ t: 'profilePicture', kind, file: null }),
  };
  // Done when the new one arrives. The server says why when it can't be used, so then this only stops waiting.
  useEffect(() => { setBusy(null); }, [me.cover, me.photo?.url]);
  useEffect(() => {
    if (!busy) return;
    const t = window.setTimeout(() => setBusy(null), 15_000);
    return () => window.clearTimeout(t);
  }, [busy]);

  // Leaving with edits asks first: Escape is easy to press by accident.
  const mayLeave = async () => !hasChanges || confirmDialog({ title: 'Leave without saving?', message: 'Your profile changes will be lost.', confirmLabel: 'Leave', danger: true });
  const close = async () => { if (await mayLeave()) onClose(); };
  const go = async (to: Place) => { if (await mayLeave()) onGo(to); };
  const [query, setQuery] = useState('');
  const words = query.trim().toLowerCase();
  const found = words ? FIND.filter(([name, id]) => `${name} ${labelOf(id).label}`.toLowerCase().includes(words)).slice(0, 9) : [];
  const signOut = async () => {
    if (await confirmDialog({ title: 'Sign out of Relay?', message: 'You can sign back in with the same account at any time.', confirmLabel: 'Sign out', danger: true })) onSignOut?.();
  };
  const closeRef = useRef(close);
  closeRef.current = close;
  const layer = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLElement>(null);
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    layer.current?.querySelector<HTMLElement>('.st-tab.active')?.focus();
    const onKey = (e: KeyboardEvent) => {
      // A question on top of settings answers its own Escape.
      if (e.key !== 'Escape' || document.querySelector('.dialog-layer [role="dialog"]')) return;
      e.preventDefault();
      void closeRef.current();
    };
    // The app's own shortcuts wait: search or another channel would take settings, and unsaved words, away.
    const hold = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      const typing = !!(e.target as Element | null)?.closest?.('input, textarea');
      if (mod && (e.key.toLowerCase() === 'k' || e.key === '\\')) e.preventDefault();
      else if (typing || !(e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown'))) return;
      e.stopPropagation();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keydown', hold, true);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keydown', hold, true);
      setTimeout(() => { if (opener?.isConnected && document.activeElement === document.body) opener.focus(); }, 0);
    };
  }, []);
  // Where to go on the Profile page, from a button on the Account page.
  const field = useRef<string | null>(null);
  useEffect(() => {
    // On a phone the tabs are one scrolling row; the open one stays in sight.
    layer.current?.querySelector('.st-tab.active')?.scrollIntoView({ block: 'nearest', inline: 'center' });
    content.current?.scrollTo(0, 0);
    const el = field.current ? document.getElementById(`pf-${field.current}`) : null;
    field.current = null;
    el?.focus({ preventScroll: true });
    el?.scrollIntoView({ block: 'center' });
  }, [tab]);
  const editProfile = (at?: string) => { field.current = at ?? null; setTab('profile'); };
  const open = (id: SettingsTab, at?: string) => {
    setQuery('');
    if (id === tab && at) { const el = document.getElementById(`pf-${at}`); el?.focus({ preventScroll: true }); el?.scrollIntoView({ block: 'center' }); } else { field.current = at ?? null; setTab(id); }
  };

  return (
    <div ref={layer} className="st-layer" role="dialog" aria-modal="true" aria-label="Settings" onKeyDown={trapTab}>
      <aside className="st-side">
        <nav className="st-nav" aria-label="Settings">
          <div className="st-me"><Avatar user={me} size={40} /><div><b>{me.name}</b><small>{snap.workspace.name}</small></div></div>
          <div className="st-search st-find">
            <Icon n="search" size={15} />
            <input type="text" aria-label="Find a setting" placeholder="Find a setting" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => {
              if (e.key === 'Enter' && found[0]) open(found[0][1], found[0][2]);
              // Escape empties the box first, and closes settings only after that.
              else if (e.key === 'Escape' && query) { e.preventDefault(); e.stopPropagation(); setQuery(''); }
            }} />
          </div>
          {words && (
            <div className="st-group" role="group" aria-label="Results">
              {found.map(([name, id, at]) => <button key={name} type="button" className="st-tab" onClick={() => open(id, at)}><Icon n={labelOf(id).icon} size={18} /><span>{name.split(',')[0]}<small>{labelOf(id).label}</small></span></button>)}
              {!found.length && <p className="st-hint st-nothing">Nothing called “{query.trim()}”.</p>}
            </div>
          )}
          {!words && TABS.map((g) => (
            <div key={g.group} className="st-group" role="group" aria-label={g.group}>
              <div className="st-group-label" aria-hidden>{g.group}</div>
              {g.tabs.map((t) => (
                <button key={t.id} type="button" className={`st-tab ${tab === t.id ? 'active' : ''}`} aria-current={tab === t.id ? 'page' : undefined} onClick={() => setTab(t.id)}>
                  <Icon n={t.icon} size={18} />
                  <span>{t.label}</span>
                </button>
              ))}
            </div>
          ))}
          <div className="st-group st-out">
            <a className="st-tab" href={landingUrl('/help')} target="_blank" rel="noopener"><Icon n="globe" size={18} /><span>Help center</span><Icon n="external" size={13} /></a>
            {onSignOut && <button type="button" className="st-tab logout" onClick={() => void signOut()}><Icon n="logout" size={18} /><span>Sign out</span></button>}
          </div>
        </nav>
      </aside>

      <main ref={content} className="st-main">
        <div className={`st-inner ${tab}`}>
          {tab === 'account' && <AccountTab me={me} pictures={pictures} onEdit={editProfile} />}
          {tab === 'profile' && <ProfileTab me={me} draft={draft} set={(p) => setEdits((e) => ({ ...e, ...p }))} pictures={pictures} />}
          {tab === 'appearance' && <AppearanceSettings a={appearance} />}
          {tab === 'notifications' && <NotificationsTab />}
          {tab === 'privacy' && <PrivacyTab me={me} />}
          {tab === 'messages' && <MessagesTab />}
          {tab === 'sound' && <SoundTab />}
          {tab === 'accessibility' && <AccessibilityTab />}
          {tab === 'workspace' && <WorkspaceTab me={me} onGo={(to) => void go(to)} />}
          {tab === 'keybinds' && <ShortcutsTab />}
        </div>
        {hasChanges && (
          <div className="st-save" role="status">
            <span>You have unsaved changes</span>
            <div>
              <button type="button" className="ghost-btn" onClick={() => setEdits({})}>Reset</button>
              <button type="button" className="send-btn" disabled={!online} onClick={save}>Save changes</button>
            </div>
          </div>
        )}
      </main>
      <button type="button" className="icon-btn st-close" onClick={() => void close()} title="Close (Esc)" aria-label="Close settings"><Icon n="close" size={18} /></button>
      <input ref={input} type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/avif" hidden onChange={(e) => {
        const file = e.target.files?.[0];
        // The same file can be chosen again right after.
        e.target.value = '';
        if (file) pictures.edit(wanted.current, file);
      }} />
      {cutting && <PictureEditor kind={cutting.kind} file={cutting.file} onClose={() => setCutting(null)} onDone={(file) => { setBusy(cutting.kind); send({ t: 'profilePicture', kind: cutting.kind, file }); setCutting(null); }} />}
    </div>
  );
}
