import { useEffect, useState, useSyncExternalStore } from 'react';
import type { ClientEvent, HuddlePeer, IceServer, RtcSignal, ServerEvent } from './types.ts';
import { DEFAULT_VOICE, clampVolume, playback, readVoices, writeVoices, type LocalVoice } from './huddleVolume.ts';
import { toast } from './dialogs.ts';
import { personal } from './personal.ts';

// Huddle media is a WebRTC mesh: each tab in a huddle holds one RTCPeerConnection per other tab, sends
// its microphone, camera and screen on each, and plays what comes back. The server only relays the
// offers, answers and ICE candidates between tabs in the same huddle.
//
// Every connection has the same four lanes, in this order. They are set up once, by the first offer.
// Turning something on or off only swaps the track in its lane, so nothing has to be negotiated again
// and two people pressing buttons at the same moment can't get in each other's way.
const LANES = ['audio', 'video', 'video', 'audio'] as const;
const MIC = 0;
const CAMERA = 1;
const SCREEN = 2;
const SCREEN_SOUND = 3;

// Enough for a clear face. Everyone uploads their camera once per other person.
const CAMERA_BITS = 900_000;
const SCREEN_BITS = 3_000_000;

// A connection that is not up after this long is reported, and tried again every RETRY_MS.
const TROUBLE_MS = 12_000;
const RETRY_MS = 8_000;
// How long a call waits for the server to come back before it ends.
const REJOIN_MS = 60_000;

const isRelay = (s: RTCIceServer) => [s.urls].flat().some((u) => u.startsWith('turn'));

// STUN lets each browser learn its public address. Browsers behind strict networks (most mobile
// networks, some offices) can't reach each other directly and need a TURN relay. The server sends one
// when it is set up there (see server/ice.ts); VITE_TURN_* can add one at build time.
export function iceServers(fromServer: IceServer[] = []): RTCIceServer[] {
  const servers: RTCIceServer[] = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }];
  const { VITE_TURN_URL, VITE_TURN_USERNAME, VITE_TURN_CREDENTIAL } = import.meta.env ?? {};
  if (VITE_TURN_URL) servers.push({ urls: VITE_TURN_URL.split(',').map((u) => u.trim()), username: VITE_TURN_USERNAME, credential: VITE_TURN_CREDENTIAL });
  return [...servers, ...fromServer];
}

// Audio level (0 to 1) above which someone counts as speaking.
export const SPEAKING = 0.02;

interface Peer {
  id: string;
  userId: string;
  pc: RTCPeerConnection;
  // One side of each pair makes the first offer. Later offers (to find a new network path) can come from
  // both: on a collision the polite side yields and the other ignores.
  polite: boolean;
  makingOffer: boolean;
  ignoreOffer: boolean;
  // Signals are applied one at a time, in order.
  queue: Promise<void>;
  lanes: RTCRtpTransceiver[];
  voice: HTMLAudioElement;
  sound: HTMLAudioElement;
  // Set while this listener has the person above 100%: their voice then plays through a gain node.
  boost?: { stream: MediaStream; source: MediaStreamAudioSourceNode; gain: GainNode };
  cameraIn: MediaStream | null;
  screenIn: MediaStream | null;
  muted: boolean;
  camera: boolean;
  sharing: boolean;
  level: number;
  state: RTCPeerConnectionState;
  // Since when the connection is not up, and when to try again.
  downSince: number;
  retryAt: number;
}

export interface CallPeerView {
  id: string;
  userId: string;
  muted: boolean;
  level: number;
  camera: MediaStream | null;
  screen: MediaStream | null;
  state: RTCPeerConnectionState;
  // Not connected for long enough that something is wrong.
  trouble: boolean;
}

export interface CallView {
  channelId: string | null;
  muted: boolean;
  camera: MediaStream | null;
  screen: MediaStream | null;
  micError: string;
  cameraError: string;
  // The browser wants a click before it plays sound.
  soundBlocked: boolean;
  // Whether a relay is set up, for people who can't reach each other directly.
  relay: boolean;
  level: number;
  peers: CallPeerView[];
}

