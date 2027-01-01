import { useEffect, useRef, useState } from 'react';
import { useRelayCtx } from '../ctx.ts';
import { channelLabel } from '../format.tsx';
import { SPEAKING, useCallView, type CallView, type HuddleCalls } from '../huddle-call.ts';
import { MAX_HUDDLE } from '../types.ts';
import { Avatar } from './Avatar.tsx';
import { Icon } from './Icon.tsx';
import { HuddleMenu, menuTriggers, type MenuAt } from './HuddleMenu.tsx';

// Sound comes from the call itself, so every picture here is silent.
function Video({ stream }: { stream: MediaStream }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.srcObject = stream;
  }, [stream]);
  return <video ref={ref} autoPlay playsInline muted />;
}

function ScreenTile({ stream, label, mine }: { stream: MediaStream; label: string; mine?: boolean }) {
  return (
    <figure className={`screen-tile ${mine ? 'mine' : ''}`}>
      <Video stream={stream} />
      <figcaption><Icon n="monitor" /> {label}</figcaption>
    </figure>
  );
}

// One person in a video call: their camera, or their picture while it is off.
function PersonTile({ userId, stream, label, muted, speaking, mine, status, onMenu }: { userId: string; stream: MediaStream | null; label: string; muted: boolean; speaking: boolean; mine?: boolean; status?: string; onMenu?: (at: MenuAt) => void }) {
  const { snap } = useRelayCtx();
  return (
    <figure className={`call-tile ${mine ? 'mine' : ''} ${speaking ? 'speaking' : ''}`} aria-label={`${label}${status ? `, ${status}` : ''}`} {...(onMenu ? menuTriggers(userId, onMenu) : {})}>
      {stream ? <Video stream={stream} /> : <Avatar user={snap.users[userId]} size={72} />}
      <figcaption>{muted && <Icon n="micOff" size={13} />} {label}{status && <em> · {status}</em>}</figcaption>
    </figure>
  );
}

// The camera and screen switches, and what went wrong with them.
function useCallButtons(calls: HuddleCalls) {
  const [error, setError] = useState('');
  const run = (what: string, job: Promise<void> | undefined) => {
    setError('');
    job?.catch((err: Error) => {
      // Closing the screen picker is not an error. A refused camera is worth saying.
      if (what === 'share your screen' && err.name === 'NotAllowedError') return;
      const why = err.name === 'NotAllowedError' ? 'your browser is blocking it. Allow it in the address bar, then try again.' : err.name === 'NotFoundError' ? 'none was found.' : err.name === 'NotReadableError' ? 'another app is using it.' : err.message;
      setError(`Can’t ${what}: ${why}`);
    });
  };
  return {
    error,
    camera: () => run('use the camera', calls.call?.setCamera(!calls.call.camera)),
    screen: () => {
      if (calls.call?.screen) calls.call.stopShare();
      else run('share your screen', calls.call?.share());
    },
  };
}

function CallButtons({ calls, view, buttons }: { calls: HuddleCalls; view: CallView; buttons: ReturnType<typeof useCallButtons> }) {
  return (
    <>
      <button className="ghost-btn" onClick={() => calls.setMuted(!view.muted)}>{view.muted ? <><Icon n="micOff" /> Unmute</> : <><Icon n="mic" /> Mute</>}</button>
      <button className="ghost-btn" aria-pressed={!!view.camera} onClick={buttons.camera}><Icon n="video" /> {view.camera ? 'Stop video' : 'Start video'}</button>
      {/* Phones can't share their screen. */}
      {navigator.mediaDevices && 'getDisplayMedia' in navigator.mediaDevices && <button className="ghost-btn" aria-pressed={!!view.screen} onClick={buttons.screen}><Icon n="monitor" /> {view.screen ? 'Stop sharing' : 'Share screen'}</button>}
      <button className="send-btn danger" onClick={() => calls.leave()}>Leave</button>
    </>
  );
}

// What stands between this tab and a working call, with the way out.
function CallNotes({ calls, view, error, nameOf }: { calls: HuddleCalls; view: CallView; error: string; nameOf: (userId: string) => string }) {
  const stuck = view.peers.filter((p) => p.trouble).map((p) => nameOf(p.userId));
  return (
    <>
      {view.micError && <p className="call-note" role="alert">{view.micError} <button onClick={() => void calls.call?.openMic()}>Try the microphone again</button></p>}
      {view.soundBlocked && <p className="call-note" role="alert">Your browser is holding back the sound. <button onClick={() => calls.call?.playSound()}>Turn on sound</button></p>}
      {stuck.length > 0 && (
        <p className="call-note" role="alert">
          Can’t reach {stuck.join(', ')} yet. {view.relay ? 'Still trying.' : 'One of your networks is blocking direct calls, and this server has no call relay set up. Being on the same Wi-Fi helps; an admin can add a relay (see “Huddles” in the README).'}{' '}
          <button onClick={() => calls.call?.retry()}>Try again</button>
        </p>
      )}
      {view.cameraError && <p className="call-note" role="alert">{view.cameraError}</p>}
      {error && <p className="call-note" role="alert">{error}</p>}
    </>
  );
}

