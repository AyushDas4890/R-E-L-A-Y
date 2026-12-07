// Dates Relay already knows outside databases, shown read-only on the calendar (UI audit, calendar item 10): your
// reminders and scheduled messages, and the due dates of open pipeline items you can see. Each source's id starts
// with "relay:", so it can't be taken for a database, and it gets its own toggle in the calendar's filter.
import type { CalendarItem, Channel, Scheduled } from './types.ts';
import type { PipelineState } from './pipelines.ts';

export const SOURCES = [
  { id: 'relay:reminders', title: 'Reminders' },
  { id: 'relay:scheduled', title: 'Scheduled messages' },
  { id: 'relay:due', title: 'Pipeline due dates' },
] as const;

// A moment as the calendar's plain local value, `YYYY-MM-DDTHH:mm` in the viewer's time.
export function localStamp(ms: number): string {
  const d = new Date(ms);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`;
}

export interface SourceInput {
  scheduled: Scheduled[];
  channels: Record<string, Channel>;
  pipelines: PipelineState;
  // The bot's user id: a scheduled message to your DM with it is a reminder.
  botId: string;
}

export function sourceItems(input: SourceInput, channelName: (c: Channel) => string): CalendarItem[] {
  const out: CalendarItem[] = [];
  for (const s of input.scheduled) {
    const ch = input.channels[s.channelId];
    const reminder = !!ch && ch.kind === 'dm' && ch.members.includes(input.botId);
    const source = reminder ? SOURCES[0] : SOURCES[1];
    out.push({
      rowId: s.id,
      dbId: source.id,
      dbTitle: source.title,
      title: (reminder ? s.text.replace(/^Reminder:\s*/, '') : s.text).slice(0, 120) || 'Message',
      start: localStamp(s.at),
      prop: reminder ? 'Reminder' : ch ? `To ${channelName(ch)}` : 'Message',
      propId: 'at',
      canEdit: false,
      goTo: { channel: s.channelId },
    });
  }
  const live = new Map(input.pipelines.pipelines.filter((p) => !p.archived).map((p) => [p.id, p.name]));
  for (const i of input.pipelines.items) {
    const pipeline = live.get(i.pipelineId);
    if (!i.due || i.state === 'done' || pipeline === undefined) continue;
    out.push({ rowId: i.id, dbId: SOURCES[2].id, dbTitle: SOURCES[2].title, title: i.title, start: i.due, prop: `Due in ${pipeline}`, propId: 'due', canEdit: false, goTo: { pipelineItem: i.id } });
  }
  return out;
}
