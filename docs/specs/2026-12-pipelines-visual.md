# Relay Pipelines visual spec: "The Line"

Status: build-ready. It sits on top of the behaviour spec `docs/specs/2026-12-pipelines-redesign.md`.
- Every label, string, section order, permission and behaviour in the behaviour spec stays exactly as it is.
- This spec changes only surfaces, colour hooks, decorative marks, motion and layout, and it fixes three bugs.
- Where the two specs seem to disagree, the behaviour spec wins. Report the conflict; don't invent a resolution.

Scope:
- `src/components/PipelinesView.tsx`
- every file in `src/components/pipelines/`
- one new stylesheet, `src/components/pipelines/pipelines.css`
- one new component file, `src/components/pipelines/StageMarks.tsx`

Do not touch server code, the pure modules, `src/main.tsx` or any other stylesheet.

---

## 0. Ground truth this spec was checked against (Astryx v0.7.16 and theme-neutral, read from node_modules)

The directions were written from assumptions. These are the facts in the repo, and the spec depends on them.

**1. The app loads theme-neutral** (`src/astryx-themes.ts`). Its tokens override core:
- **Accent is monochrome.** `--color-accent` and `--color-text-accent` are near-black in light and near-white in dark. "Accent" in this spec means that monochrome ink, never blue.
- **The categorical tokens are not themed.** `--color-data-categorical-*` are defined only in core, with the same hex in light and dark. For example, purple `#6B1EFD` is about 2.3:1 on the dark card. **Do not use them.**
- **The themed hue families have no indigo or brown.** These triplets are themed: `--color-icon-{teal,purple,pink,cyan}`, `--color-border-{…}` and `--color-background-{…}`.
- **Muted is not a separate surface.** `--color-background-muted` equals `--color-background-body` in light (`#f1f1f1`) and equals `--color-background-card` in dark (`#1b1b1b`). Columns get a derived surface instead (section 3).
- **Warning is yellow.** `--color-warning` is a fixed yellow `#ffce2f`. The "Sent back" Token, however, is orange. Rails and marks therefore use the orange family (`--color-icon-orange`, `--color-border-orange`), so they match the Token.
- **Durations:** neutral sets `--duration-fast` to 125 ms, `--duration-medium` to 300 ms and `--duration-slow` to 700 ms. Core's values differ. **Use only the tokens, never ms literals.**

**2. Cascade.** `src/layers.css` puts Astryx in `@layer astryx-base, astryx-theme`. Unlayered app CSS beats every Astryx rule, including hover and selected states. So:
- `pipelines.css` stays **unlayered**;
- it avoids properties Astryx uses for interaction feedback on the same element where it can. The Item root uses `background-color` and `background-image` for hover and press, and `outline` for focus (`utils/focusOutline.stylex.js`). **Correction (review round 2):** the row rail's `box-shadow` DOES collide. ListItem paints a travelling row opaque with `box-shadow: inset 0 0 0 100vmax var(--color-background-surface)` (private `--_travelling-surface`, `privateAttributes/travelling.stylex.js`) and, in `hasDividers` lists, draws hover and press overlays over the divider with `box-shadow` (`press.stylex.js`, `overDividers`). The unlayered rail replaced all of them, so a row sliding in `animatedLayout` became see-through. `pipelines.css` section D.2 now restates each of those shadows after the rail; it depends on those private hooks.

**3. Inline styles beat the stylesheet.** `Board.tsx` sets `style={columnStyle(line)}` and `style={red}` / `style={{ color: … }}`. Any stylesheet rule for those elements silently loses. **They must be deleted** and replaced by classes and data attributes (section 4.4).

**4. ListItem DOM** (`dist/Item/Item.js`, `dist/List/ListItem.js`): `li.astryx-item.astryx-list-item.<yourClassName>` has these direct children:
- the optional start-content `span`;
- the invisible `button`, which holds the label and the description;
- the end-content `span`.

ListItem spreads `restProps` onto the `li`, so `data-*` attributes reach it. Board already relies on this for `draggable`.

**5. Stable hooks.** Astryx publishes stable classes through `themeProps`. The ones used here:
- `.astryx-item`
- `.astryx-text`
- `.astryx-step-indicator` (its `data-progress` is `completed`, `in-progress` or `not-started`)
- `.astryx-collapsible-content` (it gets `data-open` while open)

Never target the hashed `x…` StyleX classes.

**6. className support.** These all take `className` and `data-*`: Card, List, ListItem, Stack/HStack/VStack, StackItem (`npx astryx component StackItem`: `as`, `className`, `style`, `ref`, optional `children`), Text, Badge (`BadgeProps extends BaseProps`), Collapsible and Step.
- A selected Item paints `background-color: var(--color-accent-muted)` (atomic class `xgcxg3y` in astryx.css), not a box-shadow, so the inset row rail never erases the selected state.
- The direction that said "Card takes no className" was wrong.
- Drawer and Dialog content may render through Astryx's modal outlet, so drawer and dialog rules **must not depend on `.pl-root`**. They are scoped by `.pl-sheet`, a class on the first VStack inside each sheet.

**7. No motion library.** `motion` and `framer-motion` are not installed. gsap is installed but is not used here. Everything below is CSS, plus Astryx's own `useAnimatedLayout` and the Stepper's built-in fill.

**8. Helpers that exist** (`@astryxdesign/core/hooks`): `useAnimatedLayout({ containerRef })`, `useAnnounce()` and `useMediaQuery()`. List and Collapsible take an `animatedLayout` prop, and ListItem takes `itemKey`.

**9. teamNoun.** Commit 8c46a29 already moved Board, How it works and Set-up to `teamNoun()` in `types.ts`. The leftover `${stage.name} team` strings (ItemDrawer.tsx:68/343, NewItemDialog.tsx:43) are behaviour and copy, so they are **out of scope** here. They are noted for the owner in section 12.

---

## 1. The three directions, scored

Scale: 1 to 5. Higher is better on every column, so build risk 5 means safest.

| | Wow | Newcomer clarity | Fits the rest of the app | Build risk (5 = safest) | Total |
|---|---|---|---|---|---|
| **A. "The Line"**: stage-hued, arrow-notched track; state rails; calm rows | 3.5 | **4.5** | **4.5** | 3 | **15.5** |
| **B. "Flow Line"**: transit map, stations, cars, signal shapes, run-once markers | 4 | 3.5 | 3 | 2 | 12.5 |
| **C. "Baton"**: index-card tiles, baton chips, decks, tilt, springs | **4.5** | 3.5 | 2.5 | 2.5 | 13 |

### Why

**A. The Line**

For:
- One idea, "a pipeline is a line of teams", drawn once and repeated. That is exactly the model sentence newcomers are taught.
- It keeps Astryx rows, which AGENTS.md requires ("Dense data = rows, not Card-wrapped lists").
- Its motion only explains a change.

Against:
- It uses the untheming `--color-data-categorical-*` tokens, so it fails dark mode.
- Its ticket squeeze-fix nests a List inside an `li`, which loses `animatedLayout` and List semantics.
- It wrongly says Card takes no className.
- It imports the stylesheet from `main.tsx`.
- It adds a clickable Turn bar, which is new UI.

**B. Flow Line**

For:
- The most literal teaching picture: the arrivals bay at "the door of the team that must act", and push-diff run markers.

Against:
- A second visual vocabulary (ring, dashed ring, dot, square) for newcomers to learn on top of the Tokens.
- Its squeeze fix switches rows to `interactiveRef` delegation, which changes click and keyboard semantics next to `draggable` and the portal-click guard.
- Computed cross-column track geometry, run animations diffed from pushes, a handoff strip, and a Stepper that goes vertical above 4 stages, which contradicts the behaviour spec.
- "My station is the blue one" doesn't exist: accent is black or white here.

**C. Baton**

For:
- The most memorable and best-researched: the themed hue triplets, `muted == card` in dark, and the CSS-only reflow of `endContent`.

Against:
- It card-wraps every row with hover lift, tilt and press-squash, which clashes with the rest of the app and with AGENTS.md.
- Six SVG glyph families, view-transition morphs, and an overshoot spring.
- Its reflow selector `.pl-tile :has(> * > .pl-tray)` matches nothing against the real DOM, where the end span is a direct child of the `li`.

### Winner: A, "The Line", with grafts