const firstTrack = (s: MediaStream | null, kind: 'audio' | 'video'): MediaStreamTrack | null => s?.getTracks().find((t) => t.kind === kind) ?? null;
const stopAll = (s: MediaStream | null) => s?.getTracks().forEach((t) => { t.onended = null; t.stop(); });

const MIC_HELP: Record<string, string> = {
  NotAllowedError: 'Your browser is blocking the microphone. Allow it in the address bar, then try again.',
  NotFoundError: 'No microphone found. Plug one in, then try again.',
  NotReadableError: 'Another app is using the microphone. Close it, then try again.',
};

export class MeshCall {
  self = '';
  readonly peers = new Map<string, Peer>();
  mic: MediaStream | null = null;
  camera: MediaStream | null = null;
  screen: MediaStream | null = null;
  muted = false;
  deafened = false;
  micError = '';
  cameraError = '';
  soundBlocked = false;
  level = 0;
  private ice: RTCIceServer[] = iceServers();
  private closed = false;
  private openingCamera = false;
  private cameraLostAt = 0;
  private readonly timer: ReturnType<typeof setInterval>;
  private audioCtx?: AudioContext;
  private analyser?: AnalyserNode;
  readonly channelId: string;
  private readonly signal: (to: string, s: RtcSignal) => void;
  private readonly changed: () => void;

  constructor(channelId: string, signal: (to: string, s: RtcSignal) => void, changed: () => void) {
    this.channelId = channelId;
    this.signal = signal;
    this.changed = changed;
    this.timer = setInterval(() => this.measure(), 200);
    void this.openMic();
  }

  // Asks for the microphone. The call does not wait for the answer: until then this tab just listens.
  // The microphone picked in the device menu, or '' for the browser's default.
  inputId = personal().mic;
  // The speaker picked in the device menu, or '' for the default. Only browsers with setSinkId can switch.
  outputId = personal().speaker;