export function HuddleBar({ channelId }: { channelId: string }) {
  const { snap, send, calls } = useRelayCtx();
  const view = useCallView(calls);
  const buttons = useCallButtons(calls);
  const [menuAt, setMenuAt] = useState<MenuAt | null>(null);
  const huddle = snap.huddles.find((h) => h.channelId === channelId);
  if (!huddle) return null;

  const inCall = view?.channelId === channelId ? view : null;
  // The user can be in this huddle from another tab; then this tab has no media.
  const elsewhere = !inCall && huddle.participants.includes(snap.me);
  const full = !inCall && !elsewhere && huddle.participants.length >= MAX_HUDDLE;
  const label = channelLabel(snap.channels[channelId], snap.users, snap.me);
  const peerOf = (userId: string) => inCall?.peers.find((p) => p.userId === userId);
  const name = (userId: string) => snap.users[userId]?.name ?? 'Someone';

  return (
    <div className="huddle-wrap">
      <div className="huddle">
        <div className="huddle-people">
          {huddle.participants.map((id) => {
            const me = id === snap.me;
            const peer = peerOf(id);
            const muted = me ? !!inCall?.muted : !!peer?.muted;
            const speaking = !muted && (me ? (inCall?.level ?? 0) > SPEAKING : (peer?.level ?? 0) > SPEAKING);
            const connecting = !!inCall && !me && peer?.state !== 'connected';
            const status = connecting ? 'connecting' : muted ? 'muted' : speaking ? 'speaking' : '';
            return (
              <span key={id} className={`huddle-avatar ${speaking ? 'speaking' : ''} ${connecting ? 'connecting' : ''}`} title={`${name(id)}${status ? ` · ${status}` : ''} (right-click for options)`} aria-label={`${me ? 'You' : name(id)}${status ? `, ${status}` : ''}`} {...menuTriggers(id, setMenuAt)}>
                <Avatar user={snap.users[id]} size={30} />
                {muted && <i className="huddle-muted" aria-label="muted"><Icon n="micOff" size={14} /></i>}
              </span>
            );
          })}
          <span>Huddle in <strong>{label}</strong> · {huddle.participants.length} here</span>
        </div>
        {inCall ? (
          <div className="huddle-controls">
            <span className="meter"><i style={{ transform: `scaleX(${inCall.muted ? 0 : Math.min(inCall.level * 8, 1)})` }} /></span>
            <CallButtons calls={calls} view={inCall} buttons={buttons} />
          </div>
        ) : (
          <button className="send-btn" disabled={full} onClick={() => send({ t: 'huddle', channelId, action: 'join' })}>
            {full ? `Full (${MAX_HUDDLE} max)` : elsewhere ? 'Join from this tab' : 'Join huddle'}
          </button>
        )}
        {elsewhere && <p className="call-note">You’re in this huddle in another tab or on another device. One account can be in it once, so joining here moves you.</p>}
        {inCall && <CallNotes calls={calls} view={inCall} error={buttons.error} nameOf={name} />}
      </div>
      {menuAt && <HuddleMenu at={menuAt} channelId={channelId} onClose={() => setMenuAt(null)} />}
    </div>
  );
}

type Shown = { key: string; stream: MediaStream; label: string; mine?: boolean };