| Graft | From | Why |
|---|---|---|
| Hue plumbing from the **themed** `--color-icon-*`, `--color-border-*` and `--color-background-*` triplets, as classes, not inline styles | C | The only hue source that is correct in light and dark |
| Derived column surface instead of `--color-background-muted` | C | Muted collapses into card in dark and into body in light |
| Row actions reflowed **under the text** by a container query on the row's own end slot (no DOM restructure) | C, with the selector corrected | Fixes bug 1 and keeps List, `itemKey`, `animatedLayout` and a11y |
| Dashed "arrivals bay" for To accept in Board columns | B | Makes "it waits at the door of the team that must act" visible |
| Reserved grid cell for the confirmation (both layers always rendered), announced with `useAnnounce` | A + B + C | Fixes bug 2 |
| One-shot commit ring on the status card, and the active Stepper node settling into place | C, toned down | The memorable moment, with no overshoot and no bounce |
| Checklist segment meter that fills as checks are ticked | C | Ticking a check visibly moves toward "Hand off" |

### Cut (behaviour additions or build risk)

These are not in this spec:
- the Turn bar;
- tappable rail segments;
- push-diff run markers;
- the drawer handoff strip;
- the New item live preview tile;
- tilted cards, hover lift and press squash;
- the deck and fan illustrations;
- View Transitions (set-up reorder and drawer-to-tile morph);
- haptics;
- the vertical drawer Stepper above 4 stages;
- every per-stage hue on Tokens or text.

---

## 2. The design in one paragraph

**The line.** Every stage gets a hue by its position: teal, purple, pink, repeating; Done is always success green. That hue appears only in small marks, never on text, Tokens or large surfaces:
- a 4-step arrow-notched segment across the top of each Board column (side by side they read as one directional line ending in green Done);
- the numbered stage disc;
- the narrow-board rail;
- the drawer's active Stepper ring and checklist meter;
- the How it works route discs and speed bars;
- the set-up stage cards.

**Item state.** State keeps its own fixed colours from the behaviour spec and shows as a thin inset rail on the left of each row: blue To accept, orange Sent back, red Blocked, accent Ready, green Done. A column can be scanned for blue and red before a word is read.

**Calm chrome.** Everything else stays neutral Astryx.

**Motion.** It only follows a cause, nothing loops, and everything has a reduced-motion fallback:
- tab fade-rise;
- count tick;
- arrival wash;
- drag-over wash;
- directional stage slide;
- confirmation swap;
- commit ring;
- meter fill;
- bar growth.

---

## 3. Tokens used (every one verified to exist)

Verified by grep in `node_modules/@astryxdesign/core/dist/astryx.css` and `node_modules/@astryxdesign/theme-neutral/dist/theme.css`.

| Purpose | Tokens |
|---|---|
| Surfaces | `--color-background-card`, `--color-background-body` (not used directly), `--color-text-primary` (only as a 5% tint for the column surface) |
| Hairlines and neutral marks | `--border-width`, `--color-border`, `--color-border-emphasized`, `--color-border-info` |
| Stage hues | `--color-icon-teal`, `--color-border-teal`, `--color-background-teal`; the same for `purple` and `pink`; Done uses `--color-success`, `--color-background-green` |
| State | `--color-info`, `--color-error`, `--color-success`, `--color-accent`, orange = `--color-icon-orange` and `--color-border-orange` |
| Text | `--color-text-primary`, `--color-text-error` |
| Type | `--font-family-code`, `--font-size-xs` |
| Space | `--spacing-0-5`, `--spacing-1`, `--spacing-1-5`, `--spacing-2`, `--spacing-3`, `--spacing-4`, `--spacing-5`, `--spacing-6`, `--spacing-12` |
| Radius | `--radius-full`, `--radius-element`, `--radius-container` |
| Depth | `--shadow-low` |
| Motion | `--duration-fast`, `--duration-medium`, `--duration-slow`, `--ease-standard`, `--ease-entrance`, `--ease-exit` |

**Derived variables,** defined once in `pipelines.css` and built only from the tokens above:

| Variable | Value | Light / dark result (neutral) |
|---|---|---|
| `--pl-surface` | `color-mix(in oklab, var(--color-text-primary) 5%, var(--color-background-card))` | about `#f6f6f6` / about `#252525`, distinct from card in both |
| `--pl-ink` (teal) | `color-mix(in oklab, var(--color-icon-teal) 55%, var(--color-border-teal))` | mid teal in light, light teal in dark |
| `--pl-ink` (purple, pink) | same formula with that family | mid tones that read on both card colours |
| `--pl-orange` | `color-mix(in oklab, var(--color-icon-orange) 55%, var(--color-border-orange))` | matches the orange Token family |
| `--pl-rail` | `calc(var(--spacing-0-5) * 1.5)` | a 3-unit rail with no raw px |

**Hue set: teal, purple, pink, repeating (3).**
- **Cyan is excluded.** Its mixed ink sits within a few degrees of teal and next to info blue.
- **Yellow is excluded:** it is the neutral warning colour.
- **Blue, orange, red and green are excluded:** they are state colours.

Stage numbers always appear with the hue, so stages 1 and 4 sharing teal is never ambiguous. Colour follows position, so a reorder recolours stages, like stops on a route.

**No raw values.** The only literals in the stylesheet are:
- percentages;
- unitless numbers (opacity, scale, `0`);
- `rem` in container-query conditions;
- `0s`;
- SVG viewBox units in `StageMarks.tsx`.

There is no hex, no px and no ms anywhere.

---

## 4. Per-file changes

### 4.1 `src/components/pipelines/types.ts`

Add these, pure:

```ts
export const STAGE_HUES = ['teal', 'purple', 'pink'] as const;
// "pl-hue-teal" etc. by stage position; 'done' for the Done column/state.
export const hueClass = (index: number | 'done'): string =>
  `pl-hue-${index === 'done' ? 'done' : STAGE_HUES[((index % STAGE_HUES.length) + STAGE_HUES.length) % STAGE_HUES.length]}`;
```

### 4.2 New `src/components/pipelines/StageMarks.tsx` (decorative only, every root `aria-hidden`)

The rules for this file:
- No raw `div` or `span`: use `HStack`/`StackItem` with `as="span"`, or SVG.
- Every component takes no interactive props.
- Every one is `aria-hidden`, because the same information is always present as text.

| Component | Markup | Used in |
|---|---|---|
| `StageDisc({ index, done?, mine? })` | `<HStack as="span" className={\`pl-disc ${hueClass(done ? 'done' : index)}\`} data-mine={mine \|\| undefined} hAlign="center" vAlign="center" aria-hidden>`. The children are `<Text type="inherit">{index + 1}</Text>`, or `<AxIcon icon="check" />` when done. | Board column headers (wide and narrow), How it works Step `indicator`, set-up stage cards, New item dialog |
| `StageRail({ count, current, workAt })` | `<HStack className="pl-rail" gap={0.5} vAlign="center" aria-hidden>` holding `count + 1` children `<StackItem as="span" size="fill" className={\`pl-rail__seg ${hueClass(i or 'done')}\`} data-current={i === current \|\| undefined} data-work={workAt.has(i) \|\| undefined} />`. | Narrow Board only |
| `StageMini({ count, lit?, dormant? })` | `<HStack as="span" className="pl-mini" gap={1} vAlign="center" aria-hidden data-dormant={dormant \|\| undefined}>` holding `min(count, 8)` dots (it is decorative; 8 stage dots plus Done stay under 7rem) `<StackItem as="span" className={\`pl-dot ${hueClass(i)}\`} data-dim={lit != null && i !== lit \|\| undefined} />` and a final `pl-dot pl-hue-done`. | Set-up template rows (startContent), Needs attention pipeline rows (startContent), Archived rows (startContent, `dormant`), New item dialog (`lit={0}`) |
| `CheckMeter({ done, total })` | `<HStack className="pl-segs" gap={0.5} aria-hidden>` holding `total` children `<StackItem as="span" size="fill" className="pl-seg" data-done={i < done \|\| undefined} />`. Renders nothing when `total === 0`. | Drawer checklist |
| `LineGlyph({ lit = 1, tone? })` | Inline `<svg className="pl-glyph" viewBox="0 0 64 16" aria-hidden focusable="false">`. Contents: `<line className="pl-glyph__line" x1="6" y1="8" x2="58" y2="8" />`, then three `<circle r="5" cy="8" cx={6, 32, 58}>`, each with class `pl-glyph__disc pl-hue-{teal,purple,pink}` and `data-dim` when not `lit`. `tone="success"` swaps every disc to `pl-hue-done`, and `tone="dormant"` sets `data-dormant` on the svg. No colour attributes: all colours come from classes. | The `icon` of every EmptyState in the feature |

