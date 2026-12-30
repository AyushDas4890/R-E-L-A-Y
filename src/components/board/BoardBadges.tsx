// The small things that sit on a whiteboard's shapes: reactions, votes, the mark of a note that became a task, and the
// pins of comments. They keep their size on screen while the board is zoomed in, and shrink with it far out.
import { useRelayCtx } from '../../ctx.ts';
import { readSpot, type SessionOp, type SessionView } from '../../boardSession.ts';
import type { PageComment } from '../../types.ts';
import { bounds, type Shape, type ShapeKind } from '../../whiteboard.ts';
import { Avatar } from '../Avatar.tsx';
import { Svg } from './boardLook.tsx';

export const VOTED: ShapeKind[] = ['sticky', 'rect', 'ellipse', 'diamond', 'triangle', 'text', 'image', 'file', 'embed', 'mind'];

interface Props {
  page: string;
  shapes: Record<string, Shape>;
  z: number;
  session: SessionView;
  comments: PageComment[];
  canTalk: boolean;
  // While presenting, only what belongs to the show.
  quiet: boolean;
  act: (op: SessionOp) => void;
  onThread: (id: string) => void;
  onOpen: (id: string) => void;
}

const own = { onPointerDown: (e: React.PointerEvent) => e.stopPropagation(), onDoubleClick: (e: React.MouseEvent) => e.stopPropagation() };

export function BoardBadges({ page, shapes, z, session, comments, canTalk, quiet, act, onThread, onOpen }: Props) {
  const { snap } = useRelayCtx();
  const k = Math.min(1 / z, 1.6);
  const vote = session.vote?.page === page ? session.vote : undefined;
  const most = Math.max(0, ...Object.values(vote?.counts ?? {}));
  const names = (ids: string[]) => ids.map((id) => snap.users[id]?.name ?? 'Someone').join(', ');

  // Threads on one shape stand next to each other.
  const taken = new Map<string, number>();
  const pins = quiet ? [] : comments.filter((c) => !c.parent && !c.resolved && c.blockId).flatMap((c) => {
    const spot = readSpot(c.blockId);
    if (spot) return spot.page === page ? [{ c, x: spot.x, y: spot.y }] : [];
    const s = Object.hasOwn(shapes, c.blockId!) ? shapes[c.blockId!] : undefined;
    if (!s) return [];
    const n = taken.get(s.id) ?? 0;
    taken.set(s.id, n + 1);
    const b = bounds(s, shapes);
    return [{ c, x: b.x + b.w - n * 30 * k, y: b.y }];
  });

  return (
    <g className="wb-badges">
      {Object.values(shapes).map((s) => {
        const on = Object.hasOwn(session.reactions, s.id) ? Object.entries(session.reactions[s.id]) : [];
        const count = vote?.counts && Object.hasOwn(vote.counts, s.id) ? vote.counts[s.id] : 0;
        const voting = !!vote?.open && canTalk && VOTED.includes(s.kind);
        if (!on.length && !count && !voting && (!s.task || quiet)) return null;
        const b = bounds(s, shapes);
        const mine = vote?.mine.filter((id) => id === s.id).length ?? 0;
        return (
          <g key={s.id}>
            {on.length > 0 && (
              <foreignObject x={0} y={0} width={420} height={32} transform={`translate(${b.x} ${b.y + b.h - 10 * k}) scale(${k})`} className="wb-over">
                <div className="wb-reacts">
                  {on.map(([emoji, people]) => <button key={emoji} type="button" className={people.includes(snap.me) ? 'on' : ''} disabled={!canTalk} aria-pressed={people.includes(snap.me)} aria-label={`${emoji} from ${names(people)}`} title={names(people)} onClick={() => act({ op: 'react', shape: s.id, emoji })} {...own}>{emoji} {people.length}</button>)}
                </div>
              </foreignObject>
            )}
            {s.task && !quiet && (
              <foreignObject x={-92} y={0} width={96} height={30} transform={`translate(${b.x + b.w} ${b.y + b.h - 34 * k}) scale(${k})`} className="wb-over">
                <div className="wb-taskmark"><button type="button" onClick={() => onOpen(`${s.task!.db}.${s.task!.row}`)} title="Open the task" {...own}><Svg n="task" size={13} /> Task</button></div>
              </foreignObject>
            )}
            {voting && (
              <foreignObject x={-60} y={0} width={120} height={36} transform={`translate(${b.x + b.w / 2} ${b.y - 18 * k}) scale(${k})`} className="wb-over">
                <div className={`wb-voter${mine ? ' on' : ''}`} {...own}>
                  {mine > 0 && <button type="button" aria-label="Take a vote back" title="Take a vote back" onClick={() => act({ op: 'vote', do: 'take', shape: s.id })}><Svg n="minus" size={14} /></button>}
                  {mine > 0 && <b>{mine}</b>}
                  <button type="button" aria-label={`Vote for ${s.text.slice(0, 60) || 'this'}`} title="Vote for this" onClick={() => act({ op: 'vote', do: 'cast', shape: s.id })}><Svg n={mine ? 'plus' : 'vote'} size={14} /></button>
                </div>
              </foreignObject>
            )}
            {count > 0 && (
              <foreignObject x={-60} y={0} width={120} height={36} transform={`translate(${b.x + b.w / 2} ${b.y - 18 * k}) scale(${k})`} className="wb-over" pointerEvents="none">
                <div className={`wb-voter result${count === most ? ' top' : ''}`}><Svg n="vote" size={13} /><b>{count}</b></div>
              </foreignObject>
            )}
          </g>
        );
      })}
      {pins.map(({ c, x, y }) => {
        const replies = comments.filter((r) => r.parent === c.id).length;
        return (
          <foreignObject key={c.id} x={-4} y={-34} width={40} height={40} transform={`translate(${x} ${y}) scale(${k})`} className="wb-over">
            <button type="button" className="wb-pin" aria-label={`Comment by ${snap.users[c.by]?.name ?? 'someone'}: ${c.text.slice(0, 80)}`} title={c.text.replace(/@\[([\w-]+)\]/g, (_m, id: string) => `@${snap.users[id]?.name ?? 'someone'}`).slice(0, 140)} onClick={() => onThread(c.id)} {...own}>
              <Avatar user={snap.users[c.by]} size={24} />{replies > 0 && <i>{replies + 1}</i>}
            </button>
          </foreignObject>
        );
      })}
    </g>
  );
}