// The pictures of a call, YouTube/Discord style: big and centred while you watch, or a small floating
// player that stays up (and can be dragged) while you carry on in other channels. A shared screen takes
// the stage with the people under it; without one, the people fill it.
export function CallOverlay() {
  const { snap, calls } = useRelayCtx();
  const view = useCallView(calls);
  const buttons = useCallButtons(calls);
  const [mode, setMode] = useState<'max' | 'mini'>('max');
  const [pick, setPick] = useState('');
  const [menuAt, setMenuAt] = useState<MenuAt | null>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const drag = useRef<{ dx: number; dy: number; moved: boolean } | null>(null);
  const name = (userId: string) => snap.users[userId]?.name ?? 'Someone';

  const screens: Shown[] = view
    ? [
        ...view.peers.filter((p) => p.screen).map((p) => ({ key: p.id, stream: p.screen!, label: `${name(p.userId)}’s screen` })),
        ...(view.screen ? [{ key: 'me', stream: view.screen, label: 'You’re sharing', mine: true }] : []),
      ]
    : [];
  const faces = view ? view.peers.filter((p) => p.camera).length + (view.camera ? 1 : 0) : 0;
  const count = screens.length + faces;
  const current = screens.find((s) => s.key === pick) ?? screens[0];

  // A picture appearing after none were up opens big again.
  const had = useRef(0);
  useEffect(() => {
    if (had.current === 0 && count > 0) setMode('max');
    had.current = count;
  }, [count]);

  const big = mode === 'max' && count > 0;
  useEffect(() => {
    if (!big) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMode('mini'); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [big]);

  if (!view || count === 0) return null;

  const people = [
    ...view.peers.map((p) => ({ key: p.id, userId: p.userId, stream: p.camera, label: name(p.userId), muted: p.muted, speaking: !p.muted && p.level > SPEAKING, mine: false, status: p.state === 'connected' ? '' : 'connecting' })),
    { key: 'me', userId: snap.me, stream: view.camera, label: 'You', muted: view.muted, speaking: !view.muted && view.level > SPEAKING, mine: true, status: '' },
  ];

  if (mode === 'max') {
    return (
      <div className="screen-max" role="dialog" aria-label="Video call" onClick={(e) => { if (e.target === e.currentTarget) setMode('mini'); }}>
        <div className="screen-max-card">
          <div className="screen-max-top">
            <strong>{current ? <><Icon n="monitor" /> {current.label}</> : <><Icon n="video" /> {channelLabel(snap.channels[view.channelId ?? ''], snap.users, snap.me)}</>}</strong>
            <button className="icon-btn" title="Minimize (Esc)" aria-label="Minimize" onClick={() => setMode('mini')}><Icon n="minimize" /></button>
          </div>
          {current && <ScreenTile key={current.key} stream={current.stream} label={current.label} mine={current.mine} />}
          <div className={current ? 'call-strip' : 'call-grid'}>
            {people.filter((p) => !current || p.stream).map(({ key, ...p }) => <PersonTile key={key} {...p} onMenu={setMenuAt} />)}
          </div>
          <div className="screen-max-bar">
            {screens.length > 1 && (
              <div className="screen-max-tabs">
                {screens.map((s) => (
                  <button key={s.key} className={s.key === current?.key ? 'on' : ''} onClick={() => setPick(s.key)}>{s.label}</button>
                ))}
              </div>
            )}
            <div className="huddle-controls">
              <CallButtons calls={calls} view={view} buttons={buttons} />
              <button className="ghost-btn" onClick={() => setMode('mini')}><Icon n="pip" /> Minimize</button>
            </div>
            <CallNotes calls={calls} view={view} error={buttons.error} nameOf={name} />
          </div>
        </div>
        {menuAt && view.channelId && <HuddleMenu at={menuAt} channelId={view.channelId} onClose={() => setMenuAt(null)} />}
      </div>
    );
  }

  // Small: the screen, else whoever is speaking with a camera on, else the first camera.
  const on = people.filter((p) => p.stream);
  const { key: _key, ...face } = on.find((p) => p.speaking && !p.mine) ?? on[0] ?? people[0];
  const style = pos ? { left: pos.x, top: pos.y, right: 'auto', bottom: 'auto' } : undefined;
  const onDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    const r = e.currentTarget.getBoundingClientRect();
    drag.current = { dx: e.clientX - r.left, dy: e.clientY - r.top, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    d.moved = true;
    const r = e.currentTarget.getBoundingClientRect();
    const x = Math.min(Math.max(0, e.clientX - d.dx), window.innerWidth - r.width);
    const y = Math.min(Math.max(0, e.clientY - d.dy), window.innerHeight - r.height);
    setPos({ x, y });
  };
  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    if (d && !d.moved) setMode('max');
  };

  return (
    <div className="screen-mini" style={style} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} aria-label="Video call, minimized">
      {current ? <ScreenTile key={current.key} stream={current.stream} label={current.label} mine={current.mine} /> : <PersonTile {...face} />}
      <div className="screen-mini-actions">
        <button className="icon-btn" title={view.muted ? 'Unmute' : 'Mute'} aria-label={view.muted ? 'Unmute' : 'Mute'} onClick={() => calls.setMuted(!view.muted)}><Icon n={view.muted ? 'micOff' : 'mic'} /></button>
        <button className="icon-btn" title="Expand" aria-label="Expand" onClick={() => setMode('max')}><Icon n="maximize" /></button>
      </div>
    </div>
  );
}
