// Which microphone, speaker and camera huddles use, each with a way to try it before a call.
import { useEffect, useRef, useState } from 'react';
import { useRelayCtx } from '../../ctx.ts';
import { toast } from '../../dialogs.ts';
import { setPersonal, usePersonal } from '../../personal.ts';
import { Row } from './parts.tsx';

const stop = (s: MediaStream | null) => s?.getTracks().forEach((t) => t.stop());
const why = (e: unknown): string => ({ NotAllowedError: 'Your browser blocks it. Allow it in the browser’s settings for this site.', NotFoundError: 'None was found. Is it plugged in?', NotReadableError: 'Another app is using it.' } as Record<string, string>)[(e as Error).name] ?? (e as Error).message;
const canPickSpeaker = typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype;

export function SoundTab() {
  const { calls } = useRelayCtx();
  const p = usePersonal();
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [mic, setMic] = useState<MediaStream | null>(null);
  const [cam, setCam] = useState<MediaStream | null>(null);
  const bar = useRef<HTMLElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const supported = !!navigator.mediaDevices?.getUserMedia;
  const list = () => { if (supported) void navigator.mediaDevices.enumerateDevices().then(setDevices, () => undefined); };
  useEffect(() => {
    if (!supported) return;
    list();
    navigator.mediaDevices.addEventListener?.('devicechange', list);
    return () => navigator.mediaDevices.removeEventListener?.('devicechange', list);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Nothing keeps listening or filming once this page is left.
  useEffect(() => () => stop(mic), [mic]);
  useEffect(() => () => stop(cam), [cam]);
  useEffect(() => { if (video.current) video.current.srcObject = cam; }, [cam]);
  useEffect(() => {
    if (!mic) return;
    const ctx = new AudioContext();
    const ear = ctx.createAnalyser();
    ear.fftSize = 512;
    ctx.createMediaStreamSource(mic).connect(ear);
    const buf = new Uint8Array(ear.fftSize);
    let frame = 0;
    const look = () => {
      ear.getByteTimeDomainData(buf);
      const loud = Math.sqrt(buf.reduce((n, v) => n + ((v - 128) / 128) ** 2, 0) / buf.length);
      if (bar.current) bar.current.style.transform = `scaleX(${Math.min(1, loud * 5)})`;
      frame = requestAnimationFrame(look);
    };
    look();
    return () => { cancelAnimationFrame(frame); void ctx.close(); };
  }, [mic]);
  const open = async (kind: 'mic' | 'camera', id: string) => {
    try {
      const want = id ? { deviceId: { ideal: id } } : true;
      const s = await navigator.mediaDevices.getUserMedia(kind === 'mic' ? { audio: want } : { video: want });
      if (kind === 'mic') setMic(s); else setCam(s);
      // Their names only show once one was allowed.
      list();
    } catch (e) {
      toast(`${kind === 'mic' ? 'The microphone' : 'The camera'} can’t be used. ${why(e)}`, 'error');
    }
  };
  const ring = async () => {
    try {
      const ctx = new AudioContext();
      const out = ctx.createMediaStreamDestination();
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, ctx.currentTime);
      gain.connect(out);
      [523.25, 659.25, 783.99].forEach((f, i) => {
        const o = ctx.createOscillator();
        o.frequency.value = f;
        o.connect(gain);
        o.start(ctx.currentTime + i * 0.16);
        o.stop(ctx.currentTime + 0.9);
      });
      gain.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + 0.05);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.9);
      const el = new Audio() as HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> };
      el.srcObject = out.stream;
      if (p.speaker) await el.setSinkId?.(p.speaker).catch(() => undefined);
      await el.play();
      window.setTimeout(() => void ctx.close(), 1200);
    } catch (e) {
      toast(`The sound can’t be played. ${(e as Error).message}`, 'error');
    }
  };
  const choice = (kind: MediaDeviceKind, label: string, value: string, onPick: (id: string) => void) => {
    const all = devices.filter((d) => d.kind === kind && d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications');
    return (
      <select aria-label={label} value={all.some((d) => d.deviceId === value) ? value : ''} onChange={(e) => onPick(e.target.value)}>
        <option value="">Your device’s default</option>
        {all.map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || `${label} ${i + 1}`}</option>)}
      </select>
    );
  };
  const live = calls.call;
  const unnamed = devices.length > 0 && devices.every((d) => !d.label);
  return (
    <section className="st-page">
      <h2 className="st-title">Sound and video</h2>
      <p className="st-lead">What huddles start with. Try each one here, so you don’t have to ask “can you hear me?”.</p>
      {!supported ? <p className="st-none">This browser can’t use a microphone or camera here.</p> : (
        <>
          <div className="st-list st-devices">
            <Row icon="mic" label="Microphone" hint={mic ? 'Say something: the bar should move.' : undefined}>
              {choice('audioinput', 'Microphone', p.mic, (id) => { setPersonal({ mic: id }); if (mic) void open('mic', id); void live?.setInput(id); })}
              <button type="button" className="ghost-btn" onClick={() => (mic ? setMic(null) : void open('mic', p.mic))}>{mic ? 'Stop' : 'Test'}</button>
            </Row>
            {mic && <div className="st-level" aria-hidden><i ref={bar} /></div>}
            <Row icon="volume" label="Speaker" hint={canPickSpeaker ? undefined : 'This browser always plays through your device’s default.'}>
              {canPickSpeaker && choice('audiooutput', 'Speaker', p.speaker, (id) => { setPersonal({ speaker: id }); void live?.setOutput(id); })}
              <button type="button" className="ghost-btn" onClick={() => void ring()}>Test</button>
            </Row>
            <Row icon="video" label="Camera">
              {choice('videoinput', 'Camera', p.camera, (id) => { setPersonal({ camera: id }); if (cam) void open('camera', id); })}
              <button type="button" className="ghost-btn" onClick={() => (cam ? setCam(null) : void open('camera', p.camera))}>{cam ? 'Stop' : 'Test'}</button>
            </Row>
          </div>
          {cam && <video ref={video} className="st-camera" autoPlay muted playsInline aria-label="Your camera" />}
          <p className="st-hint st-after">{unnamed ? 'Your browser shows the names of your devices after the first test. ' : ''}Nothing you test here is recorded or sent.</p>
        </>
      )}
    </section>
  );
}