### 4.3 `src/components/PipelinesView.tsx`

1. Add `import './pipelines/pipelines.css';` as the last import.
2. Root: `<VStack gap={4} padding={isNarrow ? 4 : 6} className="pl-root">`. Today it is `padding={6}`, which leaves only 327 of 375 px.
3. Tab content: wrap `{content}` in `<VStack key={current} className="pl-tab" gap={0}>`, so each tab switch plays the entrance once.
4. Tab Badges: add `className="pl-count"` and `key={turnCount}` / `key={attentionCount}`, so a changed count ticks.
5. Empty states:
   - `icon={<LineGlyph lit={1} />}` on "Move work between teams";
   - `icon={<LineGlyph lit={-1} tone="dormant" />}` on "No pipelines yet".
6. Nothing else: labels, landing tab logic and skeleton stay.

### 4.4 `src/components/pipelines/Board.tsx`

**Delete** `columnStyle` and the `red` style objects and both `style={line.ok ? … }` props (lines 185-192, 260-265, 292, 305, 329, 332). Every column visual moves to `pipelines.css`. Keep `COLUMN_SIZE` out of TSX: the size lives in `--pl-col-size`.

**Wide column** (`wideColumn`). The column becomes:

```tsx
<VStack key={c.stage.id} gap={3} padding={3}
  className={`pl-col ${hueClass(c.index)}`}
  data-mine={a.on(c.stage.team) || undefined}
  data-drop={line ? (line.ok ? 'ok' : 'no') : undefined}
  {...dropHandlers(c.stage.id)} ref={…unchanged…}>
```

The Done column is the same with `hueClass('done')`.

Header, row 1:

```tsx
<HStack gap={2} vAlign="center">
  <StageDisc index={c.index} mine={a.on(c.stage.team)} />
  <StackItem size="fill"><Heading level={3} maxLines={1}>{c.stage.name}</Heading></StackItem>
  {stageInfo(c.stage, c.index)}
</HStack>
```

On the Done column, use `<StageDisc index={0} done />` with the existing `Done · 42` Heading.

Header rows 2 and 3 keep the same Texts and Token as today.

Trouble line:

```tsx
<Text size="sm" className="pl-trouble">{…Links unchanged, type="inherit", no style…}</Text>
```

**Drop line, reserved slot (no shift while dragging).** While `dragging` is non-null, **every** column renders one slot under the header:

```tsx
<Text size="sm" weight="semibold" className="pl-dropline" color={line?.ok ? 'accent' : undefined}
      data-refused={line && !line.ok || undefined}>{line?.text ?? ''}</Text>
```

Moving the pointer across columns then never pushes rows down. When `dragging` is null, render nothing.

**To accept → arrivals bay.** `toAcceptRows` returns:

```tsx
<VStack gap={1} className="pl-bay">
  <Heading level={4}>{`To accept (${rows.length})`}</Heading>
  <List hasDividers density="compact" className="pl-list">…ItemRow… </List>
</VStack>
```

`endActions` stays as it is: the Accept and Send back Buttons, with `size={ctx.isNarrow ? 'md' : 'sm'}`.

**Own rows.** `<List hasDividers density="compact" className="pl-list" animatedLayout={layout}>`. Pass `itemKey={i.id}` through ItemRow (4.5).
- `layout = useAnimatedLayout({ containerRef: boardRef })`, where `boardRef` is a ref on Board's root VStack.
- Use the same `animatedLayout` on the done List.

**Narrow layout.**
1. Directly under the stage-switcher HStack, add `<StageRail count={pipeline.stages.length} current={at} workAt={stagesWithWorkForMe} />`.
   - `stagesWithWorkForMe` is the set of indexes where `a.on(stage.team)` and the column has `toAccept` or `own` rows.
2. Under the switcher, the per-stage block `<VStack gap={3}>` gets `key={isDone ? 'done' : c?.stage.id}`, `className="pl-stage"` and `data-dir={dir}`.
   - `dir` is `'next'` or `'prev'`, kept in a ref and set by Previous, Next and `pick` by comparing the new index to the old one.
3. In that block, the "Stage 2 of 4 · …" row starts with `<StageDisc index={c.index} mine={a.on(c.stage.team)} />`.
4. The narrow column has no surface of its own: the page is enough on a phone.
5. `toAcceptRows` and `ownRows` are unchanged and use the same classes.

**Board empty state.** Both EmptyStates get `icon={<LineGlyph lit={0} />}`.

**Reduced motion.**
1. `const reduced = useMediaQuery('(prefers-reduced-motion: reduce)');`
2. At line 119: `scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'nearest', inline: 'start' })`.

### 4.5 `src/components/pipelines/ItemRow.tsx` (bug 1 fix lives here)

Change `ListItem`:
- Add `className="pl-row"`.
- Add `data-state={itemState(pipeline, item, ctx.a).kind}`.
- Add `data-tone={rail}`, a new optional prop (see below).
- Add `data-fresh={isFresh || undefined}`, where `isFresh = item.state === 'active' && ctx.now - enteredStageAt(item) < 8_000`.
- Add `itemKey={item.id}`.

`label={<Text maxLines={2} weight="medium">{item.title}</Text>}`. Medium weight only: the copy is unchanged.

**endContent structure (exact; the CSS depends on it):**

```tsx
endContent={(endActions || list.length > 0) ? (
  <HStack className="pl-end" gap={2} vAlign="center">
    {endActions && <HStack className="pl-verbs" gap={2} vAlign="center">{endActions}</HStack>}
    {list.length > 0 && <MoreMenu … unchanged … />}
  </HStack>
) : undefined}
```

New optional prop `rail?: 'info' | 'orange' | 'error' | 'neutral'`:
- When set, it is written as `data-tone` and `data-state` is omitted.
- Needs attention uses it (4.9).

Everything else is unchanged: the description, tokens, menu, click guard and drag props.

### 4.6 `src/components/pipelines/YourTurn.tsx`

1. The root VStack gets `className="pl-turn"`. CSS caps it at a readable width on wide screens.
2. Section header, `Section`:

```tsx
<HStack gap={2} vAlign="center">
  <StackItem as="span" className="pl-tick" data-tone={TONE[section.id]} aria-hidden />
  <Heading level={3}>{section.title}</Heading>
  <Badge key={count} className="pl-count" label={count} />
</HStack>
```

   With `const TONE: Record<Exclude<TurnSection['id'], 'finished'>, string> = { toAccept: 'info', sentBack: 'orange', ready: 'accent', blocked: 'error', working: 'neutral', waitingOthers: 'neutral' };`. These are the real ids from `src/yourTurn.ts` lines 23-29.
   "Finished this week" stays a Collapsible with no tick.
3. Every `List` gets `className="pl-list"` and `animatedLayout={layout}`, from `useAnimatedLayout({ containerRef })` on the root VStack, so accepted rows collapse out and the rest glide.
4. Verb Buttons (Accept, Send back, Open, Hand off / Finish, Unblock, Take back): `size={ctx.isNarrow ? 'md' : 'sm'}`, which gives a 44 px-class target on phones. Labels, variants and tooltips are unchanged.
5. Empty states:
   - `icon={<LineGlyph lit={1} />}` on "Nothing needs your team right now";
   - `icon={<LineGlyph lit={-1} tone="dormant" />}` on "You're not on any stage team yet".
6. "Finished this week": its List also gets `className="pl-list"`. Rows get `data-state="done"` automatically, so they show the green rail.

### 4.7 `src/components/pipelines/ItemDrawer.tsx` (bug 2 and bug 3 fixes live here)

**Scope class.** In `ItemDrawer`, the content root `<VStack gap={5}>` inside `LayoutContent` becomes `<VStack gap={5} className="pl-sheet pl-drawer-body">`.

**Reduced motion.** `const reduced = useMediaQuery('(prefers-reduced-motion: reduce)');` in `ItemBody`, from `@astryxdesign/core/hooks`. The scroll code below uses it.

**Bug 3, drawer opens scrolled so the status card's top is clipped.**