  async openMic(): Promise<void> {
    this.micError = '';
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, ...(this.inputId ? { deviceId: { exact: this.inputId } } : {}) } });
      if (this.closed) return stopAll(stream);
      stopAll(this.mic);
      this.mic = stream;
      const track = firstTrack(stream, 'audio');
      // The microphone was unplugged or taken away: use whichever is there now.
      if (track) track.onended = () => { if (!this.closed) void this.openMic(); };
      this.listenTo(stream);
      this.fillAll();
    } catch (err) {
      if (this.closed) return;
      const { name, message } = err as Error;
      // The one picked earlier isn't there any more: any other is better than none.
      if (this.inputId && (name === 'OverconstrainedError' || name === 'NotFoundError')) {
        this.inputId = '';
        return this.openMic();
      }
      stopAll(this.mic);
      this.mic = null;
      this.micError = `${MIC_HELP[name] ?? `Microphone unavailable (${message}).`} You can still listen.`;
      this.fillAll();
    }
    this.changed();
  }

  // The server's list of the other tabs in this huddle: connect to new ones, drop departed ones.
  sync(self: string, list: HuddlePeer[], ice: IceServer[] = []): void {
    // Joining again after the server was away gives this tab a new name, and everyone starts over.
    if (this.self && this.self !== self) for (const id of [...this.peers.keys()]) this.drop(id);
    this.self = self;
    const next = iceServers(ice);
    if (JSON.stringify(next) !== JSON.stringify(this.ice)) {
      // A new relay password in the middle of a call: the old one is about to end, and a connection through the
      // relay would end with it. Looking for a path again moves it over; what is on the air goes on meanwhile.
      const renewed = this.ice.some(isRelay) && next.some(isRelay);
      this.ice = next;
      for (const p of this.peers.values()) {
        p.pc.setConfiguration({ iceServers: next });
        if (p.state !== 'connected') p.retryAt = 0;
        else if (renewed) p.pc.restartIce();
      }
    }
    const ids = new Set(list.map((p) => p.id));
    for (const id of [...this.peers.keys()]) if (!ids.has(id)) this.drop(id);
    for (const info of list) if (!this.peers.has(info.id)) this.connect(info);
    this.changed();
  }

  receive(from: string, s: RtcSignal): void {
    const p = this.peers.get(from);
    if (!p) return;
    p.queue = p.queue.then(() => this.apply(p, s)).catch((err) => console.warn('huddle signal failed', err));
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    // Swapping the track out stops audio packets entirely, rather than sending silence.
    this.fillAll();
    this.broadcastState();
    this.changed();
  }

  setDeafened(deafened: boolean): void {
    this.deafened = deafened;
    for (const p of this.peers.values()) {
      this.applyVoice(p);
      p.sound.muted = deafened;
    }
  }

  setInput(deviceId: string): Promise<void> {
    this.inputId = deviceId;
    return this.openMic();
  }

  async setOutput(deviceId: string): Promise<void> {
    this.outputId = deviceId;
    for (const p of this.peers.values()) await this.route(p);
    this.changed();
  }

  private async route(p: Peer): Promise<void> {
    for (const el of [p.voice, p.sound]) {
      const sinkable = el as HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> };
      if (!sinkable.setSinkId) return;
      try { await sinkable.setSinkId(this.outputId); } catch (err) { console.warn('huddle speaker switch failed', err); }
    }
  }

  // This listener's own volume and "mute for me" per person, by user id (see src/huddleVolume.ts).
  voices: Record<string, LocalVoice> = {};

  setVoices(voices: Record<string, LocalVoice>): void {
    this.voices = voices;
    for (const p of this.peers.values()) this.applyVoice(p);
  }

  private applyVoice(p: Peer): void {
    const pb = playback(this.voices[p.userId] ?? DEFAULT_VOICE, this.deafened);
    p.voice.volume = pb.elementVolume;
    p.voice.muted = pb.elementMuted;
    const stream = p.voice.srcObject instanceof MediaStream ? p.voice.srcObject : null;
    if (pb.gain === null || !stream) {
      this.unboost(p);
      return;
    }
    try {
      this.audioCtx ??= new AudioContext();
      if (p.boost?.stream !== stream) {
        this.unboost(p);
        const source = this.audioCtx.createMediaStreamSource(stream);
        const gain = this.audioCtx.createGain();
        source.connect(gain).connect(this.audioCtx.destination);
        p.boost = { stream, source, gain };
      }
      p.boost!.gain.gain.value = pb.gain;
    } catch (err) {
      // No Web Audio here: play the person at full element volume rather than not at all.
      console.warn('huddle volume boost failed', err);
      this.unboost(p);
      p.voice.muted = false;
      p.voice.volume = 1;
    }
  }

  private unboost(p: Peer): void {
    if (!p.boost) return;
    p.boost.source.disconnect();
    p.boost.gain.disconnect();
    p.boost = undefined;
  }

  async setCamera(on: boolean): Promise<void> {
    this.cameraError = '';
    if (!on) {
      if (!this.camera) return;
      stopAll(this.camera);
      this.camera = null;
    } else {
      if (this.camera || this.openingCamera) return;
      this.openingCamera = true;
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 24, max: 30 }, facingMode: 'user', ...(personal().camera ? { deviceId: { ideal: personal().camera } } : {}) } });
        if (this.closed) return stopAll(stream);
        this.camera = stream;
        const track = firstTrack(stream, 'video');
        if (track) track.onended = () => void this.cameraLost();
      } finally {
        this.openingCamera = false;
      }
    }
    this.fillAll();
    this.broadcastState();
    this.changed();
  }

  // The camera stopped by itself (unplugged, asleep, taken by another app, or the browser's camera
  // service crashed): start it again, unless it keeps stopping.
  private async cameraLost(): Promise<void> {
    const flapping = Date.now() - this.cameraLostAt < 15_000;
    this.cameraLostAt = Date.now();
    await this.setCamera(false);
    for (const ms of flapping ? [] : [500, 1500, 3000]) {
      await new Promise((done) => setTimeout(done, ms));
      if (this.closed || this.camera) return;
      try {
        await this.setCamera(true);
        return;
      } catch (err) {
        console.warn('huddle camera did not come back yet', err);
      }
    }
    this.cameraError = 'Your camera stopped. Check that it is plugged in and that no other app uses it, then start video again.';
    this.changed();
  }

  // Must run straight from a click: browsers only open the screen picker on a user gesture.
  async share(): Promise<void> {
    if (this.screen) return;
    if (!navigator.mediaDevices?.getDisplayMedia) throw new Error('this browser can’t share a screen. Use a computer.');
    // Sound comes along when the person ticks "share audio" in the picker. Whole-computer sound would
    // play everyone's own voice back to them, so it is only offered where the browser can leave that out.
    const own = 'restrictOwnAudio' in navigator.mediaDevices.getSupportedConstraints();
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: 30 } },
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, ...(own ? { restrictOwnAudio: true } : {}) },
      systemAudio: own ? 'include' : 'exclude',
    } as DisplayMediaStreamOptions);
    if (this.closed) return stopAll(stream);
    this.screen = stream;
    const track = firstTrack(stream, 'video');
    if (track) {
      track.contentHint = 'detail';
      // The browser's own "Stop sharing" button ends the track.
      track.onended = () => this.stopShare();
    }
    this.fillAll();
    this.broadcastState();
    this.changed();
  }

  stopShare(): void {
    if (!this.screen) return;
    stopAll(this.screen);
    this.screen = null;
    this.fillAll();
    this.broadcastState();
    this.changed();
  }

  // Try the people who aren't connected again, now.
  retry(): void {
    for (const p of this.peers.values()) if (p.state !== 'connected') p.retryAt = 0;
    this.measure();
  }

  // After a click, sound the browser held back can start.
  playSound = (): void => {
    if (this.closed) return;
    this.soundBlocked = false;
    void this.audioCtx?.resume().catch(() => undefined);
    for (const p of this.peers.values()) for (const el of [p.voice, p.sound]) if (el.srcObject && el.paused) this.play(el);
    this.changed();
  };

  close(): void {
    this.closed = true;
    clearInterval(this.timer);
    for (const id of [...this.peers.keys()]) this.drop(id);
    for (const s of [this.mic, this.camera, this.screen]) stopAll(s);
    void this.audioCtx?.close().catch(() => undefined);
  }

  view(): CallView {
    const now = Date.now();
    return {
      channelId: this.channelId,
      muted: this.muted,
      camera: this.camera,
      screen: this.screen,
      micError: this.micError,
      cameraError: this.cameraError,
      soundBlocked: this.soundBlocked,
      relay: this.ice.some(isRelay),
      level: this.level,
      peers: [...this.peers.values()].map((p) => ({
        id: p.id,
        userId: p.userId,
        muted: p.muted,
        level: p.level,
        camera: p.camera ? p.cameraIn : null,
        screen: p.sharing ? p.screenIn : null,
        state: p.state,
        trouble: p.state !== 'connected' && now - p.downSince > TROUBLE_MS,
      })),
    };
  }

  // Bytes and frames per peer and lane, for checking that media actually flows (window.relayHuddle.stats()).
  async stats() {
    return Promise.all([...this.peers.values()].map(async (p) => {
      const rows = [...(await p.pc.getStats()).values()] as Record<string, unknown>[];
      const pick = (type: string) => rows.filter((r) => r.type === type).map((r) => ({
        lane: Number(r.mid), kind: r.kind, bytes: r.bytesReceived ?? r.bytesSent, packets: r.packetsReceived ?? r.packetsSent, frames: r.framesDecoded ?? r.framesEncoded,
      }));
      const pair = rows.find((r) => r.type === 'candidate-pair' && r.nominated && r.state === 'succeeded');
      const local = rows.find((r) => r.id === pair?.localCandidateId);
      return { userId: p.userId, state: p.pc.connectionState, path: local?.candidateType, inbound: pick('inbound-rtp'), outbound: pick('outbound-rtp') };
    }));
  }

  private connect(info: HuddlePeer): void {
    const pc = new RTCPeerConnection({ iceServers: this.ice, bundlePolicy: 'max-bundle' });
    const speaker = () => {
      const el = new Audio();
      el.autoplay = true;
      el.muted = this.deafened;
      return el;
    };
    const now = Date.now();
    const p: Peer = {
      ...info,
      pc,
      polite: this.self > info.id,
      makingOffer: false,
      ignoreOffer: false,
      queue: Promise.resolve(),
      lanes: [],
      voice: speaker(),
      sound: speaker(),
      cameraIn: null,
      screenIn: null,
      muted: false,
      camera: false,
      sharing: false,
      level: 0,
      state: pc.connectionState,
      downSince: now,
      retryAt: now + RETRY_MS,
    };
    this.peers.set(info.id, p);

    pc.onnegotiationneeded = async () => {
      try {
        p.makingOffer = true;
        await pc.setLocalDescription();
        this.signal(p.id, { kind: 'description', description: pc.localDescription!.toJSON() });
      } catch (err) {
        console.warn('huddle offer failed', err);
      } finally {
        p.makingOffer = false;
      }
    };
    pc.onicecandidate = ({ candidate }) => {
      if (candidate) this.signal(p.id, { kind: 'candidate', candidate: candidate.toJSON() });
    };
    pc.ontrack = ({ track, transceiver }) => {
      const lane = pc.getTransceivers().indexOf(transceiver);
      const stream = new MediaStream([track]);
      if (lane === CAMERA) p.cameraIn = stream;
      else if (lane === SCREEN) p.screenIn = stream;
      else {
        const el = lane === SCREEN_SOUND ? p.sound : p.voice;
        el.srcObject = stream;
        if (el === p.voice) this.applyVoice(p);
        if (this.outputId) void this.route(p);
        this.play(el);
      }
      this.changed();
    };
    pc.onconnectionstatechange = () => {
      const was = p.state;
      p.state = pc.connectionState;
      if (was === 'connected' && p.state !== 'connected') {
        p.downSince = Date.now();
        // A short drop-out often heals by itself.
        p.retryAt = p.state === 'failed' ? 0 : p.downSince + 4000;
      }
      // Limits set before the two agreed on a format did not stick.
      if (p.state === 'connected') {
        void this.limit(p.lanes[CAMERA]?.sender, CAMERA_BITS);
        void this.limit(p.lanes[SCREEN]?.sender, SCREEN_BITS);
      }
      this.changed();
    };

    if (!p.polite) {
      const voice = new MediaStream();
      const show = new MediaStream();
      p.lanes = LANES.map((kind, i) => pc.addTransceiver(kind, { direction: 'sendrecv', streams: [i < SCREEN ? voice : show] }));
      void this.fill(p);
    }
    this.signal(p.id, this.state());
  }

  private async apply(p: Peer, s: RtcSignal): Promise<void> {
    const { pc } = p;
    if (pc.signalingState === 'closed') return;
    if (s.kind === 'state') {
      p.muted = s.muted;
      p.sharing = s.sharing;
      p.camera = !!s.camera;
      this.changed();
      return;
    }
    if (s.kind === 'candidate') {
      try {
        await pc.addIceCandidate(s.candidate);
      } catch (err) {
        if (!p.ignoreOffer) throw err;
      }
      return;
    }
    const d = s.description;
    // An answer to an offer that was sent twice.
    if (d.type === 'answer' && pc.signalingState === 'stable') return;
    const collision = d.type === 'offer' && (p.makingOffer || pc.signalingState !== 'stable');
    p.ignoreOffer = !p.polite && collision;
    if (p.ignoreOffer) return;
    await pc.setRemoteDescription(d);
    if (d.type !== 'offer') return;
    if (!p.lanes.length) {
      const voice = new MediaStream();
      const show = new MediaStream();
      p.lanes = pc.getTransceivers().slice(0, LANES.length);
      p.lanes.forEach((t, i) => {
        t.direction = 'sendrecv';
        t.sender.setStreams?.(i < SCREEN ? voice : show);
      });
      await this.fill(p);
    }
    await pc.setLocalDescription();
    this.signal(p.id, { kind: 'description', description: pc.localDescription!.toJSON() });
  }

  // Puts what is on now into the lanes to one person.
  private async fill(p: Peer): Promise<void> {
    const tracks = [this.muted ? null : firstTrack(this.mic, 'audio'), firstTrack(this.camera, 'video'), firstTrack(this.screen, 'video'), firstTrack(this.screen, 'audio')];
    await Promise.all(p.lanes.map(async ({ sender }, i) => {
      if (sender.track === tracks[i] || p.pc.signalingState === 'closed') return;
      await sender.replaceTrack(tracks[i]);
      if (tracks[i] && (i === CAMERA || i === SCREEN)) await this.limit(sender, i === CAMERA ? CAMERA_BITS : SCREEN_BITS);
    })).catch((err) => console.warn('huddle track failed', err));
  }

  private fillAll(): void {
    for (const p of this.peers.values()) void this.fill(p);
  }

  private async limit(sender: RTCRtpSender | undefined, bits: number): Promise<void> {
    try {
      const params = sender?.getParameters();
      if (!sender || !params?.encodings?.length) return;
      params.encodings[0].maxBitrate = bits;
      await sender.setParameters(params);
    } catch { /* not negotiated yet, or not supported: the browser picks */ }
  }

  private play(el: HTMLAudioElement): void {
    el.play().catch((err: Error) => {
      if (this.closed || err.name !== 'NotAllowedError' || this.soundBlocked) return;
      this.soundBlocked = true;
      window.addEventListener('pointerdown', this.playSound, { once: true });
      window.addEventListener('keydown', this.playSound, { once: true });
      this.changed();
    });
  }

  private listenTo(stream: MediaStream): void {
    try {
      this.audioCtx ??= new AudioContext();
      this.analyser?.disconnect();
      this.analyser = this.audioCtx.createAnalyser();
      this.audioCtx.createMediaStreamSource(stream).connect(this.analyser);
    } catch (err) {
      // Only the level meter needs this.
      console.warn('huddle meter failed', err);
    }
  }

  private state(): RtcSignal {
    return { kind: 'state', muted: this.muted, sharing: !!this.screen, camera: !!this.camera };
  }

  private broadcastState(): void {
    for (const p of this.peers.values()) this.signal(p.id, this.state());
  }

  private drop(id: string): void {
    const p = this.peers.get(id);
    if (!p) return;
    p.pc.close();
    this.unboost(p);
    p.voice.srcObject = null;
    p.sound.srcObject = null;
    this.peers.delete(id);
  }

  private tryAgain(p: Peer, now: number): void {
    // The polite side leaves a little more time, so the two rarely try at the same moment.
    p.retryAt = now + RETRY_MS + (p.polite ? 3000 : 0);
    if (p.pc.remoteDescription) p.pc.restartIce();
    // The first offer got no answer: the other tab may have missed it.
    else if (p.pc.localDescription) this.signal(p.id, { kind: 'description', description: p.pc.localDescription.toJSON() });
  }

  private measure(): void {
    if (this.analyser) {
      const data = new Float32Array(this.analyser.fftSize);
      this.analyser.getFloatTimeDomainData(data);
      const rms = Math.sqrt(data.reduce((sum, v) => sum + v * v, 0) / data.length);
      this.level = this.muted ? 0 : rms;
    }
    const now = Date.now();
    for (const p of this.peers.values()) {
      p.level = p.muted ? 0 : p.lanes[MIC]?.receiver.getSynchronizationSources()[0]?.audioLevel ?? 0;
      if (p.state !== 'connected' && now >= p.retryAt) this.tryAgain(p, now);
    }
    this.changed();
  }
}

