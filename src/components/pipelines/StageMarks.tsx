// Decorative marks for "The Line" (docs/specs/2026-12-pipelines-visual.md, section 4.2). Every root is
// aria-hidden and takes no interactive props: the same information is always on screen as text. Colours come
// only from classes in pipelines.css (section A): a hue class sets --pl-ink, and data attributes pick the
// state. Data attributes are written as '' (present) or undefined (absent), because Astryx types data-* as
// string | undefined.
import { HStack } from '@astryxdesign/core/HStack';
import { StackItem } from '@astryxdesign/core/Stack';
import { Text } from '@astryxdesign/core/Text';
import { Icon as AxIcon } from '@astryxdesign/core/Icon';
import { hueClass } from './types.ts';

// A data attribute that is present ('') or absent (undefined). Astryx types data-* as string | undefined, so
// `data-x={flag || undefined}` does not type-check; write `data-x={dataFlag(flag)}`.
export const dataFlag = (v: boolean | undefined): '' | undefined => (v ? '' : undefined);
const on = dataFlag;

// The numbered stage disc: the 1-based number in a ring of the stage's hue, or a check on success green for
// Done. `mine` adds an outer halo for a stage the viewer's team works on.
export function StageDisc({ index, done, mine }: { index: number; done?: boolean; mine?: boolean }) {
  return (
    <HStack as="span" className={`pl-disc ${hueClass(done ? 'done' : index)}`} data-mine={on(mine)} hAlign="center" vAlign="center" aria-hidden>
      {done ? <AxIcon icon="check" size="xsm" /> : <Text type="inherit">{index + 1}</Text>}
    </HStack>
  );
}

// The narrow Board's segmented line: one segment per stage plus Done (index `count`). `current` is the
// segment on screen; `workAt` holds the stage indexes where the viewer's team has rows waiting.
export function StageRail({ count, current, workAt }: { count: number; current: number; workAt: ReadonlySet<number> }) {
  return (
    <HStack className="pl-rail" gap={0.5} vAlign="center" aria-hidden>
      {Array.from({ length: count + 1 }, (_, i) => (
        <StackItem
          key={i}
          as="span"
          size="fill"
          className={`pl-rail__seg ${hueClass(i === count ? 'done' : i)}`}
          data-current={on(i === current)}
          data-work={on(workAt.has(i))}
        />
      ))}
    </HStack>
  );
}

// A small line of stage dots (at most 8) ending in a green Done dot. `lit` keeps one dot at full hue and dims
// the rest (-1 dims them all); `dormant` greys every dot (archived pipelines).
export function StageMini({ count, lit, dormant }: { count: number; lit?: number; dormant?: boolean }) {
  return (
    <HStack as="span" className="pl-mini" gap={1} vAlign="center" aria-hidden data-dormant={on(dormant)}>
      {Array.from({ length: Math.min(Math.max(0, count), 8) }, (_, i) => (
        <StackItem key={i} as="span" className={`pl-dot ${hueClass(i)}`} data-dim={on(lit != null && i !== lit)} />
      ))}
      <StackItem as="span" className="pl-dot pl-hue-done" />
    </HStack>
  );
}

// The checklist meter: one segment per check, filled in the stage's ink (from the parent's hue class) once
// ticked. Nothing when there are no checks.
export function CheckMeter({ done, total }: { done: number; total: number }) {
  if (total <= 0) return null;
  return (
    <HStack className="pl-segs" gap={0.5} aria-hidden>
      {Array.from({ length: total }, (_, i) => (
        <StackItem key={i} as="span" size="fill" className="pl-seg" data-done={on(i < done)} />
      ))}
    </HStack>
  );
}

const GLYPH_X = [6, 32, 58] as const;

// The EmptyState icon: three stage discs on a line. `lit` keeps one disc at full hue and dims the others
// (-1 dims them all). tone="success" draws every disc in success green at full strength (an all-clear line);
// tone="dormant" greys the whole glyph.
export function LineGlyph({ lit = 1, tone }: { lit?: number; tone?: 'success' | 'dormant' }) {
  return (
    <svg className="pl-glyph" viewBox="0 0 64 16" aria-hidden focusable="false" data-dormant={on(tone === 'dormant')}>
      <line className="pl-glyph__line" x1="6" y1="8" x2="58" y2="8" />
      {GLYPH_X.map((cx, i) => (
        <circle
          key={cx}
          className={`pl-glyph__disc ${hueClass(tone === 'success' ? 'done' : i)}`}
          r="5"
          cx={cx}
          cy="8"
          data-dim={on(tone !== 'success' && i !== lit)}
        />
      ))}
    </svg>
  );
}
