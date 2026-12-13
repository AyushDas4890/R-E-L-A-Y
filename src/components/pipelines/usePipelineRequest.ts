// Matching the server's answer to a pipeline request (docs/specs/2026-12-pipelines-redesign.md, section 10).
// The server sends no request id. A success shows up as a `pipelines` push (it goes through the store's
// reducer, so it is read here from the snapshot); a refusal is a plain {t:'error'} with no code (it reaches
// `listen`). So each surface that waits for an answer (an action panel, the New item dialog, set-up, Restore)
// keeps one request outstanding:
//   1. While busy, a plain {t:'error'} with no code that arrives before a push satisfying `expect` is this
//      request's refusal.
//   2. A push satisfying `expect` means ok.
//   3. Pushes that don't satisfy it are ignored.
//   4. After 10 s with neither, it is an error: "Relay didn't confirm that. Check your connection and try again."
// Use one instance per surface: every busy instance claims a plain error. A second send while one is busy
// replaces it, and the first request's answer is no longer waited for. Disable the verb button while busy.
// Don't send a request that changes nothing (the same `depends` list, an unchanged patch): the server makes no
// push for it, so it would end in the 10 s error.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useRelayCtx } from '../../ctx.ts';
import { LIMITS, type PipelineEvent, type PipelineState, type Stage } from '../../pipelines.ts';

export type RequestStatus = 'idle' | 'busy' | 'ok' | { error: string };
export type Expect = (state: PipelineState) => boolean;

export const REQUEST_TIMEOUT_MS = 10_000;
export const NO_ANSWER = "Relay didn't confirm that. Check your connection and try again.";
// Set-up's own wording for the same case (section 3.8).
export const NO_SAVE_ANSWER = "Relay didn't confirm the save. Check your connection and try again.";

// A pipeline's stages as one string: their ids in order. Set-up sends its own stage ids (the server keeps
// client ids that are unique), so the push can be matched by them.
export const stageFingerprint = (stages: Pick<Stage, 'id'>[] | undefined): string => (stages ?? []).map((s) => s.id).join('|');

// What a push has to show for each op to count as done (section 10's table). `before` is the state when it was
// sent, and `me` the sender's user id. Pass the result as `send`'s `expect`, or let `send` build it.
export function expectFor(ev: PipelineEvent, before: PipelineState, me: string): Expect {
  const id = ev.id ?? '';
  const was = before.items.find((i) => i.id === id);
  const itemNow = (s: PipelineState) => s.items.find((i) => i.id === id);
  switch (ev.op) {
    case 'handoff':
      return (s) => { const i = itemNow(s); return !!i && (!!i.handoff || i.state === 'done'); };
    case 'accept': {
      const to = was?.handoff?.to;
      return (s) => { const i = itemNow(s); return !!i && !i.handoff && (to ? i.stageId === to : i.updatedAt > (was?.updatedAt ?? 0)); };
    }
    case 'return':
    case 'withdraw':
      return (s) => { const i = itemNow(s); return !!i && !i.handoff; };
    case 'block': {
      const want = typeof ev.reason === 'string' && !!ev.reason.trim();
      return (s) => { const i = itemNow(s); return !!i && !!i.blocked === want; };
    }
    case 'move':
      return (s) => { const i = itemNow(s); return !!i && i.stageId === ev.stageId; };
    case 'check':
    case 'itemUpdate':
    case 'depends':
    case 'comment':
    case 'link':
    case 'file':
      return (s) => { const i = itemNow(s); return !!i && i.updatedAt > (was?.updatedAt ?? 0); };
    case 'item': {
      const known = new Set(before.items.map((i) => i.id));
      const title = String(ev.title ?? '').trim().slice(0, LIMITS.text);
      return (s) => s.items.some((i) => !known.has(i.id) && i.pipelineId === id && i.createdBy === me && i.title === title);
    }
    case 'create': {
      const known = new Set(before.pipelines.map((p) => p.id));
      const name = String(ev.name ?? '').trim().slice(0, 80);
      const print = stageFingerprint(ev.stages);
      return (s) => s.pipelines.some((p) => !known.has(p.id) && p.name === name && stageFingerprint(p.stages) === print);
    }
    case 'update':
      return (s) => {
        const p = s.pipelines.find((x) => x.id === id);
        if (!p) return false;
        if (ev.stages !== undefined && stageFingerprint(p.stages) !== stageFingerprint(ev.stages)) return false;
        if (typeof ev.name === 'string' && ev.name.trim() && p.name !== ev.name.trim().slice(0, 80)) return false;
        if (typeof ev.description === 'string' && p.description !== ev.description.slice(0, 500)) return false;
        return true;
      };
    case 'archive':
      return (s) => { const p = s.pipelines.find((x) => x.id === id); return !!p && !!p.archived === (ev.archived === true); };
  }
}

