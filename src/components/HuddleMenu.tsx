// Discord-style controls for one person in a huddle, opened by right-click, the ContextMenu key or
// Shift+F10 on their tile. Someone else: your own volume for them (0-200%, this device only), Mute for me,
// View profile, Message, Copy user ID, and for moderators Mute for everyone and Disconnect. Yourself:
// Mute, Deafen, Camera, Share screen and the input and output devices.
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { useRelayCtx } from '../ctx.ts';
import { toast } from '../dialogs.ts';
import { useCallSwitches, useCallView } from '../huddle-call.ts';
import { MAX_VOLUME, volumeLabel } from '../huddleVolume.ts';
import { canModerateHuddles } from '../premium.ts';
import { Avatar } from './Avatar.tsx';
import { Icon } from './Icon.tsx';
import { Modal } from './Modals.tsx';

export interface MenuAt { userId: string; x: number; y: number }

// One long-press at a time, so a single timer is enough.
let pressTimer: ReturnType<typeof setTimeout> | undefined;
const LONG_PRESS_MS = 500;

/** Props for a tile: opens the menu on right-click, the ContextMenu key, Shift+F10 and a touch long-press. */
export function menuTriggers(userId: string, open: (at: MenuAt) => void) {
  const cancelPress = () => clearTimeout(pressTimer);
  return {
    tabIndex: 0,
    'aria-haspopup': 'menu' as const,
    onContextMenu: (e: ReactMouseEvent) => {
      e.preventDefault();
      cancelPress();
      open({ userId, x: e.clientX, y: e.clientY });
    },
    // iOS Safari fires no contextmenu on a long-press, so touch gets its own timer.
    onPointerDown: (e: ReactPointerEvent) => {
      if (e.pointerType !== 'touch') return;
      const { clientX: x, clientY: y } = e;
      cancelPress();
      pressTimer = setTimeout(() => open({ userId, x, y }), LONG_PRESS_MS);
    },
    onPointerUp: cancelPress,
    onPointerMove: cancelPress,
    onPointerCancel: cancelPress,
    onKeyDown: (e: ReactKeyboardEvent<HTMLElement>) => {
      if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
        e.preventDefault();
        const r = e.currentTarget.getBoundingClientRect();
        open({ userId, x: r.left + r.width / 2, y: r.top + r.height / 2 });
      }
    },
  };
}

