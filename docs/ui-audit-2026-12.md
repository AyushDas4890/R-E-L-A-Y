# UI audit, December 2026: calendar, space utilization, #general and duplicates

Status: **proposal only.** Nothing in this document is built. Each fix list waits for the owner's approval (master prompt 2.4).

Screenshots were taken on 2026-12-06 with the default `apple-notebook` theme, at 1440×900 and 375×812, signed in as a workspace owner on a dev data dir with 7 spaces and about 20 test sign-ins. Pixel figures come from `getBoundingClientRect()` in that run.

## 1. Calendar (`src/components/pages/CalendarApp.tsx`, `src/calendarMath.ts`)

Before:

- Month view: ![Calendar month, 1440 px](ui-audit-2026-12/calendar-month-1440.png)
- Week view: ![Calendar week, 1440 px](ui-audit-2026-12/calendar-week-1440.png)

### Problems

| # | Problem | Where |
|---|---------|-------|
| C1 | The selected view button is unreadable in the notebook theme. `.cal-views .ghost-btn.on` sets white text on the accent. The theme's `.ghost-btn.on` rule then replaces the background with 9% ink and keeps the white text. In the screenshots, "Month" and "Week" are almost invisible. | `src/collab.css:30` overridden by `src/notebook-app.css:195` |
| C2 | The calendar uses 810 of the page's 1162 px. `.home-view` caps at 1040 px with `8vw` side padding, which suits a document page, not a grid. The month cells end up 76×98 px. | `src/collab.css:3`, `src/collab.css:20` |
| C3 | The grids stop well short of the window: the month grid ends at y≈688 and the week grid at y≈795 of 900, leaving blank space below. The hour height is a fixed 44 px. | `CalendarApp.tsx:11`, `:165` |
| C4 | Every event is blue (`bg-blue`), so the "Databases shown" filter checkboxes have no matching color and you can't tell sources apart. | `CalendarApp.tsx:133`, `:183`, `:278` |
| C5 | The "+N more" overflow in a month cell is plain text. There's no way to see the hidden items except selecting the day. | `CalendarApp.tsx:212` |
| C6 | There's no current-time line in the week and day views. | `CalendarApp.tsx:176-192` |
| C7 | The grid is `role="grid"`, but cells are plain divs with click and double-click handlers: no roving focus, no arrow keys, no row role. Drag-to-reschedule is mouse-only, with no keyboard move. Timed events can't be resized. | `CalendarApp.tsx:151`, `:203-215`, `:115-128` |
| C8 | Weeks always start on Sunday, whatever the locale. | `CalendarApp.tsx:10`, `calendarMath.ts:75` |
| C9 | Times are zoneless calendar values, so a 09:00 event shows as 09:00 for everyone, in every time zone. This is fine for a single-office team and wrong for a distributed one. | `calendarMath.ts:1-2` |
| C10 | Updates arrive by 30-second polling, not push, so a teammate's change takes up to 30 s to appear. | `CalendarApp.tsx:43-46` |
| C11 | Only database rows appear. Huddles, scheduled messages, reminders and (after Phase 5) Work Item due dates are not on the calendar. | `CalendarApp.tsx:1`, the server's `calendarFeed` |
| C12 | The empty-state button always creates the database in the hard-coded `general` teamspace. It stays enabled until the next refresh, so a double click creates two "Events" databases. | `CalendarApp.tsx:289` |
| C13 | The sticky week header clips the first visible hour label ("07:00" is cut in half). | `CalendarApp.tsx:48` scrolls to exactly `7 * HOUR` |

### Fix list

1. Fix C1 with a theme-scoped `.cal-views .ghost-btn.on` that keeps the accent background, or switch the view toggle to Astryx's segmented control.
2. Make the calendar a full-width page: drop the `.home-view` max-width for `.cal-app`, and let the grid fill the height. Month rows become `1fr`. The hour height comes from the available height with a 36 px minimum.
3. Give each source database a stable hue, reusing `spaceHue()` from `src/sidebar.ts`. Show the hue on the chips and on the filter checkboxes.
4. Turn "+N more" into a button that opens a popover listing the day's items.
5. Add a now-line in the week and day views, updated each minute and frozen under `prefers-reduced-motion`.
6. Keyboard support:
   - A roving tabindex on day cells; arrows move by day or week, Enter selects, N creates.
   - On a focused event, Alt+arrow moves it by a day or 15 minutes.
   - A bottom-edge resize handle for timed events.
