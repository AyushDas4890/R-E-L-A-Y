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