// Holds this tab's call (at most one) and lets components subscribe without re-rendering the app.
const VOICES_KEY = 'relay.huddleVoices';
const loadVoices = (): Record<string, LocalVoice> => {
  try { return readVoices(localStorage.getItem(VOICES_KEY)); } catch { return {}; }
};

export class HuddleCalls {
  call: MeshCall | null = null;
  // The microphone and sound switches. They stay as set, so someone who muted joins the next call muted.
  muted = false;
  deafened = false;
  // Per-person volume and "mute for me", kept on this device only.
  voices: Record<string, LocalVoice> = loadVoices();
  private version = 0;
  private readonly subs = new Set<() => void>();
  // Ends the call if the server does not take it back in time.
  private giveUp?: ReturnType<typeof setTimeout>;

  send: (ev: ClientEvent) => void;

  constructor(send: (ev: ClientEvent) => void) {
    this.send = send;
  }

  subscribe = (fn: () => void): (() => void) => {
    this.subs.add(fn);
    return () => void this.subs.delete(fn);
  };

  getVersion = (): number => this.version;

  private changed = (): void => {
    this.version += 1;
    this.subs.forEach((fn) => fn());
  };

  handle(ev: ServerEvent): void {
    if (ev.t === 'rtc') {
      this.call?.receive(ev.from, ev.signal);
      return;
    }
    if (ev.t === 'huddleModerated') {
      if (ev.action === 'mute') {
        this.setMuted(true);
        toast(`${ev.byName} muted you for everyone in this huddle. Unmute when you're ready to talk.`);
      } else {
        toast(`${ev.byName} disconnected you from the huddle.`);
      }
      return;
    }
    if (ev.t !== 'huddleCall') return;
    if (!ev.channelId || this.call?.channelId !== ev.channelId) this.end();
    if (!ev.channelId) return;
    clearTimeout(this.giveUp);
    if (!this.call) {
      this.call = new MeshCall(ev.channelId, (to, signal) => this.send({ t: 'rtc', to, signal }), this.changed);
      this.call.setMuted(this.muted);
      this.call.setDeafened(this.deafened);
      this.call.setVoices(this.voices);
      // Exposed for debugging: `await relayHuddle.stats()` in the console shows bytes per peer.
      (window as unknown as { relayHuddle?: MeshCall }).relayHuddle = this.call;
    }
    this.call.sync(ev.self, ev.peers, ev.ice);
  }