// The new item a confirmed `item` request made (for the New item dialog's onCreated).
export function createdItemId(ev: PipelineEvent, before: PipelineState, after: PipelineState, me: string): string | null {
  const known = new Set(before.items.map((i) => i.id));
  const title = String(ev.title ?? '').trim().slice(0, LIMITS.text);
  return after.items.find((i) => !known.has(i.id) && i.pipelineId === ev.id && i.createdBy === me && i.title === title)?.id ?? null;
}

// The new pipeline a confirmed `create` request made (for set-up's onCreated).
export function createdPipelineId(ev: PipelineEvent, before: PipelineState, after: PipelineState): string | null {
  const known = new Set(before.pipelines.map((p) => p.id));
  const name = String(ev.name ?? '').trim().slice(0, 80);
  return after.pipelines.find((p) => !known.has(p.id) && p.name === name && stageFingerprint(p.stages) === stageFingerprint(ev.stages))?.id ?? null;
}

export interface PipelineRequest {
  status: RequestStatus;
  isBusy: boolean;
  // The error text when status is {error}, else null.
  error: string | null;
  // Sends the event. Without `expect`, it is built with expectFor from the state at send time.
  send: (ev: Omit<PipelineEvent, 't'> & { t?: 'pipeline' }, expect?: Expect) => void;
  // Back to idle (after showing a confirmation or an error), dropping anything outstanding.
  reset: () => void;
  // The state when the last request was sent, and that request: for createdItemId / createdPipelineId.
  lastSent: { ev: PipelineEvent; before: PipelineState } | null;
}

interface Pending { expect: Expect; sentState: PipelineState; timer: ReturnType<typeof setTimeout> }

export function usePipelineRequest(opts: { timeoutMessage?: string } = {}): PipelineRequest {
  const { snap, send: sendRaw, listen } = useRelayCtx();
  const state = snap.pipelines;
  const [status, setStatus] = useState<RequestStatus>('idle');
  const [lastSent, setLastSent] = useState<PipelineRequest['lastSent']>(null);
  const pending = useRef<Pending | null>(null);
  // The newest state seen, for the error listener (which isn't re-created on every push).
  const latest = useRef(state);
  latest.current = state;
  const timeoutMessage = opts.timeoutMessage ?? NO_ANSWER;

  const settle = useCallback((next: RequestStatus) => {
    if (pending.current) clearTimeout(pending.current.timer);
    pending.current = null;
    setStatus(next);
  }, []);

  // A push: done when it is a new state that shows what was asked for. The state at send time never counts,
  // so a request that changes nothing (blocking something already blocked) waits for its push or refusal.
  useEffect(() => {
    const p = pending.current;
    if (p && state !== p.sentState && p.expect(state)) settle('ok');
  }, [state, settle]);

  // A plain refusal while busy is this request's, unless a push already showed it worked.
  useEffect(() => listen((ev) => {
    if (ev.t !== 'error' || ev.code) return;
    const p = pending.current;
    if (!p) return;
    if (latest.current !== p.sentState && p.expect(latest.current)) return settle('ok');
    settle({ error: ev.message });
  }), [listen, settle]);

  // Nothing outstanding survives the surface.
  useEffect(() => () => { if (pending.current) clearTimeout(pending.current.timer); pending.current = null; }, []);

  const send = useCallback<PipelineRequest['send']>((partial, expect) => {
    const ev: PipelineEvent = { ...partial, t: 'pipeline' };
    if (pending.current) clearTimeout(pending.current.timer);
    const before = latest.current;
    const timer = setTimeout(() => { if (pending.current?.timer === timer) settle({ error: timeoutMessage }); }, REQUEST_TIMEOUT_MS);
    pending.current = { expect: expect ?? expectFor(ev, before, snap.me), sentState: before, timer };
    setLastSent({ ev, before });
    setStatus('busy');
    sendRaw(ev);
  }, [sendRaw, settle, snap.me, timeoutMessage]);

  const reset = useCallback(() => settle('idle'), [settle]);

  return { status, isBusy: status === 'busy', error: typeof status === 'object' ? status.error : null, send, reset, lastSent };
}