Most likely cause, inferred from reading the code (not yet reproduced in a browser; the builder check below confirms it):
- The Drawer is keyed by `drawerShown.seq` (PipelinesView.tsx:298), so a fresh open starts at the top.
- But switching items **inside** the drawer keeps the same `LayoutContent`. This covers Needs first and Needed by rows, `switchTo`, `back`, and the `shownFor !== itemId` reset at lines 78-83.
- Its `scrollTop` survives the switch. Someone who scrolled down to "Needs first" and clicked a row gets the next item opened mid-body, with the status card clipped above.

A second path:
- A panel opened from the More actions menu after scrolling (for example "Mark blocked…" while reading History) swaps the card's contents while the card is partly above the scrollport.

Fix (all three parts):
1. `const bodyRef = useRef<HTMLDivElement>(null);` → `<LayoutContent ref={bodyRef}>`. Declare it before the early `return null`.
2. `useLayoutEffect(() => { bodyRef.current?.scrollTo({ top: 0 }); }, [current]);`. It runs on mount and on every item switch, before paint, so the user never sees the old position.
3. In `ItemBody`, keep `const statusRef = useRef<HTMLDivElement>(null)` on the status Card (`ref={statusRef}`), then:

   ```ts
   useEffect(() => {
     if (!panel) return;
     statusRef.current?.scrollIntoView({ block: 'nearest', behavior: reduced ? 'auto' : 'smooth' });
   }, [panel]);
   ```

   `.pl-status` has `scroll-margin-block-start: var(--spacing-4)`, so the card lands fully in view with breathing room.

Builder check:
- Open an item that has a "Needs first" row.
- Scroll the drawer to it and click the row.
- The new item must open with its status card fully visible.
- Then open "Mark blocked…" from History's position: the card must scroll into view.
- If the card is still clipped on first open, check `document.activeElement` right after open. If showModal focused something low in the body, add `data-autofocus` to the DrawerHeader's Rename IconButton when present. Otherwise, put `tabIndex={-1}` plus `data-autofocus` on the status Card.

**Bug 2, the 4 s confirmation vanishes and shifts the layout under the pointer.**

Replace `const [confirm, setConfirm] = useState<string | null>(null)` and its effect with:

```ts
const [confirm, setConfirm] = useState<{ text: string; seq: number } | null>(null); // last confirmation, kept
const [showing, setShowing] = useState(false);                                    // visible for CONFIRM_MS
const announce = useAnnounce();
const confirmDone = (text: string) => { setConfirm((c) => ({ text, seq: (c?.seq ?? 0) + 1 })); setShowing(true); announce(text); };
useEffect(() => { if (!showing) return; const t = setTimeout(() => setShowing(false), CONFIRM_MS); return () => clearTimeout(t); }, [showing, confirm?.seq]);
```

Then:
- `ActionPanel onDone={(line) => { confirmDone(line); onPanelChange(null); }}`.
- The Unblock success path calls `confirmDone(...)` instead of `setConfirm(...)`.
- `CONFIRM_MS` stays 4000 and the copy is unchanged.

Status card markup, replacing lines 437-459:

```tsx
<Card ref={statusRef} padding={4} elevation="low" className="pl-status" data-tone={STATUS_TONE[state.kind]}>
  {confirm && <StackItem as="span" key={confirm.seq} className="pl-commit" aria-hidden />}
  {panel ? (<ActionPanel … unchanged props, onDone as above … />) : (
    <VStack gap={3} className="pl-card-face">
      {banner}
      <HStack gap={2} vAlign="start">
        <StackItem size="fill">
          <VStack gap={1}>
            <Heading level={4} color={step.mine ? 'accent' : 'primary'}>{step.text}</Heading>
            <VStack className="pl-swap" data-showing={showing ? 'confirm' : 'state'} gap={0}>
              <HStack className="pl-swap__a" gap={1} wrap="wrap" aria-hidden={showing || undefined}>
                <StateTokens ctx={ctx} pipeline={pipeline} item={item} />
              </HStack>
              <HStack className="pl-swap__b" gap={1} vAlign="center" aria-hidden>
                <AxIcon icon="check" />  {/* the app's Astryx icon helper; success colour from CSS */}
                <Text weight="semibold">{confirm?.text ?? ''}</Text>
              </HStack>
            </VStack>
          </VStack>
        </StackItem>
        {more.length > 0 && <MoreMenu … unchanged … />}
      </HStack>
      {primary}
      {helpers.map(…unchanged…)}
      {field === 'unblock' && misc.error && <Banner … />}
    </VStack>
  )}
</Card>
```

- Both layers sit in one grid cell, and the cell is always as tall as the taller layer.
- Layer B keeps the **last** confirmation text after it fades, so neither the fade-in nor the fade-out changes the height.
- The layout changes only at the user's next action, when a panel opens or the card re-renders for a new state.
- The text is announced once through `useAnnounce`. That is why layer B is `aria-hidden`: it must not be read twice.
- `STATUS_TONE`: toAccept → `info`, sentBack → `orange`, blocked → `error`, ready → `accent`, done → `success`, otherwise → `undefined`.
- `state = itemState(pipeline, item, ctx.a)`.

The order is unchanged except that the confirmation now shares the Token row's cell. Today it is a line at the top. The behaviour spec says "the card shows a one-line confirmation for 4 s"; that still holds.

**Where it is.** Wrap the existing Stepper's VStack as `<VStack gap={2} className={\`pl-where ${hueClass(item.state === 'done' ? 'done' : at0)}\`}>`.
- The Stepper gets `indicatorPosition="on-track"` and `density="compact"`.
- Orientation, labels, descriptions and the blocked status are unchanged.
- CSS rings the active indicator in the current stage's ink and settles it in when it becomes active.

**Checklist.**
- The checklist `VStack gap={2}` gets `className={hueClass(at0)}`.
- Insert `<CheckMeter done={checksDone} total={checks.length} />` directly under the heading HStack.

**Collapsibles.** `const layout = useAnimatedLayout({ containerRef: bodyRef })`. Pass `animatedLayout={layout}` to every Collapsible in the body (Needs first, Files, Links, Comments, History, Act for…), so opening one glides the content below instead of jumping.

**Notes "Saved" text.** Keep its line reserved, so it never shifts the field under the pointer. Wrap the existing `{notesSaved && <Text …>Saved</Text>}` as `<VStack className="pl-saved" data-shown={notesSaved || undefined}><Text type="supporting" size="sm">Saved</Text></VStack>`, which is always rendered.

### 4.8 `src/components/pipelines/ActionPanel.tsx`

- The panel's root VStack gets `className="pl-panel"`: a fade-rise entrance when a panel opens.
- Send back quick picks: they are already Buttons size sm. Make sure their HStack has `wrap="wrap"`.
- The footer HStack (Cancel and verb) gets `className="pl-panel-foot"`. Under 20rem, the container query stacks both Buttons at full width.
- No copy or behaviour changes.

### 4.9 `src/components/pipelines/NeedsAttention.tsx`

1. Headline: render the same sentence as
   `<Text as="p" size="lg"><Text type="inherit" weight="semibold" className="pl-count" key={flagged}>{flagged}</Text>{` of ${active} …rest unchanged…`}</Text>`.
   The string is identical, and the first number ticks when it changes.
2. Pipeline list: each ListItem gets `startContent={<StageMini count={x.pipeline.stages.length} />}`.
3. Item List: add `className="pl-list"` and `animatedLayout={layout}`. Each ItemRow gets `rail={RAIL[row.kind]}`, with `RAIL = { blocked: 'error', overdue: 'error', stuck: 'orange', atRisk: 'orange', unowned: 'neutral', dueSoon: 'info' }`.
4. Set-up problems:
   - The List gets `className="pl-list"`.
   - Each ListItem gets `className="pl-row"` and `data-tone="error"`.
   - endContent becomes `<HStack className="pl-end"><HStack className="pl-verbs"><Button … "Fix in set-up" … /></HStack></HStack>`, so the button drops under the sentence when the list is narrow.
   - Precede the Heading with `<StackItem as="span" className="pl-tick" data-tone="error" aria-hidden />` in an HStack.
5. Empty state: `icon={<LineGlyph lit={-1} tone="success" />}`.

### 4.10 `src/components/pipelines/HowItWorks.tsx`

