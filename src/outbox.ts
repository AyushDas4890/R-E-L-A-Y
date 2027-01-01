// Changes that were sent but not confirmed. A connection can die with the last few still on their way, and the
// browser can't tell which arrived. So each change gets a number, the server confirms it, and after a reconnect
// the server says how far it got: what came after that is sent once more.
import type { BlockOp, ClientEvent } from './types.ts';

export type Numbered = ClientEvent & { n?: number };

// Asked again by the screens that need them, or only worth something at the moment itself.
const FLEETING = new Set<string>(['openMessage', 'openThread', 'peekMessage', 'threads', 'threadRead', 'auth', 'renew', 'typing', 'markRead', 'pagePresence', 'pageGet', 'pageClose', 'dbGet', 'dbClose', 'history', 'rtc', 'huddle', 'importPrefs', 'calendarFeed', 'search', 'unfurl', 'pageHistory', 'pageAccess', 'analytics', 'export', 'boardGet', 'boardClose', 'boardCursor', 'messageSearch', 'slackImport']);
// These belong to the person, not to the workspace that is open.
const ANYWHERE = new Set<string>(['homeAdd', 'homeUpdate', 'homeRemove', 'homeMove', 'createWorkspace']);

interface Waiting { n: number; place: string | null; ev: ClientEvent; lost: boolean }

export class Outbox {
  private last = 0;
  private waiting: Waiting[] = [];
  // The server has said on this connection how far it got. Until then, and with a server too old to say so,
  // nothing can be numbered.
  private counted = false;
  private readonly held = new Set<string>();

  // A new connection: whatever is unconfirmed may have been lost with the old one.
  opened(): void {
    this.counted = false;
    for (const w of this.waiting) w.lost = true;
  }

  heard(n: number): void {
    this.counted = true;
    this.waiting = this.waiting.filter((w) => w.n > n);
  }

  // What to put on the wire for a change made in `place`.
  pack(ev: ClientEvent, place: string | null): Numbered {
    if (!this.counted || FLEETING.has(ev.t)) return ev;
    const n = ++this.last;
    this.waiting.push({ n, place: ANYWHERE.has(ev.t) ? null : place, ev, lost: false });
    return { ...ev, n } as Numbered;
  }

  // Signed in again in `place`: what may have been lost there, with new numbers because later changes may have
  // been counted since. Changes made in another workspace wait until that one is open again.
  again(place: string | null): Numbered[] {
    if (!this.counted) {
      this.waiting = [];
      return [];
    }
    const due = this.waiting.filter((w) => w.lost && (w.place === null || w.place === place) && !(w.ev.t === 'blockOps' && this.held.has(w.ev.id)));
    this.waiting = this.waiting.filter((w) => !due.includes(w));
    // `keep`: the page may not be open any more, so the server itself keeps both versions of a line.
    return due.map(({ ev, place: at }) => this.pack(ev.t === 'blockOps' ? { ...ev, keep: true } : ev, at));
  }

  // An open page puts its own lost edits on top of the fresh copy, together with what was typed since.
  hold(pageId: string): void {
    this.held.add(pageId);
  }

  release(pageId: string): void {
    this.held.delete(pageId);
  }

  takeEdits(pageId: string): BlockOp[] {
    const mine = this.waiting.filter((w) => w.lost && w.ev.t === 'blockOps' && w.ev.id === pageId);
    this.waiting = this.waiting.filter((w) => !mine.includes(w));
    return mine.flatMap((w) => (w.ev.t === 'blockOps' ? w.ev.ops : []));
  }

  clear(): void {
    this.waiting = [];
  }

  get size(): number {
    return this.waiting.length;
  }
}

// This tab's own.
export const outbox = new Outbox();
export const TAB = globalThis.crypto.randomUUID();
