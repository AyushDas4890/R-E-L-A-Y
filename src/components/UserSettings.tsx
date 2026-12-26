import { useEffect, useRef, useState, useMemo } from 'react';
import { useRelayCtx } from '../ctx.ts';
import { currentSubscription, disablePush, enablePush, pushKey, pushSupported } from '../pushClient.ts';
import type { Appearance } from '../appearance.ts';
import { AppearanceSettings } from './Appearance.tsx';
import { Avatar } from './Avatar.tsx';
import { Icon, type IconName } from './Icon.tsx';
import { trapTab } from '../trapTab.ts';
import { confirmDialog } from '../dialogs.ts';

export type SettingsTab = 'account' | 'profile' | 'appearance' | 'notifications' | 'keybinds';

const KEYBINDS: [string, string, string][] = [
  ['Navigation', 'Ctrl/⌘ + K', 'Search or run a command'],
  ['Navigation', 'Alt + ↑ / ↓', 'Go to the previous or next channel'],
  ['Navigation', 'Alt + Shift + ↑ / ↓', 'Go to the previous or next unread channel'],
  ['Navigation', 'Ctrl/⌘ + Shift + K', 'Go to Messages'],
  ['Navigation', 'Ctrl/⌘ + Shift + A', 'Go to Inbox'],
  ['Navigation', 'Ctrl/⌘ + \\', 'Show or hide the sidebar'],
  ['Chat', 'Enter', 'Send a message'],
  ['Chat', 'Shift + Enter', 'New line in a message'],
  ['General', 'Esc', 'Close settings, a dialog or the side panel'],
  ['General', '?', 'Show the keyboard shortcuts'],
];

const TABS: { group: string; tabs: { id: SettingsTab; label: string; icon: IconName }[] }[] = [
  { group: 'Your account', tabs: [{ id: 'account', label: 'Account', icon: 'user' }, { id: 'profile', label: 'Profile', icon: 'pencil' }] },
  { group: 'This app', tabs: [{ id: 'appearance', label: 'Appearance', icon: 'moon' }, { id: 'notifications', label: 'Notifications', icon: 'bell' }, { id: 'keybinds', label: 'Shortcuts', icon: 'command' }] },
];

const PRESETS = [
  { emoji: '🌴', text: 'On vacation' },
  { emoji: '💻', text: 'Working remotely' },
  { emoji: '🎯', text: 'Focusing' },
  { emoji: '☕', text: 'Grabbing coffee' },
  { emoji: '🤒', text: 'Out sick' },
];

interface Props {
  onClose: () => void;
  appearance: Appearance;
  onSignOut?: () => void;
  initialTab?: SettingsTab;
}