  // The link to the server went away or came back. A dropped tab has already left the huddle on the
  // server, so it joins again, with its microphone, camera and screen still on.
  setOnline(online: boolean): void {
    if (!this.call) return;
    clearTimeout(this.giveUp);
    this.giveUp = setTimeout(() => this.end(), online ? REJOIN_MS / 4 : REJOIN_MS);
    if (online) this.send({ t: 'huddle', channelId: this.call.channelId, action: 'join' });
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.call?.setMuted(muted);
    this.changed();
  }

  setDeafened(deafened: boolean): void {
    this.deafened = deafened;
    this.call?.setDeafened(deafened);
    this.changed();
  }

  voiceOf(userId: string): LocalVoice {
    return this.voices[userId] ?? DEFAULT_VOICE;
  }

  setVoice(userId: string, change: Partial<LocalVoice>): void {
    const next = { ...this.voiceOf(userId), ...change };
    this.voices = { ...this.voices, [userId]: { volume: clampVolume(next.volume), muted: next.muted } };
    try { localStorage.setItem(VOICES_KEY, writeVoices(this.voices)); } catch { /* storage blocked: the setting lasts until reload */ }
    this.call?.setVoices(this.voices);
    this.changed();
  }

  leave(): void {
    const channelId = this.call?.channelId;
    this.end();
    if (channelId) this.send({ t: 'huddle', channelId, action: 'leave' });
  }