1. The root VStack gets `className="pl-how"`.
2. The model sentence Text: `size="lg"`, with a `pl-lead` class (max 62ch).
3. Stepper: each `Step` gets `indicator={<StageDisc index={i} />}` instead of `"number"`. The number is still visible, now in the stage's hue ring. Keep `activeStep={-1}`, the labels and the children.
4. Add a final non-Step row after the Stepper:
   `<HStack gap={2} vAlign="center" className="pl-how-done"><StageDisc index={0} done /><Text type="supporting">Done</Text></HStack>`.
   It is decorative; the sentence "…moves to Done." already exists, so give the HStack `aria-hidden`.
5. "What the buttons do": unchanged.
6. "How fast work moves": change the map to `flow.stages.map((f) => …)` with
   - `const longest = Math.max(0, ...flow.stages.map((x) => x.stay ?? 0));` computed once above the List;
   - per row: `const index = p.stages.findIndex((s) => s.id === f.stage.id);`, `const share = longest > 0 && f.stay !== null ? Math.min(1, f.stay / longest) : 0;`, `const top = longest > 0 && f.stay === longest;`.
   `StageFlow.stay` (src/pipelineView.ts:121) is the usual time on the stage, the same number `flowRow` prints as "usually N days here".

   Each ListItem's description becomes

   ```tsx
   <VStack as="span" gap={1}>
     <Text type="supporting">{flowRow(f)}</Text>
     <StackItem as="span" className={`pl-bar ${hueClass(index)}`} aria-hidden>
       <StackItem as="span" className="pl-bar__fill" data-top={top || undefined}
         style={{ '--pl-share': String(share) } as CSSProperties} />
     </StackItem>
   </VStack>
   ```

   - The custom property is data, not styling.
   - Render the bar only when `longest > 0` and `f.stay !== null`; otherwise the row is text only, as today.
   - Import `type CSSProperties` from 'react'.

### 4.11 `src/components/pipelines/PipelineSetup.tsx`

1. The Dialog's first content VStack gets `className="pl-sheet"`.
2. Template List rows: `startContent={<StageMini count={templateStages(t).length} />}`; "Start from scratch": `<StageMini count={2} lit={-1} />`. The descriptions and the why line are unchanged.
3. Stage Card: `<Card className={\`pl-stagecard ${hueClass(i)}\`}>`. Its header row's `<Text type="label">{\`Stage ${i + 1}\`}</Text>` is preceded by `<StageDisc index={i} />`.
4. Reduced motion: declare `const reduced = useMediaQuery('(prefers-reduced-motion: reduce)');`, then at line 182 use `behavior: reduced ? 'auto' : 'smooth'`.

### 4.12 `src/components/pipelines/NewItemDialog.tsx`

- The first content VStack gets `className="pl-sheet"`.
- Above the "What is it?" TextInput, add `<StageMini count={pipeline.stages.length} lit={0} />`. Only stage 1's dot is at full hue, beside the existing subtitle "It starts with Design.", so a newcomer sees where the item enters the line.

### 4.13 `src/components/pipelines/ArchivedPipelines.tsx`

- Rows get `startContent={ctx.isNarrow ? undefined : <StageMini count={p.stages.length} dormant />}`. It is hidden at narrow so the name keeps its width next to "Restore".
- The empty state gets `icon={<LineGlyph lit={-1} tone="dormant" />}`.

### 4.14 `NeedsFirst.tsx`, `usePipelineRequest.ts`

No change. NeedsFirst rows are plain ListItems; they inherit nothing from `.pl-row`.

---

## 5. `src/components/pipelines/pipelines.css` (write exactly this, then tune only values)