7. Make the week start configurable: a per-user preference, defaulting from `Intl.Locale().weekInfo` where the browser supports it.
8. Time zones are a separate decision: store timed values as UTC plus the author's zone and render them in the viewer's zone. This is a data-format change, so it needs an additive field filled by `normalize()`.
9. Push `calendarFeed` deltas when rows with a date property change, and keep the poll as a fallback.
10. Add huddles, scheduled messages, reminders and Work Item due dates as read-only sources, each with its own toggle.
11. Empty state: create the database in the current or chosen space, and disable the button while the request is in flight.
12. Scroll to `7 * HOUR - 8` so the first label shows in full.

## 2. Space utilization (the framed "paper" layout)

Before:

- ![#general, 1440 px](ui-audit-2026-12/general-1440.png)
- ![#general, 375 px](ui-audit-2026-12/general-375.png)

### Measurements

At 1440×900 the message list gets **591 px of 900 (66%)**. The rest:

- 10 px outer gap, and the 44 px floating top bar with crumbs, back/forward and the Do Not Disturb toggle.
- An 8 px gap, then the 2 px sheet border.
- The 98 px channel head: a title row plus a tab row.
- The 115 px composer.
- The 2 px bottom border and a 10 px gap.

Horizontally, three 10 px gaps and two bordered sheets cost about 34 px.

At 375×812 the list gets **446 px of 812 (55%)**:

- A 52 px top bar and an 89 px channel head.
- A 20 px dead strip between the list and the composer.
- A 145 px composer (the input row, then a toolbar row with Schedule and Send).
- A 60 px tab bar.

### Problems

| # | Problem | Where |
|---|---------|-------|
| S1 | The top bar only holds crumbs, history arrows and the Do Not Disturb toggle, yet takes a full row above the sheet. The channel head below repeats the channel name. | `src/apple-shell.css:177-179`, `src/App.tsx:554-558`, `src/App.tsx:689` |
| S2 | The channel head spends two rows (98 px) on the title, topic and actions plus the Messages/Canvas/List/Recap tabs. | `src/App.tsx:689-740` |
| S3 | The outer gaps, sheet borders and offset shadow frame the main pane on all four sides. | `src/apple-app.css:12-13`, `:69`, `src/notebook-app.css:83-85` |
| S4 | The composer's second row (attach, emoji, mention, mic, clip, keyboard hint, Schedule, Send) is fixed height even when the input is a single line. On a phone, Schedule and Send wrap to a third line. | `src/components/Composer.tsx:257-275` |
| S5 | On a phone, the bottom tab bar duplicates the sidebar's Company rows, and a 20 px strip separates the list from the composer. | `src/App.tsx:823` |
| S6 | Messages have no max line length: `.msg .text` runs 1062 px wide at 1440, which is hard to read for long posts. | `.message-list` has `max-width: none` |

### Fix list

1. Merge the top bar into the channel head on desktop: crumbs on the left, then the channel actions; move the Do Not Disturb toggle into the sidebar user card next to mic and headphones. This saves about 52 px.
2. Make the head a single row: tabs inline after the title, and the topic shown on hover or in the details panel. This saves about 40 px.
3. Add a "Compact frame" preference, on by default at ≤900 px of height. It removes the outer gap and side borders and keeps the paper texture behind the sidebar only, saving about 30 px in each direction.
4. Composer: put the action icons on the input row while the draft is one line, and fold Schedule into a Send menu. On a phone, the Send button sits inside the input. This brings the composer to about 64 px on desktop and about 72 px on a phone.
5. On a phone, remove the dead strip and let the tab bar hide on scroll-down within the list.
6. Cap message text at about 72ch, while attachments and canvases stay full width.

Expected result at 1440×900: the list grows from 591 to about 730 px (81%). At 375×812 it grows from 446 to about 560 px (69%).

## 3. #general and duplicates

### Duplicated elements found

| # | Duplicate | Where |
|---|-----------|-------|
| D1 | **Relay Bot welcome messages.** The seeded "Welcome new members" workflow posts the same text on every join, without the joiner's name. With N joins, #general starts with N identical posts (16 in this run). Two joins in a row look like a double post. | `server/index.ts:166-172` (the seed), `server/index.ts:600-606` (`runJoinWorkflows`) |
| D2 | **`general` is both a channel and a teamspace.** `visibleSpaces` invents a default teamspace with id `general`, named after the workspace. The sidebar then shows "Relay HQ" as the workspace, as a space under Spaces, and in the crumbs, while #general is the actual company channel. | `server/collabRuntime.ts:30` |
| D3 | **Workspace name shown three times** on one screen: the switcher, the Spaces row (D2) and the crumbs. | `src/components/Sidebar.tsx:51`, `src/components/pages/PageTree.tsx` (Spaces list), `src/App.tsx` crumbs |
| D4 | **Repeated navigation.** "Messages" (Company) and the Direct messages section both list DMs. "Huddles" duplicates the live huddle bar. The phone tab bar (Home, DMs, Activity, Later, You) repeats the Company rows. | `src/sidebar.ts` (`companyRows`), `src/App.tsx:823` |
| D5 | **People with the same name are indistinguishable.** The DM list shows "Mohit" four times and "Ana" three times. Each dev sign-in created a new account, but the real cause is that users have no unique handle (Phase 4.3 adds one). | `src/App.tsx` DM section |
| D6 | **"Untitled" everywhere.** Pages, rows and calendar events without titles all fall back to "Untitled" (server: `collabRuntime.ts:95,104,150,159,238,259`, `pageRuntime.ts:382,399,429`; client: `CalendarApp.tsx:111,227`). Several "Untitled" rows in a tree, search results or notifications can't be told apart. | as listed |
| D7 | **A duplicate "Events" calendar database** on a double click (C12). | `CalendarApp.tsx:289` |
| D8 | **Huddle notes** posts appear for every huddle, even a few seconds long: the length is rounded up to a minimum of "1 min", with no threshold. | `src/premium.ts:188-192` |
| D9 | **Two "Scheduled" entry points**: the workspace menu's "Scheduled messages" and the composer's "Schedule". | `src/App.tsx` workspace menu, `Composer.tsx` |

### Fix list

1. D1:
   - Change the seeded welcome to "Welcome, {user}!" with `fillWorkflow`, which already receives `userId`.
   - Collapse joins within 10 minutes into one post ("Welcome Ana, Mohit and 3 others").
   - Workspaces created before this keep their own text, migrated only if they still have the old default string.
2. D2 and D3: rename the implicit teamspace to "Company" (never the workspace name) and show it first in Spaces with a building icon. Alternatively, drop it from the Spaces list and expose its pages under Overview. **Owner decision** (recommendation: rename to "Company").
3. D4:
   - Drop "Messages" from Company once the DM section is visible, or keep the row and fold the DM section into it. **Recommendation: keep the "Messages" row, remove the section.**
   - Make the phone tab bar the only phone navigation, and hide the Company rows inside the phone sheet.
4. D5: show `@handle` next to duplicate display names (Phase 4.3), and avatar initials plus title in the DM list.
5. D6:
   - Show "Untitled" plus a disambiguator: the parent page in search and notifications, the creation date in trees.
   - New pages focus the title so they get named right away.
6. D7: see C12.
7. D8: only post huddle notes when the huddle lasted 2 minutes or more, or produced a transcript.
8. D9: keep the composer "Schedule" (Send menu, S4) and move the scheduled list into a composer popover. The workspace menu entry goes.

## Decisions taken without the owner

None. This is a proposal, and nothing here is built. The owner decisions are D2 (rename versus hide the implicit space), D4 (which DM entry point stays), the time-zone model (fix item 8 for the calendar), and approval to build any of sections 1–3.
