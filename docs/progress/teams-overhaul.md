# Teams overhaul: progress log

Work on branch `feat/teams-overhaul`, following `docs/prompts/relay-teams-master-prompt.md`.
The owner is away, so review-only STOP gates are recorded here and work continues. Decision STOPs take the
default the prompt states (or a recommendation) and list it under "Decisions taken without the owner".

Environment notes: this ran in a cloud container. `.claude/launch.json` does not exist in the repo, so the
server (`node server/index.ts`, port 8787, dev auth, throwaway `DATA_DIR`) and Vite (5173) were started by hand
and driven with headless Chromium (Playwright). Screen capture used Chromium's fake capture flags.
Screenshots live in the session scratchpad and are described here; they are not committed.

## Phase 1: Fixes (done)

- ✅ 1.1 Native dialogs: `confirmDialog` / `promptDialog` / `toast` queue (`src/dialogs.ts`), drawn by
  `DialogHost` on the existing `Modal`, mounted in `src/main.tsx`. `Modal` gained a Tab focus trap and only the
  newest open modal answers Escape. Every native call site was swapped (App, Admin, HomeScreen, MessageList,
  pages/Editable, PageTree, PageView ×4 including an unlisted selection-bar link prompt, SidePanels,
  TeamspaceModal). `grep -rnE "\b(window\.)?(confirm|alert|prompt)\(" src` returns nothing outside tests.
  Browser: delete message shows the boxed danger modal, Tab cycles Close → Cancel → Delete → Close, Esc
  cancels, Enter deletes.
- ✅ 1.2 Composer formatting bar removed (Composer.tsx, styles.css, apple-app.css, apple-shell.css,
  notebook-app.css). Hand-typed `**bold**` and `` `code` `` still render (checked in the browser).
- ✅ 1.3 Edited label. **Root cause:** `src/components/MessageList.tsx:46` rendered "(edited)" inside the name
  row, which is wrapped in `{!compact && …}` (line 40). Grouped messages (same author within 5 minutes,
  `src/messageRows.ts:37`) are compact, so they never showed it. `edited` itself survives messageSync (whole
  message stored in `data`), history paging and the thread view (same `MessageRow`). Fix: label after the text
  on every row, tooltip "Edited <date, time>" from new `Message.editedAt`. Server refuses edits 15 minutes after
  `m.ts` with an `error` event, admins included (`src/editWindow.ts`, `server/index.ts` edit case,
  `server/edit.test.ts`). Client hides Edit on time; an open editor keeps its draft, shows "Editing window
  closed" and disables Save (verified with Playwright's clock fast-forward). Page comments have no edit action,
  so there was nothing to change there.
- ✅ 1.4 Screen clip. **Root cause:** `server/files.ts:46` (`cleanUpload`) only accepted data-URL parameters
  without commas. Chromium records screen + audio as `video/webm;codecs=vp8,opus`, so the server dropped the
  clip, and with no text `server/index.ts` posted nothing, silently. Secondary: at the default ~2.5 Mbit/s a
  real 30-second screen clip is ~9 MB, over the 4 MB client cap (`Composer.tsx` `MAX_FILE`). No timer existed.
  Fix (no limit or storage change): `src/clip.ts` picks a supported container, records at ~0.95 Mbit/s with
  15 fps up to 1080p, saves without codec parameters, auto-stops near 4 MB or at 2 minutes; the composer shows a
  live timer beside Stop; `getDisplayMedia` retries without audio where a browser refuses it; the server
  accepts codec lists and now sends an error when it drops a file. Browser: a 30-second clip recorded (timer
  read 0:31), attached (1.3 MB with fake capture), sent, and a second user played it.

Verification: `npm test` 432 pass / 0 fail; `npm run lint` clean; `npm run build` ok.
Screenshots: p1-delete-modal, p13-window-closed, p14-timer, p14-other-user.
Not verified: real Safari and Firefox capture (only Chromium is available here); clip size with busy real
screen content (fake capture compresses better, but the bitrate caps it at ~3.6 MB for 30 s).

## Phase 2: UI (done; 2.4 is a proposal waiting for approval)

- ✅ 2.1 Figma sidebar: the brand row with the collapse toggle (Ctrl+\\); a workspace switcher (check on the
  active one, Create workspace, Manage workspaces, and a ⋯ menu with invite, preferences, admin, leave and
  sign out); a search field showing Ctrl K / ⌘K; Company rows (Overview, Updates, Messages, People, Huddles
  with a live count, Calendar, Later, Workflows, and Analytics for admins); Spaces first with colored icons,
  folding page trees and "Show N more"; then Favorites, Shared, Private, Trash and Channels; a user card
  with role line, mic, headphones and settings. Collapsed, it becomes a 64 px rail (icons, space tiles, a
  dot for unread). On a phone it opens as a sheet. Pure helpers are in `src/sidebar.ts` with
  `src/sidebar.test.ts`; parts are in `src/components/Sidebar.tsx`, `PageTree.tsx` (adds `between` and
  `extraSpaceRows`, the slot for the Phase 5 Handoffs view) and `src/sidebar.css`.