```css
/* Relay Pipelines visual layer, "The Line" (docs/specs/2026-12-pipelines-visual.md).
   Unlayered on purpose: it must beat Astryx's layered component styles.
   Scope: .pl-root (the page) and .pl-sheet (drawer and dialog bodies, which may render outside .pl-root).
   Tokens only: no hex, no px, no ms. */

/* ---------- 1. Shared variables ---------- */
.pl-root,
.pl-sheet {
  --pl-surface: color-mix(in oklab, var(--color-text-primary) 5%, var(--color-background-card));
  --pl-orange: color-mix(in oklab, var(--color-icon-orange) 55%, var(--color-border-orange));
  --pl-rail: calc(var(--spacing-0-5) * 1.5);
  --pl-col-size: calc(var(--spacing-12) * 6); /* 18rem, as today */
  --pl-notch: polygon(0 0, calc(100% - var(--spacing-1-5)) 0, 100% 50%, calc(100% - var(--spacing-1-5)) 100%, 0 100%);
  --pl-ink: var(--color-border-emphasized); /* default when no hue class applies */
}

/* Stage hues: by position, themed in light and dark. Never used for text. */
.pl-hue-teal   { --pl-ink: color-mix(in oklab, var(--color-icon-teal) 55%, var(--color-border-teal));     --pl-tint: var(--color-background-teal); }
.pl-hue-purple { --pl-ink: color-mix(in oklab, var(--color-icon-purple) 55%, var(--color-border-purple)); --pl-tint: var(--color-background-purple); }
.pl-hue-pink   { --pl-ink: color-mix(in oklab, var(--color-icon-pink) 55%, var(--color-border-pink));     --pl-tint: var(--color-background-pink); }
.pl-hue-done   { --pl-ink: var(--color-success); --pl-tint: var(--color-background-green); }

/* State tones: identical meaning to the behaviour spec's Token colours. */
:is(.pl-root, .pl-sheet) :is([data-tone='info'], .pl-row[data-state='toAccept'])   { --pl-state: var(--color-info); }
:is(.pl-root, .pl-sheet) :is([data-tone='orange'], .pl-row[data-state='sentBack']) { --pl-state: var(--pl-orange); }
:is(.pl-root, .pl-sheet) :is([data-tone='error'], .pl-row[data-state='blocked'])   { --pl-state: var(--color-error); }
:is(.pl-root, .pl-sheet) :is([data-tone='accent'], .pl-row[data-state='ready'])    { --pl-state: var(--color-accent); }
:is(.pl-root, .pl-sheet) :is([data-tone='success'], .pl-row[data-state='done'])    { --pl-state: var(--color-success); }
:is(.pl-root, .pl-sheet) [data-tone='neutral'] { --pl-state: var(--color-border-emphasized); }

/* ---------- 2. Frame ---------- */
.pl-tab { animation: pl-rise var(--duration-medium) var(--ease-entrance); }
.pl-count { display: inline-block; font-variant-numeric: tabular-nums; animation: pl-tick var(--duration-fast) var(--ease-entrance); }
.pl-trouble { color: var(--color-text-error); }

/* ---------- 3. Rows (shared by Board, Your turn, Needs attention) ---------- */
.pl-list { container: pl-list / inline-size; inline-size: 100%; }

.pl-row[data-state],
.pl-row[data-tone] {
  box-shadow: inset var(--pl-rail) 0 0 0 var(--pl-state, transparent);
}
.pl-row .astryx-text { overflow-wrap: anywhere; }
.pl-row[data-fresh] { animation: pl-arrive var(--duration-slow) var(--ease-exit); }

/* Bug 1: the row's verbs move to their own full-width line under the text when the list is narrow.
   DOM: li.pl-row > span(end slot) > .pl-end > .pl-verbs. Only rows that HAVE verbs reflow. */
@container pl-list (inline-size < 30rem) {
  .pl-row:has(> * > .pl-end > .pl-verbs) { flex-wrap: wrap; row-gap: var(--spacing-2); }
  .pl-row > :has(> .pl-end > .pl-verbs) { flex: 1 0 100%; margin-inline-start: 0; }
  .pl-row > * > .pl-end:has(> .pl-verbs) { flex: 1 1 auto; inline-size: 100%; }
  .pl-row .pl-verbs { flex: 1 1 auto; min-inline-size: 0; }
  .pl-row .pl-verbs > * { flex: 1 1 0; min-inline-size: 0; }
}

/* ---------- 4. Your turn ---------- */
.pl-turn { max-inline-size: calc(var(--spacing-12) * 16); } /* 48rem reading width */
.pl-tick {
  flex: none;
  inline-size: var(--spacing-1);
  block-size: var(--spacing-5);
  border-radius: var(--radius-full);
  background: var(--pl-state, var(--color-border-emphasized));
}

/* ---------- 5. Board ---------- */
.pl-col {
  position: relative;
  flex: 0 0 var(--pl-col-size);
  min-inline-size: var(--pl-col-size);
  max-inline-size: var(--pl-col-size);
  background: var(--pl-surface);
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-container);
  transition:
    background-color var(--duration-fast) var(--ease-standard),
    box-shadow var(--duration-fast) var(--ease-standard),
    opacity var(--duration-fast) var(--ease-standard);
}
/* The Line: one notched segment per column; side by side they read as one directional track. */
.pl-col::before {
  content: '';
  position: absolute;
  inset-block-start: calc(var(--border-width) * -1);
  inset-inline: var(--spacing-3);
  block-size: var(--spacing-1);
  background: var(--pl-ink);
  clip-path: var(--pl-notch);
  pointer-events: none;
}
.pl-col[data-mine] {
  background: color-mix(in oklab, var(--pl-tint) 30%, var(--pl-surface));
  border-color: color-mix(in oklab, var(--pl-ink) 45%, var(--color-border));
}
.pl-col[data-drop='ok'] {
  background: color-mix(in oklab, var(--pl-tint) 55%, var(--pl-surface));
  box-shadow: inset 0 0 0 calc(var(--border-width) * 2) var(--pl-ink);
}
.pl-col[data-drop='no'] { opacity: 0.55; }
.pl-dropline { min-block-size: var(--spacing-5); }
.pl-dropline[data-refused] { color: var(--color-text-error); }

.pl-bay {
  padding: var(--spacing-2);
  background: var(--color-background-card);
  border: var(--border-width) dashed var(--color-border-info);
  border-radius: var(--radius-element);
}

/* Stage disc: number in a ring of the stage's ink. */
.pl-disc {
  flex: none;
  inline-size: var(--spacing-6);
  block-size: var(--spacing-6);
  border-radius: var(--radius-full);
  background: color-mix(in oklab, var(--pl-ink) 16%, var(--color-background-card));
  box-shadow: inset 0 0 0 calc(var(--border-width) * 2) var(--pl-ink);
  color: var(--color-text-primary);
  font-family: var(--font-family-code);
  font-size: var(--font-size-xs);
  font-variant-numeric: tabular-nums;
  line-height: 1;
}
.pl-disc[data-mine] {
  box-shadow:
    inset 0 0 0 calc(var(--border-width) * 2) var(--pl-ink),
    0 0 0 calc(var(--border-width) * 2) color-mix(in oklab, var(--pl-ink) 35%, transparent);
}

/* Narrow board: the segmented line (decorative; the Stage selector is the control). */
.pl-rail { block-size: var(--spacing-2); }
.pl-rail__seg {
  block-size: var(--spacing-1);
  border-radius: var(--radius-full);
  background: color-mix(in oklab, var(--pl-ink) 30%, var(--color-background-card));
  transition:
    transform var(--duration-fast) var(--ease-standard),
    background-color var(--duration-fast) var(--ease-standard);
}
.pl-rail__seg[data-work] { background: color-mix(in oklab, var(--pl-ink) 60%, var(--color-background-card)); }
.pl-rail__seg[data-current] { background: var(--pl-ink); transform: scaleY(2); }

.pl-stage[data-dir='next'] { animation: pl-slide-next var(--duration-medium) var(--ease-entrance); }
.pl-stage[data-dir='prev'] { animation: pl-slide-prev var(--duration-medium) var(--ease-entrance); }

/* ---------- 6. Small marks ---------- */
.pl-mini { position: relative; flex: none; }
.pl-mini::before {
  content: '';
  position: absolute;
  inset-inline: var(--spacing-1);
  inset-block-start: 50%;
  block-size: var(--border-width);
  background: var(--color-border-emphasized);
}
.pl-dot {
  position: relative;
  flex: none;
  inline-size: var(--spacing-2);
  block-size: var(--spacing-2);
  border-radius: var(--radius-full);
  background: var(--pl-ink);
}
.pl-dot[data-dim] { background: color-mix(in oklab, var(--pl-ink) 30%, var(--color-background-card)); }
.pl-mini[data-dormant] .pl-dot { background: var(--color-border-emphasized); }

.pl-glyph { inline-size: calc(var(--spacing-12) * 2); block-size: auto; }
.pl-glyph__line { stroke: var(--color-border-emphasized); stroke-width: 2; stroke-linecap: round; }
.pl-glyph__disc { fill: var(--pl-ink); }
.pl-glyph__disc[data-dim] { fill: color-mix(in oklab, var(--pl-ink) 25%, var(--color-background-card)); }
.pl-glyph[data-dormant] .pl-glyph__disc { fill: var(--color-border-emphasized); }

/* ---------- 7. Drawer ---------- */
.pl-status {
  position: relative;
  scroll-margin-block-start: var(--spacing-4);
  box-shadow: inset var(--spacing-1) 0 0 0 var(--pl-state, transparent), var(--shadow-low);
}
.pl-commit {
  position: absolute;
  inset: 0;
  border-radius: inherit;
  pointer-events: none;
  animation: pl-commit var(--duration-slow) var(--ease-exit) forwards;
}
.pl-card-face, .pl-panel { animation: pl-rise-sm var(--duration-fast) var(--ease-entrance); }

/* Bug 2: confirmation and state tokens share one grid cell, so nothing ever shifts. */
.pl-swap { display: grid; }
.pl-swap > * {
  grid-area: 1 / 1;
  transition:
    opacity var(--duration-fast) var(--ease-standard),
    transform var(--duration-fast) var(--ease-standard),
    visibility 0s linear var(--duration-fast);
}
.pl-swap > .pl-swap__b { opacity: 0; transform: translateY(var(--spacing-1)); visibility: hidden; }
.pl-swap[data-showing='confirm'] > .pl-swap__a { opacity: 0; transform: translateY(calc(var(--spacing-1) * -1)); visibility: hidden; }
.pl-swap[data-showing='confirm'] > .pl-swap__b { opacity: 1; transform: none; visibility: visible; transition-delay: 0s; }
.pl-swap[data-showing='state'] > .pl-swap__a { transition-delay: 0s; }
.pl-swap__b .astryx-icon { color: var(--color-success); }

.pl-saved { min-block-size: var(--spacing-5); }
.pl-saved > * { opacity: 0; transition: opacity var(--duration-medium) var(--ease-standard); }
.pl-saved[data-shown] > * { opacity: 1; }

.pl-where .astryx-step-indicator[data-progress='in-progress'] {
  box-shadow: 0 0 0 calc(var(--border-width) * 3) color-mix(in oklab, var(--pl-ink) 45%, transparent);
  animation: pl-settle var(--duration-medium) var(--ease-entrance);
}

.pl-segs { block-size: var(--spacing-1); }
.pl-seg {
  block-size: 100%;
  border-radius: var(--radius-full);
  background: var(--color-border-emphasized);
  transition: background-color var(--duration-fast) var(--ease-standard);
}
.pl-seg[data-done] { background: var(--pl-ink); }

.pl-drawer-body { container: pl-sheet / inline-size; } /* drawer only: containment on a dialog body could collapse its width */
@container pl-sheet (inline-size < 20rem) {
  .pl-panel-foot { flex-wrap: wrap; }
  .pl-panel-foot > * { flex: 1 1 100%; }
}

/* ---------- 8. How it works ---------- */
.pl-lead { max-inline-size: 62ch; }
.pl-how-done { padding-inline-start: var(--spacing-1); }
.pl-bar {
  display: block;
  block-size: var(--spacing-1-5);
  border-radius: var(--radius-full);
  background: var(--pl-surface);
  overflow: hidden;
}
.pl-bar__fill {
  display: block;
  block-size: 100%;
  border-radius: inherit;
  background: color-mix(in oklab, var(--pl-ink) 60%, var(--pl-surface));
  transform: scaleX(var(--pl-share, 0));
  transform-origin: 0 50%;
}
.pl-bar__fill[data-top] { background: var(--pl-ink); }
.astryx-collapsible-content[data-open] .pl-bar__fill { animation: pl-grow var(--duration-medium) var(--ease-entrance); }

/* ---------- 9. Set-up ---------- */
.pl-stagecard { position: relative; }
.pl-stagecard::before {
  content: '';
  position: absolute;
  inset-block-start: 0;
  inset-inline: var(--spacing-4);
  block-size: var(--spacing-1);
  background: var(--pl-ink);
  clip-path: var(--pl-notch);
  pointer-events: none;
}

/* ---------- 10. Keyframes ---------- */
@keyframes pl-rise       { from { opacity: 0; transform: translateY(var(--spacing-2)); } }
@keyframes pl-rise-sm    { from { opacity: 0; transform: translateY(var(--spacing-1)); } }
@keyframes pl-tick       { from { opacity: 0; transform: translateY(40%); } }
@keyframes pl-slide-next { from { opacity: 0; transform: translateX(var(--spacing-2)); } }
@keyframes pl-slide-prev { from { opacity: 0; transform: translateX(calc(var(--spacing-2) * -1)); } }
@keyframes pl-arrive     { from { background-color: color-mix(in oklab, var(--color-info) 16%, transparent); } }
@keyframes pl-commit {
  from { box-shadow: 0 0 0 0 color-mix(in oklab, var(--color-success) 45%, transparent); opacity: 1; }
  to   { box-shadow: 0 0 0 var(--spacing-2) color-mix(in oklab, var(--color-success) 0%, transparent); opacity: 0; }
}
@keyframes pl-settle     { from { scale: 0.7; } } /* the `scale` property, so it never fights a positioning transform on the on-track indicator */
@keyframes pl-grow       { from { transform: scaleX(0); } }
@keyframes pl-fade       { from { opacity: 0; } }
@keyframes pl-fade-out   { to { opacity: 0; } }

/* ---------- 11. Reduced motion: every movement becomes a short opacity fade or nothing ---------- */
@media (prefers-reduced-motion: reduce) {
  .pl-tab, .pl-count, .pl-stage[data-dir], .pl-card-face, .pl-panel {
    animation: pl-fade var(--duration-fast) linear;
  }
  .pl-where .astryx-step-indicator[data-progress='in-progress'],
  .astryx-collapsible-content[data-open] .pl-bar__fill { animation: none; }
  .pl-rail__seg { transition-property: background-color; }
  .pl-rail__seg[data-current] { transform: none; block-size: var(--spacing-2); }
  .pl-swap > *, .pl-swap[data-showing='confirm'] > * { transform: none; }
  .pl-commit {
    animation: pl-fade-out var(--duration-medium) linear forwards;
    box-shadow: inset 0 0 0 calc(var(--border-width) * 2) color-mix(in oklab, var(--color-success) 45%, transparent);
  }
  /* Kept on purpose: .pl-row[data-fresh] (a colour fade, no movement). */
}

/* ---------- 12. Forced colours: decorative fills drop out, rails stay visible ---------- */
@media (forced-colors: active) {
  .pl-row[data-state], .pl-row[data-tone], .pl-status { box-shadow: none; border-inline-start: var(--pl-rail) solid CanvasText; }
  .pl-col::before, .pl-stagecard::before { background: CanvasText; }
  .pl-disc { box-shadow: none; border: var(--border-width) solid CanvasText; }
}
```