export function UserSettings({ onClose, appearance, onSignOut, initialTab = 'account' }: Props) {
  const { snap, send } = useRelayCtx();
  const me = snap.users[snap.me] ?? { name: 'User', title: '', color: '#5865F2', status: { emoji: '', text: '' } };

  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const [name, setName] = useState(me.name);
  const [title, setTitle] = useState(me.title);
  const [emoji, setEmoji] = useState(me.status?.emoji ?? '');
  const [text, setText] = useState(me.status?.text ?? '');
  const [emailPref, setEmailPref] = useState(snap.prefs?.email !== false);
  const [keybindQuery, setKeybindQuery] = useState('');

  // Sync state if me changes
  useEffect(() => {
    setName(me.name);
    setTitle(me.title);
    setEmoji(me.status?.emoji ?? '');
    setText(me.status?.text ?? '');
    setEmailPref(snap.prefs?.email !== false);
  }, [me, snap.prefs?.email]);

  const hasChanges = useMemo(() => {
    return (
      name !== me.name ||
      title !== me.title ||
      emoji !== (me.status?.emoji ?? '') ||
      text !== (me.status?.text ?? '') ||
      emailPref !== (snap.prefs?.email !== false)
    );
  }, [name, title, emoji, text, emailPref, me, snap.prefs?.email]);

  const handleReset = () => {
    setName(me.name);
    setTitle(me.title);
    setEmoji(me.status?.emoji ?? '');
    setText(me.status?.text ?? '');
    setEmailPref(snap.prefs?.email !== false);
  };

  const handleSave = () => {
    send({ t: 'profile', name: name.trim() || me.name, title: title.trim(), status: { emoji, text: text.trim() } });
    if (me.email) {
      send({ t: 'setEmail', on: emailPref });
    }
  };

  // Leaving with edits asks first: Escape is easy to press by accident.
  const close = async () => {
    if (hasChanges && !(await confirmDialog({ title: 'Leave without saving?', message: 'Your profile changes will be lost.', confirmLabel: 'Leave', danger: true }))) return;
    onClose();
  };
  const signOut = async () => {
    if (await confirmDialog({ title: 'Sign out of Relay?', message: 'You can sign back in with the same account at any time.', confirmLabel: 'Sign out', danger: true })) onSignOut?.();
  };
  const closeRef = useRef(close);
  closeRef.current = close;
  const layer = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    layer.current?.querySelector<HTMLElement>('.discord-settings-tab.active')?.focus();
    const onKey = (e: KeyboardEvent) => {
      // A question on top of settings answers its own Escape.
      if (e.key !== 'Escape' || document.querySelector('.dialog-layer [role="dialog"]')) return;
      e.preventDefault();
      void closeRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      setTimeout(() => { if (opener?.isConnected && document.activeElement === document.body) opener.focus(); }, 0);
    };
  }, []);
  // On a phone the tabs are one scrolling row; the open one stays in sight.
  useEffect(() => { layer.current?.querySelector('.discord-settings-tab.active')?.scrollIntoView({ block: 'nearest', inline: 'center' }); }, [tab]);

  const filteredKeybinds = useMemo(() => {
    const q = keybindQuery.trim().toLowerCase();
    if (!q) return KEYBINDS;
    return KEYBINDS.filter(([cat, keys, desc]) =>
      cat.toLowerCase().includes(q) || keys.toLowerCase().includes(q) || desc.toLowerCase().includes(q)
    );
  }, [keybindQuery]);

  return (
    <div ref={layer} className="discord-settings-layer" role="dialog" aria-modal="true" aria-label="Settings" onKeyDown={trapTab}>
      {/* Settings Left Navigation Sidebar */}
      <aside className="discord-settings-sidebar-region">
        <nav className="discord-settings-sidebar" aria-label="Settings">
          {TABS.map((g) => (
            <div key={g.group} className="discord-settings-group" role="group" aria-label={g.group}>
              <div className="discord-settings-header" aria-hidden>{g.group}</div>
              {g.tabs.map((t) => (
                <button key={t.id} type="button" className={`discord-settings-tab ${tab === t.id ? 'active' : ''}`} aria-current={tab === t.id ? 'page' : undefined} onClick={() => setTab(t.id)}>
                  <Icon n={t.icon} size={18} />
                  <span>{t.label}</span>
                </button>
              ))}
            </div>
          ))}
          <div className="discord-settings-sep" />

          {onSignOut && (
            <button
              type="button"
              className="discord-settings-tab logout"
              onClick={() => void signOut()}
            >
              <Icon n="logout" size={18} />
              <span>Sign out</span>
            </button>
          )}
        </nav>
      </aside>

      {/* Main Settings Content Region */}
      <main className="discord-settings-content-region">
        <div className="discord-settings-content-inner">
          {/* Account */}
          {tab === 'account' && (
            <section className="discord-settings-section">
              <h2 className="discord-settings-title">Account</h2>

              <div className="discord-account-card">
                <div className="discord-account-banner" style={{ background: `linear-gradient(135deg, ${me.color}, color-mix(in srgb, ${me.color} 55%, #fff))` }} />
                <div className="discord-account-header">
                  <div className="discord-account-avatar-wrap">
                    <Avatar user={me} size={80} />
                    <span className={`discord-status-dot ${snap.online.includes(snap.me) ? 'online' : 'offline'}`} />
                  </div>
                  <button type="button" className="send-btn" onClick={() => setTab('profile')}>
                    Edit profile
                  </button>
                </div>

                <div className="discord-account-body">
                  <div className="discord-account-row">
                    <div>
                      <span className="discord-account-field-label">Display name</span>
                      <div className="discord-account-field-value">{me.name}</div>
                    </div>
                    <button type="button" className="ghost-btn" onClick={() => setTab('profile')}>Edit</button>
                  </div>

                  <div className="discord-account-row">
                    <div>
                      <span className="discord-account-field-label">Handle</span>
                      <div className="discord-account-field-value">{me.handle ? `@${me.handle}` : 'No handle yet'}</div>
                      <small className="muted">The same in every workspace. Change it on Home, under Connections.</small>
                    </div>
                  </div>

                  <div className="discord-account-row">
                    <div>
                      <span className="discord-account-field-label">Title</span>
                      <div className="discord-account-field-value">{me.title || 'No title set'}</div>
                    </div>
                    <button type="button" className="ghost-btn" onClick={() => setTab('profile')}>Edit</button>
                  </div>

                  {me.email && (
                    <div className="discord-account-row">
                      <div>
                        <span className="discord-account-field-label">Email</span>
                        <div className="discord-account-field-value">{me.email}</div>
                      </div>
                    </div>
                  )}

                  {me.status?.text && (
                    <div className="discord-account-row">
                      <div>
                        <span className="discord-account-field-label">Status</span>
                        <div className="discord-account-field-value">{me.status.emoji} {me.status.text}</div>
                      </div>
                      <button type="button" className="ghost-btn" onClick={() => setTab('profile')}>Edit</button>
                    </div>
                  )}
                </div>
              </div>
            </section>
          )}

          {/* Profile */}
          {tab === 'profile' && (
            <section className="discord-settings-section">
              <h2 className="discord-settings-title">Profile</h2>
              <p className="discord-settings-subtitle">How you appear to people in {snap.workspace.name}.</p>

              <div className="discord-form-grid">
                <div className="discord-form-col">
                  <label className="discord-field">
                    <span className="discord-field-label">Display name</span>
                    <input
                      className="discord-input"
                      value={name}
                      maxLength={40}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Your display name"
                    />
                  </label>

                  <label className="discord-field">
                    <span className="discord-field-label">Title</span>
                    <input
                      className="discord-input"
                      value={title}
                      maxLength={60}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder="Product designer"
                    />
                  </label>

                  <div className="discord-field">
                    <span className="discord-field-label">Status</span>
                    <div className="discord-status-inputs">
                      <input
                        className="discord-input emoji-input"
                        value={emoji}
                        maxLength={4}
                        onChange={(e) => setEmoji(e.target.value)}
                        placeholder="🌴"
                        aria-label="Status emoji"
                      />
                      <input
                        className="discord-input status-text-input"
                        value={text}
                        maxLength={80}
                        onChange={(e) => setText(e.target.value)}
                        aria-label="Status text"
                        placeholder="What are you up to?"
                      />
                    </div>
                    <div className="discord-status-presets">
                      {PRESETS.map((p) => (
                        <button
                          key={p.text}
                          type="button"
                          className="discord-preset-pill"
                          onClick={() => { setEmoji(p.emoji); setText(p.text); }}
                        >
                          <span>{p.emoji}</span>
                          <span>{p.text}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Live Preview Card */}
                <div className="discord-preview-col">
                  <div className="discord-field-label">Preview</div>
                  <div className="discord-profile-preview-card">
                    <div className="discord-preview-banner" style={{ background: `linear-gradient(135deg, ${me.color}, color-mix(in srgb, ${me.color} 55%, #fff))` }} />
                    <div className="discord-preview-avatar-row">
                      <span className="discord-preview-avatar">
                        <Avatar user={me} size={64} />
                        <span className={`discord-status-dot ${snap.online.includes(snap.me) ? 'online' : 'offline'}`} />
                      </span>
                    </div>
                    <div className="discord-preview-details">
                      <div className="discord-preview-name">{name || me.name}</div>
                      {me.handle && <div className="discord-preview-handle">@{me.handle}</div>}
                      {title && <div className="discord-preview-title">{title}</div>}
                      {(emoji || text) && (
                        <div className="discord-preview-status">
                          <span>{emoji}</span>
                          <span>{text}</span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </section>
          )}

          {/* Appearance */}
          {tab === 'appearance' && (
            <section className="discord-settings-section">
              <h2 className="discord-settings-title">Appearance</h2>
              <p className="discord-settings-subtitle">Kept in this browser. Other people see their own.</p>
              <AppearanceSettings a={appearance} />
            </section>
          )}

          {/* Notifications */}
          {tab === 'notifications' && (
            <section className="discord-settings-section">
              <h2 className="discord-settings-title">Notifications</h2>
              <p className="discord-settings-subtitle">How Relay reaches you when you aren’t looking at it.</p>

              <div className="discord-card-group">
                <div className="discord-setting-row">
                  <div>
                    <div className="discord-setting-label">Email notifications</div>
                    <div className="discord-setting-desc">
                      An email about mentions and direct messages when you are away from Relay.
                    </div>
                  </div>
                  <label className="discord-switch">
                    <input
                      type="checkbox"
                      aria-label="Email notifications"
                      checked={emailPref}
                      onChange={(e) => setEmailPref(e.target.checked)}
                    />
                    <span className="discord-slider" />
                  </label>
                </div>

                <PushRow />
                {typeof window !== 'undefined' && 'Notification' in window && (
                  <div className="discord-setting-row">
                    <div>
                      <div className="discord-setting-label">Desktop notifications</div>
                      <div className="discord-setting-desc">
                        {Notification.permission === 'granted' ? 'On. Your browser shows Relay’s alerts.' : Notification.permission === 'denied' ? 'Blocked by your browser. Allow notifications for this site in its settings.' : 'Your browser hasn’t been asked yet.'}
                      </div>
                    </div>
                    {Notification.permission === 'default' && (
                      <button
                        type="button"
                        className="ghost-btn"
                        onClick={() => void Notification.requestPermission()}
                      >
                        Turn on
                      </button>
                    )}
                  </div>
                )}
              </div>
            </section>
          )}

          {/* Shortcuts */}
          {tab === 'keybinds' && (
            <section className="discord-settings-section">
              <h2 className="discord-settings-title">Shortcuts</h2>
              <p className="discord-settings-subtitle">Keys that work anywhere in Relay.</p>

              <div className="discord-search-box">
                <Icon n="search" size={16} />
                <input
                  type="text"
                  aria-label="Search shortcuts"
                  placeholder="Search shortcuts"
                  value={keybindQuery}
                  onChange={(e) => setKeybindQuery(e.target.value)}
                />
              </div>

              <div className="discord-keybind-list">
                {filteredKeybinds.map(([category, keys, description]) => (
                  <div key={keys} className="discord-keybind-row">
                    <div className="discord-keybind-info">
                      <span className="discord-keybind-desc">{description}</span>
                      <span className="discord-keybind-cat">{category}</span>
                    </div>
                    <kbd className="discord-kbd">{keys}</kbd>
                  </div>
                ))}
                {filteredKeybinds.length === 0 && (
                  <div className="discord-empty-msg">No shortcut matches “{keybindQuery}”.</div>
                )}
              </div>
            </section>
          )}
        </div>

        {/* Unsaved changes */}
        {hasChanges && (
          <div className="discord-save-bar" role="status">
            <span className="discord-save-text">You have unsaved changes</span>
            <div className="discord-save-actions">
              <button type="button" className="ghost-btn" onClick={handleReset}>Reset</button>
              <button type="button" className="send-btn" onClick={handleSave}>Save changes</button>
            </div>
          </div>
        )}
      </main>
      <button type="button" className="icon-btn discord-esc-btn" onClick={() => void close()} title="Close (Esc)" aria-label="Close settings"><Icon n="close" size={18} /></button>
    </div>
  );
}

// Notifications on this phone or computer while Relay is closed (server/push.ts). Shown only when the server
// has push turned on and the browser supports it.
function PushRow() {
  const { send } = useRelayCtx();
  const [state, setState] = useState<'loading' | 'off' | 'on' | 'denied' | 'unavailable'>('loading');
  useEffect(() => {
    let live = true;
    void (async () => {
      if (!pushSupported() || !(await pushKey())) return live && setState('unavailable');
      const sub = await currentSubscription();
      if (live) setState(Notification.permission === 'denied' ? 'denied' : sub ? 'on' : 'off');
    })();
    return () => { live = false; };
  }, []);
  if (state === 'unavailable' || state === 'loading') return null;
  const toggle = async (on: boolean) => {
    if (on) setState(await enablePush(send).then((r) => (r === 'on' ? 'on' : r === 'denied' ? 'denied' : 'off')));
    else { await disablePush(send); setState('off'); }
  };
  return (
    <div className="discord-setting-row">
      <div>
        <div className="discord-setting-label">Notifications on this device</div>
        <div className="discord-setting-desc">
          {state === 'denied'
            ? 'Your browser blocks notifications from Relay. Allow them in the browser’s site settings, then turn this on.'
            : 'Get mentions and direct messages on this phone or computer when Relay isn’t open. On a phone, add Relay to your home screen first.'}
        </div>
      </div>
      <label className="discord-switch">
        <input type="checkbox" aria-label="Notifications on this device" checked={state === 'on'} disabled={state === 'denied'} onChange={(e) => void toggle(e.target.checked)} />
        <span className="discord-slider" />
      </label>
    </div>
  );
}