- ✅ 2.2 Composer: the input grows with the draft (a `field-sizing` fallback for older browsers), a
  "Reconnecting…" line appears and Send is disabled while offline (the draft is kept), send errors show in a
  dismissable `role="alert"` row, the action buttons have labels, and there's a keyboard hint (`Composer.tsx`).
  Browser: the input grew from 38 to 79.5 px; offline status, draft kept and disabled Send all checked.
- ✅ 2.3 Huddle participant menu (`src/components/HuddleMenu.tsx`, `src/huddleVolume.ts`,
  `src/huddle-call.ts`, `server/index.ts` `huddleModerate`, `server/huddle.test.ts`).
  - How to open it: right-click, the ContextMenu key, Shift+F10, or a 500 ms touch press (iOS Safari fires
    no contextmenu).
  - On someone else's tile:
    - Their volume, 0–200%, on this device only, saved in localStorage. Above 100% it goes through a Web
      Audio gain node.
    - Mute for me, View profile, Message and Copy user ID.
    - For moderators, Mute for everyone and Disconnect.
  - On your own tile: Mute, Deafen, Camera, Share screen, and Input / output device (with a check on the
    current one; outputs only where `setSinkId` exists).
  - Moderation is checked on the server, written to the audit log, and the target gets a toast.
  - **Bug found and fixed while verifying:** `src/store.ts:351` only forwarded `rtc` and `huddleCall` to call
    listeners, so `huddleModerated` never reached the client. A second bug was my own: the menu's click-away
    listener restarted with every audio-level render and the menu could not be dismissed on touch.
  - Browser checks:
    - A member sees no moderation items; the owner sees them.
    - "Mute for everyone" muted the other user and showed "Seeder muted you…".
    - Disconnect removed them and showed a toast.
    - Volume set to 150% was saved.
    - Arrow keys and Escape work.
    - At 375 px the menu fits on screen.
    - On an emulated iPhone, a long press opens the menu and a short tap does not.
- 📝 2.4 Proposal only: `docs/ui-audit-2026-12.md`, with before-screenshots in `docs/ui-audit-2026-12/`.
  It covers:
  - Calendar: 13 problems. One is a live contrast bug: the selected Month/Week/Day button is nearly
    invisible in the notebook theme (`collab.css:30` overridden by `notebook-app.css:195`).
  - Space use: the message list gets 66% of the height at 1440×900 and 55% at 375×812. The fixes aim for
    about 81% and 69%.
  - Duplicates: 9 found, including one bot welcome post per join with no name, `general` as both channel and
    space (`collabRuntime.ts:30`), the workspace name shown three times, repeated nav, same-name people, and
    unqualified "Untitled".
  - **Waiting for your approval before any of it is built.**

Verification: `npm test` 444 pass / 0 fail; `npm run lint` clean; `npm run build` ok;
`npx astryx doctor --built dist` 20 pass / 2 warn / 0 fail (both warnings are the existing external
Figtree font import, which doctor can't prove loads).
Screenshots (session scratchpad): sidebar expanded, switcher, rail and phone sheet at 1440 and 375; composer
growth and offline; huddle menu for a member, moderator, yourself with devices, and at 375; and the mute toast.

### Decisions taken without the owner (Phase 2)

- "Moderate huddles" means workspace admin or owner for now (`canModerateHuddles` in `src/premium.ts`).
  Phase 4.4 replaces it with the role permission of the same name.
- Per-person volume stays on the device (localStorage), like Discord, and isn't synced between devices.
- Company rows: Analytics is shown to admins only and opens the existing admin view, not a new page.
- Channels still don't belong to a space (there's no data link), so a space's tree shows its pages only.
  The audit lists this; changing it is a data-model change for Phase 4/5.
- The workspace subtitle reads "Company Space" for every workspace, since there is no workspace type yet.

### Open questions for the owner (Phase 2)

1. Approve all, part, or none of `docs/ui-audit-2026-12.md` sections 1–3?
2. Rename the implicit `general` space to "Company", or hide it (audit D2)?
3. Keep the "Messages" Company row and drop the Direct messages section, or the reverse (D4)?
4. Calendar times: keep zoneless values, or store UTC plus the author's zone (audit C9, a format change)?