export function HuddleMenu({ at, channelId, onClose }: { at: MenuAt; channelId: string; onClose: () => void }) {
  const { snap, send, calls, openChannel } = useRelayCtx();
  const view = useCallView(calls);
  const { muted, deafened } = useCallSwitches(calls);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: at.x, top: at.y });
  const [profile, setProfile] = useState(false);
  const [devices, setDevices] = useState<MediaDeviceInfo[] | null>(null);
  const user = snap.users[at.userId];
  const self = at.userId === snap.me;
  const moderator = canModerateHuddles(snap.users[snap.me]);
  const voice = calls.voiceOf(at.userId);

  // Keeps the menu on screen and puts focus on its first control.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({ left: Math.max(8, Math.min(at.x, window.innerWidth - r.width - 8)), top: Math.max(8, Math.min(at.y, window.innerHeight - r.height - 8)) });
    el.querySelector<HTMLElement>('input, button')?.focus();
  }, [at.x, at.y, devices]);
  // The tile re-renders with every audio level, handing over a new onClose each time, so the listeners
  // read it from a ref instead of being re-added (which also kept restarting the click-away grace period).
  const close = useRef(onClose);
  useLayoutEffect(() => { close.current = onClose; });
  useEffect(() => {
    // The release of the touch that opened the menu must not count as a click away.
    const openedAt = Date.now();
    const away = (e: MouseEvent) => { if (Date.now() - openedAt > 400 && !ref.current?.contains(e.target as Node)) close.current(); };
    // On window, because a touch release can leave focus on the tile rather than in the menu.
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close.current(); } };
    window.addEventListener('mousedown', away);
    window.addEventListener('keydown', escape, true);
    return () => {
      window.removeEventListener('mousedown', away);
      window.removeEventListener('keydown', escape, true);
    };
  }, []);

  const onKey = (e: ReactKeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const items = [...(ref.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])];
    if (!items.length) return;
    e.preventDefault();
    const i = items.indexOf(document.activeElement as HTMLElement);
    items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus();
  };
  const run = (fn: () => void) => () => { fn(); onClose(); };
  const message = () => {
    const id = `dm-${[snap.me, at.userId].sort().join('-')}`;
    if (!snap.channels[id]) send({ t: 'openDM', userId: at.userId });
    setTimeout(() => openChannel(id), snap.channels[id] ? 0 : 150);
  };
  const copyId = async () => {
    try {
      await navigator.clipboard.writeText(at.userId);
      toast('User ID copied.');
    } catch (err) {
      toast(`Couldn't copy the ID: ${(err as Error).message}`, 'error');
    }
  };
  const loadDevices = async () => {
    try {
      setDevices(await navigator.mediaDevices.enumerateDevices());
    } catch (err) {
      toast(`Couldn't list devices: ${(err as Error).message}`, 'error');
    }
  };
  const media = (job: Promise<void> | undefined, what: string) => {
    job?.catch((err: Error) => toast(`Can't ${what}: ${err.message}`, 'error'));
  };

  if (profile && user) {
    return (
      <Modal title={user.name} onClose={onClose}>
        <div className="hm-profile">
          <Avatar user={user} size={64} />
          <dl>
            {user.title && <><dt>Title</dt><dd>{user.title}</dd></>}
            <dt>Role</dt><dd>{user.role ?? 'member'}</dd>
            {user.status.text && <><dt>Status</dt><dd>{user.status.emoji} {user.status.text}</dd></>}
            {user.email && <><dt>Email</dt><dd>{user.email}</dd></>}
          </dl>
        </div>
      </Modal>
    );
  }

  return (
    <div ref={ref} className="menu hm" role="menu" aria-label={`${self ? 'Your' : `${user?.name ?? 'Their'}`} huddle controls`} style={{ left: pos.left, top: pos.top }} onKeyDown={onKey}>
      <p className="menu-title">{self ? 'You' : user?.name ?? 'Someone'}</p>
      {self ? (
        <>
          <button role="menuitemcheckbox" aria-checked={muted} onClick={run(() => calls.setMuted(!muted))}><Icon n={muted ? 'micOff' : 'mic'} size={14} /> {muted ? 'Unmute' : 'Mute'}</button>
          <button role="menuitemcheckbox" aria-checked={deafened} onClick={run(() => calls.setDeafened(!deafened))}><Icon n={deafened ? 'volumeX' : 'headphones'} size={14} /> {deafened ? 'Undeafen' : 'Deafen'}</button>
          <button role="menuitemcheckbox" aria-checked={!!view?.camera} onClick={run(() => media(calls.call?.setCamera(!calls.call.camera), 'use the camera'))}><Icon n="video" size={14} /> {view?.camera ? 'Turn camera off' : 'Turn camera on'}</button>
          <button role="menuitemcheckbox" aria-checked={!!view?.screen} onClick={run(() => (calls.call?.screen ? calls.call.stopShare() : media(calls.call?.share(), 'share your screen')))}><Icon n="monitor" size={14} /> {view?.screen ? 'Stop sharing' : 'Share screen'}</button>
          {devices === null ? (
            <button role="menuitem" onClick={() => void loadDevices()}><Icon n="settings" size={14} /> Input / output device…</button>
          ) : (
            <>
              <p className="menu-title">Input device</p>
              {devices.filter((d) => d.kind === 'audioinput').map((d, i) => {
                const on = calls.call?.inputId ? calls.call.inputId === d.deviceId : d.deviceId === 'default' || i === 0;
                return <button key={d.deviceId || i} role="menuitemradio" aria-checked={on} onClick={run(() => media(calls.call?.setInput(d.deviceId), 'switch the microphone'))}>{d.label || `Microphone ${i + 1}`}{on && <span className="hm-check"><Icon n="check" size={14} /></span>}</button>;
              })}
              <p className="menu-title">Output device</p>
              {'setSinkId' in HTMLMediaElement.prototype ? devices.filter((d) => d.kind === 'audiooutput').map((d, i) => {
                const on = calls.call?.outputId ? calls.call.outputId === d.deviceId : d.deviceId === 'default' || i === 0;
                return <button key={d.deviceId || i} role="menuitemradio" aria-checked={on} onClick={run(() => media(calls.call?.setOutput(d.deviceId), 'switch the speaker'))}>{d.label || `Speaker ${i + 1}`}{on && <span className="hm-check"><Icon n="check" size={14} /></span>}</button>;
              }) : <p className="menu-note">This browser plays calls on the system speaker.</p>}
            </>
          )}
        </>
      ) : (
        <>
          <label className="hm-volume">
            <span>User volume <output>{volumeLabel(voice.volume)}</output></span>
            <input
              type="range"
              min={0}
              max={MAX_VOLUME * 100}
              step={5}
              value={Math.round(voice.volume * 100)}
              aria-valuetext={volumeLabel(voice.volume)}
              onChange={(e) => calls.setVoice(at.userId, { volume: Number(e.target.value) / 100 })}
            />
          </label>
          <button role="menuitemcheckbox" aria-checked={voice.muted} onClick={() => calls.setVoice(at.userId, { muted: !voice.muted })}><Icon n={voice.muted ? 'volumeX' : 'volume'} size={14} /> Mute for me{voice.muted && <span className="hm-check"><Icon n="check" size={14} /></span>}</button>
          <hr />
          <button role="menuitem" onClick={() => setProfile(true)}><Icon n="user" size={14} /> View profile</button>
          <button role="menuitem" onClick={run(message)}><Icon n="message" size={14} /> Message</button>
          <button role="menuitem" onClick={run(() => void copyId())}><Icon n="copy" size={14} /> Copy user ID</button>
          {moderator && (
            <>
              <hr />
              <button role="menuitem" className="danger" onClick={run(() => send({ t: 'huddleModerate', channelId, userId: at.userId, action: 'mute' }))}><Icon n="micOff" size={14} /> Mute for everyone</button>
              <button role="menuitem" className="danger" onClick={run(() => send({ t: 'huddleModerate', channelId, userId: at.userId, action: 'disconnect' }))}><Icon n="logout" size={14} /> Disconnect</button>
            </>
          )}
        </>
      )}
    </div>
  );
}
