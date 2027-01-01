// When and how Relay may interrupt: a pause for now, the ways it can reach you, and how loud each channel is.
import { clockOptions } from '../../personal.ts';
import { useEffect, useState } from 'react';
import { useRelayCtx } from '../../ctx.ts';
import { toast } from '../../dialogs.ts';
import { dndPresets, useChannelLevels, useDnd, type ChannelLevel } from '../../notify.ts';
import { currentSubscription, disablePush, enablePush, pushKey, pushSupported } from '../../pushClient.ts';
import type { QuietHours } from '../../quiet.ts';
import { Icon, type IconName } from '../Icon.tsx';

const LEVELS: [ChannelLevel, string][] = [['all', 'Everything'], ['mentions', 'Mentions'], ['mute', 'Nothing']];
const FEW = 6;
const when = (ts: number) => new Date(ts).toLocaleString([], { weekday: 'short', ...clockOptions() });

function Way({ icon, label, hint, children }: { icon: IconName; label: string; hint: string; children?: React.ReactNode }) {
  return <div className="st-way"><span className="st-way-icon"><Icon n={icon} size={18} /></span><div><b>{label}</b><small>{hint}</small></div>{children}</div>;
}

export function NotificationsTab() {
  const { snap, send } = useRelayCtx();
  const dnd = useDnd(snap, send);
  const levels = useChannelLevels(snap, send);
  const [all, setAll] = useState(false);
  const supported = 'Notification' in window;
  const [permission, setPermission] = useState(supported ? Notification.permission : 'denied');
  const channels = Object.values(snap.channels).filter((c) => c.kind !== 'dm' && !c.archived && c.members.includes(snap.me)).sort((a, b) => a.name.localeCompare(b.name));
  const test = () => {
    try {
      const n = new Notification('Relay', { body: 'This is what an alert looks like.' });
      n.onclick = () => { window.focus(); n.close(); };
    } catch {
      toast('This browser only shows alerts while Relay is closed.');
    }
  };
  return (
    <section className="st-page">
      <h2 className="st-title">Notifications</h2>
      <p className="st-lead">Relay alerts you about direct messages, mentions and threads you follow. You decide the rest.</p>

      <div className={`st-pause ${dnd.active ? 'on' : ''}`}>
        <span className="st-pause-icon"><Icon n={dnd.active ? 'bellOff' : 'bell'} size={24} /></span>
        <div>
          <h3>{dnd.paused ? `Quiet until ${when(dnd.until)}` : dnd.quiet ? 'Your quiet hours are on' : 'Need some quiet?'}</h3>
          <p>{dnd.paused ? 'No alerts until then. Messages still arrive.' : dnd.quiet ? 'No alerts until they end. Messages still arrive.' : 'Pause every alert for a while. Messages still arrive.'}</p>
        </div>
        <div className="st-row">
          {dnd.paused ? <button type="button" className="send-btn" onClick={() => dnd.setUntil(0)}>Turn alerts back on</button>
            : dndPresets().map((p) => <button key={p.label} type="button" className="ghost-btn" onClick={() => dnd.setUntil(p.until)}>{p.label}</button>)}
        </div>
      </div>

      <QuietHoursRow />

      <h3 className="st-h">How it reaches you</h3>
      <div className="st-list">
        {supported && (
          <Way icon="monitor" label="On this screen" hint={permission === 'granted' ? 'Alerts pop up while Relay is open in a tab.' : permission === 'denied' ? 'Your browser blocks alerts from Relay. Allow them in the browser’s settings for this site.' : 'Your browser hasn’t been asked yet.'}>
            {permission === 'granted' && <button type="button" className="ghost-btn" onClick={test}>Try one</button>}
            {permission === 'default' && <button type="button" className="send-btn" onClick={() => void Notification.requestPermission().then(setPermission)}>Turn on</button>}
          </Way>
        )}
        <PushWay />
        <Way icon="inbox" label="Email" hint="About mentions and direct messages, when you are away from Relay.">
          <input type="checkbox" role="switch" className="st-switch" aria-label="Email" checked={snap.prefs?.email !== false} onChange={(e) => send({ t: 'setEmail', on: e.target.checked })} />
        </Way>
      </div>

      {channels.length > 0 && (
        <>
          <h3 className="st-h">Channel by channel</h3>
          <div className="st-list">
            {(all ? channels : channels.slice(0, FEW)).map((c) => (
              <div key={c.id} className="st-channel">
                <span><Icon n={c.kind === 'private' ? 'lock' : 'hash'} size={14} /> {c.name}</span>
                <div className="segmented" role="radiogroup" aria-label={`Alerts from ${c.name}`}>
                  {LEVELS.map(([id, label]) => <button key={id} type="button" role="radio" aria-checked={levels.levelOf(c.id) === id} className={levels.levelOf(c.id) === id ? 'on' : ''} onClick={() => levels.setLevel(c.id, id)}>{label}</button>)}
                </div>
              </div>
            ))}
          </div>
          {channels.length > FEW && <button type="button" className="ghost-btn st-more" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${channels.length} channels`}</button>}
        </>
      )}
    </section>
  );
}

// The same quiet stretch every day, on the clock of wherever this was set.
const EVENINGS: QuietHours = { from: '20:00', to: '08:00', weekends: false, tz: 'UTC' };
function QuietHoursRow() {
  const { snap, send } = useRelayCtx();
  const quiet = snap.prefs?.quiet;
  const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const set = (patch: Partial<QuietHours>) => {
    const next = { ...(quiet ?? EVENINGS), tz: here, ...patch };
    // A cleared time field sends nothing, and the same time twice would mean never or always.
    if (next.from && next.to && next.from !== next.to) send({ t: 'setQuiet', quiet: next });
  };
  return (
    <>
      <h3 className="st-h">Quiet hours</h3>
      <div className="st-list">
        <Way icon="moon" label="Every day at the same time" hint={quiet ? `No alerts from ${quiet.from} to ${quiet.to}${quiet.weekends ? ', and none on weekends' : ''}. Emails wait until they end.` : 'Alerts stop in the evening and start again in the morning.'}>
          <input type="checkbox" role="switch" className="st-switch" aria-label="Quiet hours" checked={!!quiet} onChange={(e) => (e.target.checked ? set({}) : send({ t: 'setQuiet', quiet: null }))} />
        </Way>
        {quiet && (
          <div className="st-quiet">
            <label>From <input type="time" value={quiet.from} onChange={(e) => set({ from: e.target.value })} /></label>
            <label>to <input type="time" value={quiet.to} onChange={(e) => set({ to: e.target.value })} /></label>
            <label className="check"><input type="checkbox" checked={quiet.weekends} onChange={(e) => set({ weekends: e.target.checked })} /> All day on Saturday and Sunday</label>
            {quiet.tz !== here && <button type="button" className="link-btn" onClick={() => set({})}>These are {quiet.tz.replace(/_/g, ' ')} times. Use {here.replace(/_/g, ' ')}</button>}
          </div>
        )}
      </div>
    </>
  );
}

// Notifications on this phone or computer while Relay is closed (server/push.ts). Shown only when the server
// has push turned on and the browser supports it.
function PushWay() {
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
    <Way icon="zap" label="When Relay is closed" hint={state === 'denied' ? 'Your browser blocks alerts from Relay. Allow them in its settings for this site, then turn this on.' : 'On this phone or computer. On a phone, add Relay to your home screen first.'}>
      <input type="checkbox" role="switch" className="st-switch" aria-label="When Relay is closed" checked={state === 'on'} disabled={state === 'denied'} onChange={(e) => void toggle(e.target.checked)} />
    </Way>
  );
}