  end(): void {
    clearTimeout(this.giveUp);
    if (!this.call) return;
    this.call.close();
    this.call = null;
    this.changed();
  }

  view(): CallView | null {
    return this.call?.view() ?? null;
  }
}

// `who` names the person and workspace: a call never carries over to another one.
export function useHuddleCalls(
  send: (ev: ClientEvent) => void,
  listen: (fn: (ev: ServerEvent) => void) => () => void,
  online: boolean,
  who: string,
): HuddleCalls {
  const [calls] = useState(() => new HuddleCalls(send));
  calls.send = send;
  useEffect(() => listen((ev) => calls.handle(ev)), [listen]);
  useEffect(() => calls.setOnline(online), [online]);
  useEffect(() => () => calls.end(), [who]);
  useEffect(() => {
    const bye = () => calls.end();
    window.addEventListener('pagehide', bye);
    return () => {
      window.removeEventListener('pagehide', bye);
      calls.end();
    };
  }, []);
  return calls;
}

// The two switches, without the constant updates a call view gets from the sound meters.
export function useCallSwitches(calls: HuddleCalls): { muted: boolean; deafened: boolean } {
  const muted = useSyncExternalStore(calls.subscribe, () => calls.muted);
  const deafened = useSyncExternalStore(calls.subscribe, () => calls.deafened);
  return { muted, deafened };
}

export function useCallView(calls: HuddleCalls): CallView | null {
  useSyncExternalStore(calls.subscribe, calls.getVersion);
  return calls.view();
}