Notes for the builder:
- `stroke-width: 2` is in SVG user units (viewBox 64×16), not px.
- `translateY(40%)`, `scale: 0.7`, `scaleY(2)` and `opacity` are unitless or percentages.
- `.pl-swap__b .astryx-icon` relies on the Icon's stable class (`themeProps('icon')`). If `AxIcon` is not an Astryx Icon, give it the success colour through its own prop instead.

---

## 6. Motion specification

| # | Trigger | What moves | Duration / easing (tokens) | Reduced motion |
|---|---|---|---|---|
| 1 | Tab change (`.pl-tab` keyed by tab) | opacity 0→1, translateY spacing-2→0 | medium / entrance | opacity only, fast |
| 2 | Count changes (`.pl-count` keyed by value): tab Badges, Your turn Badges, Needs attention headline | opacity 0→1, translateY 40%→0 | fast / entrance | opacity only |
| 3 | Row lists change (accept, unblock, filter, push) | Astryx `animatedLayout`: inserts enter, removals collapse, moves glide | Astryx's own | Astryx honours Reduce Motion |
| 4 | Row entered its stage in the last 8 s (`data-fresh`) | background wash info 16% → none, once per mount | slow / exit | kept (colour only) |
| 5 | Drag over a column (fine pointer, wide only) | column background, inset ink ring, opacity; drop line appears in the reserved slot | fast / standard | instant colour change is fine; already only colour and opacity |
| 6 | Narrow stage switch (`.pl-stage` keyed by stage, `data-dir`) | opacity plus translateX ±spacing-2 in the direction of travel; the rail's current segment scales and recolours | medium / entrance; rail fast / standard | opacity only; rail recolours, no scale |
| 7 | Drawer panel opens or closes | card face or panel fades and rises by spacing-1 | fast / entrance | opacity only |
| 8 | Action succeeds (panel `onDone`, Unblock) | `.pl-commit` success ring expands by spacing-2 and fades; confirmation layer swaps in place | ring slow / exit; swap fast / standard | a static inset success outline fades out (no growth); swap opacity only |
| 9 | 4 s later | confirmation layer fades back to the state Tokens; height unchanged | fast / standard | opacity only |
| 10 | Stepper's active step changes, or the drawer opens | active indicator settles from scale 0.7, ringed in stage ink; Astryx fills the track | medium / entrance | no scale |
| 11 | A check is ticked | one meter segment recolours to stage ink | fast / standard | same (colour) |
| 12 | "How fast work moves" opens | bars grow scaleX 0→share from the inline start | medium / entrance | static bars |
| 13 | Notes saved | "Saved" fades in its reserved line | medium / standard | same (opacity) |

Rules:
- Only `transform`, `opacity`, `background-color` and `box-shadow` animate. Transitions always name their properties: never `all`, width, height or margins.
- No loops, pulses, shimmer, parallax, hover scale or overshoot.
- Nothing blocks input during motion.
- JS paths check reduced motion first: `useMediaQuery('(prefers-reduced-motion: reduce)')` in Board (scrollIntoView), PipelineSetup (scrollIntoView) and ItemDrawer (status card scrollIntoView).

---

## 7. Mobile (375 px) and narrow rules

Breakpoint: `ctx.isNarrow` / `useMediaQuery('(max-width: 768px)')`, as in the behaviour spec. Component-level reflow uses container queries, so it also works inside an 18rem desktop column.

**Page**
- Padding is spacing-4, which leaves 343 px of content.
- Tabs use `layout="fill"`, as today.

**Rows, everywhere (bug 1)**
- Any list narrower than 30rem moves a row's verbs onto their own line under the text, at full width, with equal-width Buttons.
- This covers every Board column at any screen size, every phone list and the drawer-width lists.
- The MoreMenu sits at the end of that verb line.
- Rows without verbs keep only the MoreMenu at the top end, so titles always get the whole text column and wrap to at most 2 lines.
- Verb Buttons are `md` at narrow.

**Your turn**
- Single column; the Teams Selector is full width, as today.

**Board**
1. The stacked toolbar, as today.
2. The switcher.
3. The rail: N+1 equal segments. 12 stages plus Done is 13 segments of about 24 px with 2-unit gaps, which fits 343 px.
4. The stage block with its disc.

There is no drag and no horizontal scroll.

**Drawer**
- Full width (`isFullWidthOnMobile`) and a vertical Stepper, as today.
- Panel footers stack under 20rem.

**Dialogs**
- Full screen, as today.

**Needs attention**
- The ToggleButtonGroup's ScrollableArea is the only sideways scroller, and the behaviour spec already has it.

**Overflow guard**
- `.pl-row .astryx-text { overflow-wrap: anywhere }` stops long URLs or words in titles from forcing a horizontal scroll.

---

## 8. Light and dark

Every colour is a token or a `color-mix()` of tokens, and theme-neutral resolves each one through `light-dark()`. There are no `:root` overrides and no theme files. The risky pairs were checked by value:

| Pair | Light | Dark |
|---|---|---|
| Column surface vs card (bay, tickets) | `~#f6f6f6` vs `#ffffff`, separated by a hairline | `~#252525` vs `#1b1b1b`, visible |
| Teal ink on card | mid teal (icon `#00463d` mixed with border `#90d7c8`) | light teal (`#81c9bb` mixed with `#4fb1a0`) |
| Disc number | `--color-text-primary` on a 16% ink tint, so primary-text contrast holds | same |
| Accent rail (Ready) | near-black | near-white |

