// What a view needs before a layout can show anything: a property to group a board by, a date for a calendar or
// timeline, an axis for a chart. Mirrors newView() in server/databases.ts, for a view that switches layout.
import type { Property, PropType, View, ViewLayout } from './types.ts';

const BOARDABLE: PropType[] = ['status', 'select', 'multi', 'person', 'checkbox'];
const DATED: PropType[] = ['date', 'createdTime', 'editedTime'];

export function layoutDefaults(layout: ViewLayout, view: View, props: Property[]): Partial<View> {
  const first = (types: PropType[]) => types.map((t) => props.find((p) => p.type === t)).find(Boolean)?.id;
  const has = (id: string | undefined, types?: PropType[]) => props.some((p) => p.id === id && (!types || types.includes(p.type)));
  if (layout === 'board' && !has(view.group, BOARDABLE)) return { group: first(BOARDABLE) };
  if ((layout === 'calendar' || layout === 'timeline') && !has(view.dateProp, DATED)) return { dateProp: first(DATED) };
  if (layout === 'chart' && !has(view.chart?.x)) return { chart: { kind: 'bar', fn: 'count', ...view.chart, x: first(BOARDABLE) ?? props[0]?.id ?? '' } };
  return {};
}
