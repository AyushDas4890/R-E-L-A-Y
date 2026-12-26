// Rows of things to open: an Astryx List whose rows can also be walked with the arrow keys, and the column of
// times at the end of each row.
import type { KeyboardEvent, ReactNode } from 'react';
import { List } from '@astryxdesign/core/List';
import { Text } from '@astryxdesign/core/Text';
import { agoLabel } from '../../when.ts';

// A row's own button is the invisible one Astryx puts directly inside the row. The arrows go on from the last row of
// one section to the first of the next.
const ROW = '.page-rows li > button';
function walk(e: KeyboardEvent<HTMLElement>) {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key) || !(e.target as HTMLElement).matches(ROW)) return;
  const rows = [...(e.currentTarget.closest('.page-view') ?? e.currentTarget).querySelectorAll<HTMLElement>(ROW)];
  const at = rows.indexOf(e.target as HTMLElement);
  const next = e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1 : at + (e.key === 'ArrowDown' ? 1 : -1);
  if (!rows[next]) return;
  e.preventDefault();
  rows[next].focus();
}

export function Rows({ label, children }: { label: string; children: ReactNode }) {
  return <List aria-label={label} hasDividers edge="outset" className="page-rows" onKeyDown={walk}>{children}</List>;
}

export function When({ at, text }: { at?: number; text?: string }) {
  return (
    <Text type="supporting" hasTabularNumbers className="page-when">
      {at === undefined ? text : <time dateTime={new Date(at).toISOString()} title={new Date(at).toLocaleString()}>{text ?? agoLabel(at)}</time>}
    </Text>
  );
}
