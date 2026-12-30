// The messages behind links, as the server last told them: asked for once and kept, so scrolling past doesn't ask
// again. Everything that happens to a message is noted here too, so a preview never outlives what it shows.
import type { Message, ServerEvent } from './types.ts';

const MAX = 300;
const peeked = new Map<string, Message | null>();

/** The message, null when it is gone or can't be seen, undefined when nobody asked yet. */
export const peekedMessage = (id: string): Message | null | undefined => peeked.get(id);

export function notePeeked(ev: ServerEvent): void {
  // A fresh start: another person, another workspace, or rights that changed.
  if (ev.t === 'init') peeked.clear();
  else if (ev.t === 'messagePeek') {
    if (peeked.size >= MAX) peeked.clear();
    peeked.set(ev.id, ev.message);
  } else if (ev.t === 'message') {
    if (peeked.has(ev.message.id)) peeked.set(ev.message.id, ev.message);
  } else if (ev.t === 'messageDeleted') {
    // Deleting a message takes its replies along.
    for (const [id, m] of peeked) if (id === ev.id || m?.threadId === ev.id) peeked.set(id, null);
  }
}
