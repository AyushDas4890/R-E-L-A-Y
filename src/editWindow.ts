// How long a person may edit their own message. The same rule runs on the server (which refuses late edits)
// and in the client (which hides the Edit action), so both sides agree on when the window closes.
import type { Message } from './types.ts';

export const EDIT_WINDOW_MS = 15 * 60_000;

/** When editing `m` stops being allowed, in ms since the epoch. */
export const editClosesAt = (m: Pick<Message, 'ts'>): number => m.ts + EDIT_WINDOW_MS;

/** True while the message is young enough to edit. There is no exemption for admins. */
export const canStillEdit = (m: Pick<Message, 'ts'>, now: number): boolean => now < editClosesAt(m);

/** The "(edited)" tooltip: when the last edit happened, or a plain word for messages edited before times were kept. */
export function editedTitle(m: Pick<Message, 'editedAt'>, format: (ts: number) => string): string {
  return typeof m.editedAt === 'number' ? `Edited ${format(m.editedAt)}` : 'Edited';
}