The builder must still look at both themes, as in the checks in section 10.

---

## 9. Behaviour preservation checklist (nothing here may change)

**Strings**
- Every string in behaviour spec sections 2 and 3 renders exactly as it does today. The Needs attention headline is split into two Text nodes but reads the same.

**Tokens and copy**
- No Token colour, Token text, Badge variant or heading level changes. The one exception is Your turn row titles, which become medium weight.

**Click paths**
- Row clicks, the portal-click guard, MoreMenu contents, disabled reasons, drag rules, the Done paging, `CONFIRM_MS` (4000), the race-case copy, and the order of drawer sections are unchanged.

**Additions**
- The only additions are decorative and `aria-hidden`:
  - discs, rails, ticks, the mini line, the meter, bars and the glyph;
  - the reserved slots (drop line, confirmation cell, "Saved" line);
  - two scroll resets.

**Tests and test ids**
- No test ids or roles change. Lists stay `List`; rows stay `ListItem`.

---

## 10. Verification before shipping

1. Type check and tests: `cd C:/Users/ayush/Slack---reverse-app-gaps && npx tsc -p . --noEmit && npm test`.
2. Build and doctor: `npm run build`, then `npx astryx doctor --built dist`. If doctor flags the stylesheet import, quote this spec's exception (the user asked for exactly one stylesheet). Fix any other finding.
3. Token audit:
   ```
   grep -oE "var\(--[a-z0-9-]+" src/components/pipelines/pipelines.css | sort -u
   ```
   Every `--color-*`, `--spacing-*`, `--radius-*`, `--duration-*`, `--ease-*`, `--shadow-*`, `--font-*` and `--border-width` must appear in `node_modules/@astryxdesign/core/dist/astryx.css` or `node_modules/@astryxdesign/theme-neutral/dist/theme.css`. `--pl-*` names are local.
4. Then:
   ```
   grep -nE "#[0-9a-fA-F]{3,8}\b|[0-9]px|[0-9]ms" src/components/pipelines/pipelines.css
   ```
   It must print nothing.
5. Manual checks at 1280 px and at 375 px, in the Relay themes `apple` and `apple-dark` (the page sits on Relay's own `--bg`, not an Astryx token, so check that the column surface still separates from it), plus any notebook look the app offers:
   - **Bug 1.** In a Board column and on a phone, Your turn "To accept" titles wrap normally (2 lines max), and Accept and Send back sit on their own full-width line underneath. A wide Your turn (≥ 30rem list) keeps the verbs at the end.
   - **Bug 2.** Hand off from the drawer. The confirmation appears where the state Tokens were. After 4 s it fades, and the primary button and helper text do not move by a single pixel. Check with DevTools Layout Shift regions.
   - **Bug 3.** Follow the Builder check in 4.7.
   - **Drag.** Drag a row across 3 columns: rows never jump, the OK column gets the ink ring, and a refused column dims with red text.
   - **375 px.** No horizontal scroll on any tab (`.pl-root` is the scroller, so check `document.querySelector('.pl-root').scrollWidth <= clientWidth`, not documentElement), and the rail fits 12 stages.
   - **Reduced motion.** Emulate it in DevTools Rendering. There is no movement anywhere, only fades; scrollIntoView jumps instead of animating.
   - **Forced colours.** Emulate it: rails and discs are still visible.

---

## 11. Risks and fallbacks

**1. The row reflow depends on Astryx's Item DOM.** The end slot must be a direct child of the `li`.
- If an Astryx upgrade wraps it, the `:has()` selectors stop matching. The rows then fall back to today's inline layout: ugly, but not broken.
- **Do not** move verbs into ItemRow's `description` in normal mode: they would sit inside the row's invisible button.
- **Fallback:** switch only verb-carrying rows to `interactiveRef` delegation. A Link title owns the keyboard action, and the verbs go in the description, which delegation mode renders in a plain span. Only do this after checking Item's delegation mode with `draggable` and the portal-click guard.
- Re-run check 5 (bug 1) after every Astryx bump.

**2. Hue on Step indicators.** How it works passes `StageDisc` as the Step `indicator` ReactNode, so no Step className is relied on.
- The drawer only styles the in-progress indicator through the `.pl-where` wrapper's hue class.

**3. Drawer and dialog scope.** If `.pl-sheet` styles don't apply, the sheet content is rendered somewhere the class didn't reach. Check that the class is on the first VStack inside `LayoutContent` or the Dialog body, not on the Drawer itself.

**4. `container-type` on lists** gives them inline-size containment. `.pl-list { inline-size: 100% }` prevents collapse inside `hAlign="start"` stacks. If any List renders at zero width, its parent stack is not stretching: set `hAlign="stretch"` there.

**5. Arrival wash replay.** `data-fresh` is time-based, so re-mounting a tab within 8 s of an arrival replays the wash. This is acceptable. To make it strictly once, keep a `Set` of `item.id + stageId` already washed in a module-level ref.

**6. Hue on reorder.** A stage's colour follows its position. Moving Build from stage 2 to 3 recolours it. The number and name always come with the colour, so nothing depends on colour alone.

**7. Count tick on first render.** Keyed elements also animate on mount (the tab entrance). This is acceptable, and the same as the tab fade.

---

## 12. Out of scope, noted for the owner

- **"<Stage> team" section titles.** These are the Selector section titles in ItemDrawer.tsx:343 and NewItemDialog.tsx:43, plus ItemDrawer's local `teamText` at line 68. They still build "<Stage> team" without `teamNoun`, so a stage named "Design team" reads "Design team team". This is copy and behaviour, so it was not changed here.
- **Behaviour spec 3.1 says the "Your team" Token is accent; the code uses `default`.** Left as the code has it. Under theme-neutral, accent is monochrome anyway.

---

## 13. Build addendum (review round 2): what the build does beyond sections 4 and 5

Recorded so the spec matches the code. The owner may drop any of these.

- **Row rail and Astryx shadows (D.2).** See the correction in section 0. The rail rule now lists the rail first, then `var(--_travelling-surface, 0 0 transparent)`; hover, press and `data-astryx-press` states in `hasDividers` lists restate Astryx's divider overlay; a `[data-astryx-travelling]` rule restates the opaque surface explicitly. Re-check on any Astryx upgrade.
- **Commit ring (motion #8) is inset.** Card clips its overflow (`overflow: clip`), so an outer ring was invisible. The ring now shrinks inward from `inset 0 0 0 var(--spacing-2)` and fades. The reduced-motion fallback (inset outline fade) is unchanged.
- **Drop line is always reserved** in every wide column when dragging is possible (fine pointer, wide layout), not only while dragging. Rendering it on `dragstart` moved the dragged row under the pointer. Cost: one empty `--spacing-5` line under each wide column header.
- **Refused drop dims only the column body** (`.pl-col[data-drop='no'] > :not(:first-child)`), so the red refusal reason in the header stays at full contrast.
- **How it works discs are 16px.** Astryx fixes a custom Step indicator box at `--spacing-4` and indents the description by that box plus the label gap; a 24px box pushes the label 8px past its description. The disc shrinks to the box inside `.pl-how`, and the Done row's disc matches and lines up with the Step indicators.
- **`ItemRow` has an `endMark` prop.** Your turn's Overdue Token renders there, outside `.pl-verbs`, so the narrow verb reflow (bug 1) only ever stretches buttons. This changes the end-slot structure section 4 calls exact.
- **`NeedsFirst` takes an `animatedLayout` prop** (the drawer body's handle, section 4.7), although section 4.14 said "no change".
- **The drawer status Card uses `elevation="low"`,** and `.pl-status` restates `--shadow-low` beside its rail, with a faint gradient wash of the state colour and a box-shadow transition (none under Reduce Motion).
- **Extra one-shot motion:** `.pl-stagewrap > .pl-stagecard` rises in the Set-up dialog, and `.pl-entry` fades in the New item dialog. Both have reduced-motion fallbacks (fade, or nothing).
- **Open owner decisions (not changed by the builder):**
  1. `RAIL.dueSoon = 'info'` (section 4) draws a blue rail beside a yellow "Due soon" Token, while blue means "To accept" elsewhere. Should it be `neutral` (or another tone)?
  2. Commit f6cb3ce added the string "All clear" and re-sorted Needs attention so problem pipelines come first. Neither is in behaviour spec section 3. Keep or revert?
