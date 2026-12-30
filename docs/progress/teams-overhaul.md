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

## Phase 3: Better Auth (done; production sign-in waits on owner questions 2–4)

Spec: `docs/specs/2026-12-better-auth.md`. Better Auth (`better-auth@1.7.29`, the one approved package) is now
the only way in. Supabase stays for workspace data and files.

- ✅ Server auth: Better Auth is mounted at `/api/auth/*` on the existing HTTP server, with email and password
  (verified, minimum 8 characters, reset revokes other sessions) and Google, GitHub and Microsoft, each turned on
  only when its env names are set (`server/betterAuth.ts`). The WebSocket proves who someone is with the session
  token through the bearer plugin. It refuses unverified emails in every workspace (only HQ checked before), and
  it re-checks every 60 s, so sign-out or a password reset ends open sockets (`server/index.ts`, `signOutSocket`).
- ✅ Storage: users, accounts and sessions live in one JSON document behind the existing `Store`
  (`DATA_DIR/auth.json`, or the `relay_state` row `better-auth`). This uses no new tables and no `pg`.
  Writes are debounced and retried, expired rows are pruned, and the store is flushed on shutdown
  (`server/authStore.ts`).
- ✅ Migration: a new account whose email matches a member in any workspace document gets that member's old
  id, so messages, roles and memberships come back with no rewrite (`legacyIds` in `server/auth.ts`, the
  `databaseHooks.user.create.before` hook). Reserved ids (`relaybot`, `deleted-user`) are never handed out.
  Old passwords can't be copied from Supabase, so the wrong-password message tells people from before to sign
  up again with the same email.
- ✅ Client: `src/auth.ts` uses the Better Auth client. `useAuthToken` in `src/store.ts` replaces the Supabase
  session and the dev session. `Login` shows only the providers the server reports (`/api/sign-in-options`).
  `ResetPassword` uses the `/reset?token=` link.
- ✅ Removed: `server/jwt.ts`, `server/jwt.test.ts`, `server/devAuth.ts`, `server/devAuth.test.ts`,
  `src/supabase.ts`, the `/api/dev/*` routes, `VITE_SUPABASE_ANON_KEY` and the supabase client chunk.
  `grep -rnE "supabase\.auth|signInWithOAuth|devAuth|verifyToken|jwtVerify" src server` returns nothing.
- ✅ Tests: the test kit signs people up through the real endpoints (`signUp`, `tokenOf`), reading emails from
  an `outbox` provider (`DATA_DIR/outbox.jsonl`, refused in production). Readable test ids (`bob@relay.test`
  → `bob`) only with `RELAY_TEST_USER_IDS=1`, never in production. The new `server/betterAuth.test.ts` covers
  sign-up → confirm → sign-in, forged tokens, a one-time reset that revokes other sessions, a legacy user from
  an edited `db.json` getting their old id, admin role and message back, and sessions surviving a restart.

Browser run (fresh `DATA_DIR`, outbox email, headless Chromium at 1440):
sign-up showed "Confirm your email". Signing in before confirming showed "Check your inbox and confirm your
email first." The confirmation link signed the person in and opened Relay HQ. Signing in again with the
password worked. Sign-out from the workspace menu returned to the sign-in form, and `/api/auth/get-session`
returned `null`. A wrong password showed the friendly message. "Forgot password?" sent a reset email, and its
link opened "Choose a new password". After the reset, the old password was refused and the new one signed in.
**OAuth: not run; no provider keys are set in this environment.** `/api/sign-in-options` returns
`{"providers":[],"email":true}`, and the sign-in screen correctly shows no provider buttons.

Verification: `npm test` 439 pass / 0 fail (444 before, minus the deleted jwt and devAuth tests, plus the new
ones); `npm run lint` clean; `npm run build` ok.

Noticed, not changed: on the sign-in and reset pages at 1440×900 the gradient background stops at 768 px and
leaves a white band below it. The page layout CSS wasn't touched in this phase.

### Decisions taken without the owner (Phase 3)

The spec lists all seven. In short:
- Use the document store, not Supabase Postgres tables, because tables would need `pg` and schema changes,
  both hard limits.
- Production sign-in goes first-party through a Vercel rewrite.
- `BETTER_AUTH_SECRET` is required in production.
- Old ids are kept, not rewritten.
- A verified email is needed for every workspace.
- Roles stay in the workspace document; the organization plugin isn't used.
- Test-only readable ids.
- Not in the spec: account linking stays at Better Auth's default, with no provider trusted blindly, because
  Microsoft can return unverified emails.

### Blockers and open questions for the owner (Phase 3)

Production sign-in is blocked until 2–4 are done. All of them are hard limits (deploy config, env vars), so
none was changed.

1. Add `pg` and the Better Auth tables in Supabase (and when), or keep the document store?
2. Add the `/api/auth/:path*` rewrite to `vercel.json`, pointing at the Render server, or serve the UI from
   Render? Without it the browser can't reach `/api/auth` in production.
3. Set `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL` and the OAuth client ids and secrets on Render, and register
   `https://<app>/api/auth/callback/{google,github,microsoft}` with each provider.
4. Choose a production email provider (`RELAY_EMAIL_PROVIDER=resend` with `RESEND_API_KEY`, `RELAY_EMAIL_FROM`).
   Without one, nobody can confirm their email.
5. `jose` is still in `package.json` but no longer used by app code. Removing a package is a dependency change,
   so it stays until you say so.

## Phase 4: Teams, connections and roles (done; four owner questions open)

Spec: `docs/specs/2026-12-teams-connections-roles.md`. No package, schema, bucket, env or deploy change.

- ✅ 4.1 Closed workspaces. Relay HQ stops taking newcomers: on boot `closeDoors()` makes it invite-only once
  and stamps `meta.closedAt` (`server/index.ts:1829`, run at `:2080`); its members stay. `pickWorkspace`
  (`server/index.ts:2163`) no longer falls back to HQ, so someone with no workspace gets `no-workspace` and the
  client opens Home (`src/store.ts`). A closed ownerless HQ can't be claimed by whoever arrives first, only
  through `RELAY_OWNER_EMAIL`. `RELAY_OPEN_HQ=1` keeps the old open lobby for dev and the older suites, and is
  ignored in production (`server/index.ts:2078`). Anyone signed in can create a company workspace and owns it.
- ✅ 4.2 New-user path. Home shows **Get started** when you have no workspace: create a company workspace, or
  paste an invite link or code (`src/components/GetStarted.tsx`, `inviteCodeFrom` in `src/connect.ts`).
  A checklist (workspace, profile, connection, space, first message) is worked out on the server from data it
  already has (`server/onboarding.ts`) and sent with the connections state until it's done or dismissed, which
  sets `onboarded` in the people document.
- ✅ 4.3 Connections. A new `people` document (`DATA_DIR/people.json` or `relay_state` row `people`, through
  the existing Store) holds profiles with handles, requests, connections and blocks (`server/connections.ts`,
  `server/handles.ts`). Handles are suggested on first sign-in and can be changed. Search matches handles and
  names, and whole emails only, never part of one; it never shows blocked people, and results carry no emails.
  Requests notify by toast when online and by email when not; declining is silent. The DM rule `mayDM`
  (`server/connections.ts:112`): yourself and the bot always; anyone else needs an accepted connection, the
  role's **DM members** permission and no information barrier. It's enforced in `openDM` (`server/index.ts:1097`),
  on `send` to a DM, for DM huddles, and in `mayPost`, through `dmVerdict` (`server/index.ts:390`). Existing DM
  pairs with messages were turned into connections once, so no conversation went quiet. The client: a
  **Connections** page on Home (handle, search, requests both ways, connections, blocked), and People /
  sidebar DM shortcuts ask to connect or accept instead of opening a DM (`src/connect.ts` `personAction`).
- ✅ 4.4 Roles. A permission matrix per workspace (`src/roles.ts`): 11 permissions, the four built-in roles
  (owner locked to everything; admin, member and guest editable) and up to 30 custom roles. Every check is on
  the server (`server/access.ts` `can` and the verdicts): a non-owner can only grant permissions they hold,
  can't edit their own role, and ownership moves only through **Transfer ownership** (the old owner becomes
  admin). Uploads need **Upload files** in messages and pages; channels, deletes, huddle moderation, invites,
  removals, analytics and workspace settings each need their permission. Channels and teamspaces can be
  limited to roles; others don't see them at all (`roleAllowed`, `server/pages.ts` `spaceRoleOk`). Every role
  change is audited (`role.create`, `role.update`, `role.delete`, `role.assign`, `owner.transfer`,
  `channel.roles`, `space.roles`). Client: Admin console → **Roles** tab (matrix, new, rename, colour, delete;
  `src/components/RolesTab.tsx`), a role picker and **Make owner** in Members, console tabs shown by permission,
  "Who can see this" in channel details and teamspace settings, the composer hides attach without upload, and
  the sidebar footer names a custom role.
- ✅ Tests: `server/connections.test.ts` (11), `server/onboarding.test.ts` (3), `src/connect.test.ts` (2),
  `src/roles.test.ts` (2), role-matrix cases in `server/access.test.ts`, and `server/people.test.ts` (7, real
  server with HQ closed): no HQ auto-join; invite → can't DM until accepted → DM → removing closes it again;
  search and block; a custom role without **Upload files** is refused, with audit entries; a role-limited
  channel; transfer ownership; persistence across a restart. `server/security.test.ts` DM cases now connect
  first.

Two-user browser run (fresh `DATA_DIR`, outbox email, headless Chromium, real sign-up and email confirmation
for both):
Ann landed on Home with Get started, not in Relay HQ, created "Acme" and made an invite link. Bea signed up,
landed on Home with no workspace, pasted the link into Get started and joined Acme. In People, the button
next to Ann read **Connect**; Bea sent a request and it turned to **Requested**. The sidebar shortcut to Ann
didn't open a DM; it said "Your request to Ann Founder is waiting for an answer." Ann's Home showed
"Connections · 1 waiting"; she accepted. Bea's button became **Message**, the DM opened, and "hello Ann" was
sent. Ann made a **Viewer** role with only **DM members** and gave it to Bea from Members. Bea's composer then
had no attach button, a dropped file showed "Your role in this workspace can’t upload files.", and her footer
read "Viewer". The server-side refusal of an upload is in `server/people.test.ts`. Screenshots
(scratchpad `shots/p4-*`): Get started, People → Connect, the connect confirm, the blocked DM, Connections
with a request and connected, the DM after acceptance, the roles matrix, Members with the picker, the Viewer
composer, Home and Connections at 375.

Fixed during the run: the roles matrix clipped its last column at five roles (narrower role columns now), and
the footer showed the base role instead of the custom one.

Verification: `npm test` 469 pass / 0 fail; `npm run lint` clean; `npm run build` ok;
`npx astryx doctor --built dist` 20 pass / 2 warn / 0 fail (the warnings are the theme font check and the
older non-Astryx source, both from before). The three new components (Connections, GetStarted, RolesTab)
pass the Astryx purity check with no findings. The Admin console, channel details and teamspace settings were
extended in their existing (non-Astryx) markup to match those files; converting them is a separate job.

Not verified: the email sent for a connection request to someone offline (covered only by reading the code
path; the test kit's people run keeps both online). With more than about seven roles the matrix gets wider
than the console and the console scrolls sideways.

### Decisions taken without the owner (Phase 4)

The spec lists all 13. In short: HQ becomes invite-only; colleagues need a connection to DM; existing DM pairs
became connections; connections live in a new `people` document; handles are automatic and editable, email
search is exact; declining is silent; custom roles sit on top of the base roles; the owner role is locked;
no "archive channels" permission (Relay has no archiving); anyone signed in can create a workspace;
`RELAY_OPEN_HQ` for dev and tests only; a closed ownerless HQ is claimable only through `RELAY_OWNER_EMAIL`;
no pending-invite card on Home because the invite is used at sign-in.

### Blockers and open questions for the owner (Phase 4)

1. Close HQ to newcomers (built), or keep it as an open lobby?
2. Should colleagues in one company workspace need a connection to DM, or does **DM members** cover them?
3. Should a declined request tell the sender? (Built: no.)
4. Can guests send connection requests to people outside their workspace? (Built: yes.)
5. Make the `relay-files` Supabase bucket private. Files are already served through signed `/f/` links, but
   the bucket is a Supabase change, so it's a hard limit.

## Phase 5: Pipelines (done; three owner questions open)

Spec: `docs/specs/2026-12-pipelines.md`. No package, schema, bucket, env or deploy change. A new entity,
separate from Workflows.

- ✅ 5.1 Model and rules. `src/pipelines.ts` holds the types (pipeline, stage owned by a team, work item with
  checklist per stage, assignee, due date, notes, versioned files, links, comments, timeline) and every
  transition as a pure function that returns a verdict: `handoff` (`:134`; the last stage finishes the item),
  `accept` (`:161`), `giveBack` (`:173`), `withdraw`, `setBlocked`, `move` (`:208`, pipeline managers only,
  with a note), `check`, `edit`, `addFile` (`:266`, a same-name file becomes the next version; limits from
  section 6 of the spec), `addLink` (http/https only), `comment`. A team is a teamspace or a user group.
  `cleanPipelines` / `cleanItems` fill and repair stored data from `normalize()` (`server/index.ts:268`); IDs
  such as `__proto__` are refused.
- ✅ 5.2 Server. `server/pipelineRuntime.ts` applies the rules (`handle`, `:78`) for the `pipeline` event
  (`server/index.ts:899`, rate-limited in `server/guards.ts`). Only **Manage pipelines** creates, edits or
  archives a pipeline, and stage teams must exist. Each person gets only the pipelines that have a stage on one
  of their teams (`stateFor`, `:43`) in the snapshot (`server/index.ts:552`) and in `pipelines` pushes; state is
  pushed again when teamspace or group membership changes. A file upload is first tried on a copy
  (`structuredClone`, `:187`), so a refused file is never stored, then goes through the existing `FileStore`
  and its signed `/f/` links. A handoff tells the receiving team (`pipelineNews` toast) and adds to their
  `waiting` count. Audit: `pipeline.create`, `pipeline.update`, `pipeline.archive`, `item.move`.
- ✅ 5.3 Client. Company → **Pipelines** (`src/components/PipelinesView.tsx`, all Astryx): a pipeline picker, a
  column per stage plus Done, item cards with stage token, progress bar, blocked/overdue state, assignee and
  file count. The item drawer (`:168`) shows the blocked and handoff banners with **Accept / Return /
  Withdraw**, **Hand off to …** (disabled until the checklist is done), **Mark blocked**, **Move** for managers,
  checklist, assignee, due date, notes, files with versions, links, comments and the timeline in sentences.
  The pipeline editor (`:334`) sets stages, their team and checklist. The sidebar's Pipelines row carries a
  badge of handoffs waiting for your teams, and each teamspace gets a **Handoffs** row (`src/App.tsx:500`)
  that filters the view to handoffs waiting for that space. Buttons are hidden with the same rules the server
  uses (`src/pipelineView.ts` `actorFromSnapshot`); the server checks again.
- ✅ Tests: `src/pipelines.test.ts` (10: every transition allowed and refused, progress, limits, cleaning),
  `src/pipelineView.test.ts` (4), `server/pipelines.test.ts` (5, real server: only managers create; Design →
  Development with a file, two versions, the checklist gate, news and waiting count, Design can't accept its
  own handoff, Dan accepts; a stranger never receives an event naming the item; a role without **Upload
  files** is refused; restart).

Three-user browser run (fresh `DATA_DIR`, outbox email, headless Chromium, real sign-up and confirmation):
Bo created "Motors" and an invite; Ann and Dan joined. Bo made a **Design team** user group with Ann and an
**Engineering** teamspace Dan joined, then the **Car line** pipeline: Design (Design team, checklist "Specs")
→ Development (Engineering) → QA → Release. Ann saw the pipeline, created **Door handle**, and **Hand off to
Development** was disabled. She attached `door-spec.txt`, ticked Specs and handed off with "Specs are in
door-spec.txt"; the banner read "Waiting for Development to accept" and she had no Accept button. Dan got the
toast "“Door handle” is waiting for Development to accept it", a **1** on Pipelines and on Engineering →
Handoffs. The Handoffs view listed the item with the note; Dan accepted. The board then showed Door handle in
Development (stage 2 of 4, 1 file), the Handoffs count was gone, the file was on the item and the timeline read
"Dan Dev accepted it into Development". Screenshots (scratchpad `shots/p5-*`): empty state, new pipeline,
empty board, item in Design, handed off, space handoffs, board after, item in Development, board at 375.

Fixed during the run: the drawer's questions (hand off, return, block, move) opened behind it and couldn't be
used. The Astryx Drawer is a native modal `<dialog>`, so everything outside it is inert, including the app's
`promptDialog`, which `DialogHost` draws as a normal modal (`src/components/DialogHost.tsx:39`). The drawer
now asks inside itself with an Astryx Dialog (`AskDialog`, `src/components/PipelinesView.tsx:308`).

Verification: `npm test` 488 pass / 0 fail; `npm run lint` clean; `npm run build` ok;
`npx astryx doctor --built dist` no failures, one warning (theme fonts, from before). `PipelinesView.tsx`
passes the Astryx purity check with no findings.

Not verified: storage in Supabase. Locally `FileStore` keeps files inline, so the run's file link was a
`data:` URL; the signed-link path is shared with message files and covered there, not by this run. Relay's
own toasts (for example a server refusal) show under the drawer's scrim while it is open: readable, but
dimmed and not dismissable until the drawer closes. On a phone the board scrolls sideways one column at a time.

### Decisions taken without the owner (Phase 5)

From the spec: pipelines live in the workspace document (no schema change); a team is a teamspace or a user
group; handoffs go to the next stage only, and managers can **Move** with a note; a stage's checklist must be
done before handoff; the receiving team can **Return** with a note; visibility follows the stage teams;
notifications are in-app only; storage option A (existing FileStore, 8 MB a file, 10 versions, 50 files and
100 MB an item).

### Blockers and open questions for the owner (Phase 5)

1. Storage: stay with A, or add a private `relay-pipelines` bucket (B) and signed direct uploads for large
   files (D)? B and D are a bucket change, so they wait for you.
2. Should handoffs also be emailed to the receiving team when they're away?
3. Should a stage be able to hand off to a team other than the next stage's (routing), or is **Move** enough?
4. Still open from Phase 4: make the `relay-files` bucket private. Pipeline files use it too.

## Overnight work (owner: "do everything step by step to make this Relay complete")

Taken as approval of the recommendations given in chat: handoff emails yes (offline only, capped), routing
no (Move is enough), and the UI audit (`docs/ui-audit-2026-12.md`) built where it needs no data-format
change. Each step is tested, pushed to the branch and fast-forwarded to `main`.

- [x] 1. Sign-up tells people when the confirmation email couldn't be sent (today it says "check your inbox"
      while Resend refuses the unverified domain).
- [x] 2. Handoff emails to the receiving team when none of them is online (one per item and stage, capped).
- [x] 3. UI audit, section 1: calendar fixes, starting with the invisible selected view button. Done: C1
      (readable selected view, hover included), C2–C3 (full-width page, month rows fill the height), C4 (a stable
      colour per source database, shown on the filter too), C5 ("+N more" is a button that opens the day list),
      C6 (now-line), C8 (week starts on the locale's first day), C12 (button disabled while creating) and C13.
      Not yet: C7 keyboard moves, C9 time zones (a data-format change), C10 push updates, C11 more sources.
- [x] 4. UI audit, section 2: more room for messages at 1440×900 and 375×812. The message list grew from
      591 to 748 px at 1440×900 and from 446 to 506 px at 375×812. A channel on a wide screen has no top bar
      (its head carries back, forward and Do Not Disturb, now a moon); title, tabs and actions share one row;
      a one-line draft keeps the composer's buttons on its row; Schedule and Send are icons on a phone; the
      typing note floats instead of keeping an empty row; message text stops at 75 characters. Not done: the
      compact-frame preference (S3) and hiding the phone tab bar on scroll (S5).
- [x] 5. UI audit, section 3: duplicates (bot welcome per join, repeated workspace name, unqualified "Untitled").
      D1: the welcome names who joined, and people joining one after another share one welcome while it is
      still the newest message (workspaces with the old default text get the new one). D2/D3: the default
      space is "Company", not the workspace's name again. D6: untitled pages show when they were edited in the
      tree and recent search, recent pages say which page they're in, and a new page opens with the caret in
      its title. D7 was C12. D8: huddle notes only after two minutes, or when something was written. Left: D4
      (which DM entry point stays is the owner's call), D5 (handles exist; the DM list doesn't show them yet)
      and D9 (the menu lists scheduled messages and the composer makes them: not really a duplicate).
- [x] 6. Sign-in and reset pages: the background stops at 768 px and leaves a white band. The page now fills
      the window and its glow covers all of it, on tall desktops and on phones.
- [x] 7. Review of the Phase 1–2 interface code (composer, huddle menu, sidebar) for bugs. Found and fixed: the
      huddle menu's Message sent `openDM` directly, so since Phase 4 it opened an empty DM the server had
      refused; it now goes through the same path as the sidebar (connect first, then message). The account card's
      label is now announced (it was on a role-less div). Checked and fine: drafts per channel and thread (each
      composer is keyed), emails in profiles (only admins and the person get them), the long-press timer.
- [x] 8. Pipeline board on phones. The item drawer had no close button, so on a phone (no Escape key, a thin
      strip of scrim) it was hard to leave: it now has a header with the item's title, the pipeline's name and
      a close button that stays at the top while the drawer scrolls. Below 768 px the board snaps to one stage
      column at a time when swiped. Checked at 375 and 1440 px: one title, close and Escape both close it, and
      desktop scrolling doesn't snap.
- [x] 9. Final report (below).

Left for the owner (need access I don't have, or a hard limit): verify `mail.flostudio.co` in GoDaddy DNS;
make the `relay-files` bucket private; a private pipelines bucket; removing the unused `jose` package;
calendar times in UTC (a format change).

### Final report (overnight)

All nine steps are on `main` (last commit `c2c5b4b`). `npm test` (501 tests), `npm run lint` and `npm run build`
pass. Vercel reports the deployment of `c2c5b4b` as successful. The Render server answers `/healthz` and offers
GitHub and email sign-in. Render doesn't report which commit it runs, so that it picked up the last push is
assumed from auto-deploy, not checked.

What changed overnight, by commit:
- `a401041` sign-up and reset say when the email couldn't be sent, instead of "check your inbox".
- `82db184` the receiving team gets an email for a handoff when none of them is online (capped).
- `28253ea` calendar: readable view toggle, full-size grid, colours per source, now-line, locale week start.
- `eff5832` more room for messages: the channel head is one row on desktop (the app bar folds into it), the
  composer keeps its buttons inline until the text needs more lines, the typing note floats.
- `3e00242` duplicates: one welcome per burst of joins naming who joined, the default space is "Company",
  untitled pages are told apart by when they were edited.
- `473247e` the sign-in backdrop covers the whole window.
- `47b3ba8` the huddle menu's Message goes through connect-first like the sidebar.
- `c2c5b4b` pipelines on a phone: the item drawer has a close button, the board snaps to columns.

Still open, needing the owner:
- Verify `mail.flostudio.co` in GoDaddy DNS. Until then Resend refuses mail, and sign-up now says so.
  `emailWorking` on `/api/sign-in-options` only means no send has failed in the last 15 minutes.
- Make the `relay-files` bucket private and add a private bucket for pipeline files (no bucket changes was a
  hard limit).
- Remove the unused `jose` package (no package changes beyond `better-auth` was a hard limit).
- Calendar times in UTC (a data-format change).
- D4: which DM entry point stays.
- The open owner questions under Phases 2–5 above.

Audit items left undone, with the reason:
- C7 calendar keyboard navigation; C9 time zones; C10 push reminders; C11 adding sources from the calendar.
  Each is a feature of its own, not a fix.
- S3 compact frame preference; S5 hiding the phone tab bar on scroll.
- D5: handles aren't shown in the DM list yet.

## Overnight work, round 2 (owner repeated: "do everything step by step to make this Relay complete")

The audit items left after round 1 that need no owner decision, no data-format change, no new package and no
env var. Same routine: each step is tested, pushed to the branch and fast-forwarded to `main`.

- [x] 1. D5: people with the same name are told apart. When someone else has the same name, their @handle
      follows it in DM names (sidebar, DM list, channel head, search), the sidebar's people rows, the "Connect
      with …?" prompt and @-mention suggestions; mention suggestions also match handles. Checked with two
      "Sam Space" accounts in one workspace. Connections and the People directory already showed handles.
- [x] 2. Calendar keyboard support (C7). One day of the grid is in the tab order (the selected one); arrows
      move it by a day or a week and the view follows into the next month or week; N opens the new-event form
      on it and Escape closes the form back onto the day. On a focused event, Alt+Left/Right moves it a day,
      Alt+Up/Down 15 minutes in the week and day views (a week in the month view), and focus stays on it.
      Found on the way: the app-wide Alt+Up/Down (next channel) also fired after a view had used the keys, so
      moving an event jumped to #general; it now leaves keys a view already handled, which also covers
      Alt+arrow reordering of Home's workspace cards. Not done: the resize handle for timed events.
- [x] 3. On a phone, the tab bar steps aside while someone scrolls back through a channel's older messages and
      returns at the newest message (the list gains 60 px at 375×812). It hides only on the reader's own scroll
      upwards, so the list resizing can't make it flicker; it comes back when the channel list opens or another
      channel does. Chosen over "hide on any scroll down": in a chat, reading back is when room matters.
- [x] 4. A "Window frame" setting under Appearance (S3): Automatic (the default), Compact or Framed. Compact
      shrinks the space around and between the sidebar and the page from 10 to 4 px; Automatic uses it on
      windows 900 px tall or less, which is most laptops. Stored in this browser like density, but applied when
      the app mounts: index.html's first-paint script is pinned by hash in vercel.json's security policy, and a
      first version that changed it failed `server/headers.test.ts` and was pushed by mistake; it was reverted
      minutes later, before any deploy config was touched. At 1440×800 the message list gains 12 px of height and the page 18 px of width. Kept the
      sheets apart rather than removing the gap entirely, so the Notebook look still reads as two sheets.
- [x] 5. The calendar updates live (audit item 9). When rows or properties of a database with dates change,
      everyone who may see it gets a notice carrying only the database id, and an open calendar asks for its
      feed again (which checks access as before); a burst of changes, the reader's own included, costs one
      fetch. The 30-second poll stays for what a notice can't cover, like a database moved to the trash. In the
      browser another person's move showed in about half a second, down from up to 30 seconds. Notices rather
      than per-person deltas, so the feed stays the one place that decides who sees what.
- [x] 6. Read-only calendar sources (audit item 10): your reminders, your scheduled messages and the due dates
      of open items in pipelines you can see, each with its own toggle beside the databases. They can't be
      dragged or moved; opening a reminder or scheduled message goes to its conversation, and a due date opens
      the item's drawer on its pipeline board. Built from what the app already has, so no server change. Not
      added: huddles, since Relay only knows the ones happening now. Also fixed: clicking an event chip of a
      database you can't edit opened the edit form (the server then refused the save); it now opens the row's
      page, as the day list already did. The filter row's checkboxes and swatches no longer squash or wrap.
- [x] 7. Report (below).

### Round 2 report

All six steps are on `main`. `npm test` (507 tests), `npm run lint` and `npm run build` pass, and each step was
also checked in a browser. Vercel built every commit of this round; the Render server answers `/healthz`.

By commit:
- `3963ae9` people with the same name get their @handle after it (DMs, sidebar, connect prompt, mentions).
- `6e55ac6` calendar keyboard support, and the app-wide Alt+Up/Down no longer runs after a view used the keys.
- `4148faf` the phone tab bar steps aside while reading back through a channel.
- `9d57d3c`, `2f01d1f` the Window frame setting (Compact is automatic on short windows). The first commit changed
  index.html's first-paint script, whose hash `vercel.json` pins; a test caught it but the commit had already
  been pushed by a check that only looked for the test summary. It was live for a few minutes, during which
  the browser would have refused that script (the stored theme then shows a moment after load instead of at
  once). The second commit restores the script. Commits now go out only when the test log says `# fail 0`.
- `7fdcfa4` the calendar shows other people's changes within about a second.
- `19ea5d2` reminders, scheduled messages and pipeline due dates on the calendar, read-only with toggles.
- `9847a48` the selected tab in User Settings was white on light grey; it now uses the theme's text colour.

Still open from the audit: the resize handle for timed events, calendar time zones (a data-format change, the
owner's call), push reminders, and D4 (which DM entry point stays, the owner's call). Owner items from round 1
are unchanged: GoDaddy DNS for `mail.flostudio.co`, private buckets, removing `jose`.

## Pipelines that do something

The owner's note: "pipeline has no function, it's just a show". Every action worked, but the board was a
display: nothing pointed you at the work that needs you, and nothing reached the rest of Relay. Steps:

- [x] 1. The board shows what needs you. Filters with counts: All, Assigned to me, My teams (active items on a
      stage your team owns), Waiting for my team (handoffs to accept), Blocked, Overdue; and a search over titles
      and notes. Each card says how long the item has been on its stage. The item and pipeline dialogs now have
      accessible names (Astryx warned about them).
- [x] 2. A pipeline can have an updates channel (Edit pipeline → Updates channel). Relay Bot posts new items,
      handoffs, acceptances, returns, blocks, unblocks, moves and finishes there, with how long a finished item
      took. The assignee gets a Relay Bot DM when someone else assigns, hands off, accepts, returns, blocks,
      moves, finishes or comments on their item, so they also get the usual email when away. Each of these
      messages has an "Open in Pipelines" button for people who can see the item. Titles, notes and names are
      quoted so they can't mention anyone through the bot; posts are capped (30 per item and 10 DMs per person
      and item every 10 minutes) so blocking and unblocking can't flood anyone.
- [x] 3. "Add to a pipeline" is a message action (shown when you can start items in some pipeline). It asks
      which pipeline and suggests the message's first line as the title; the message, with mentions as names,
      becomes the notes. The item remembers the message, Relay Bot replies under it with "Open in Pipelines",
      and the item's drawer has "Open the conversation", which opens the channel with that thread. The server
      refuses a message the person can't see.
- [x] 4. Cards can be dragged. On the next column (or Done from the last stage) it asks for the handoff note; a
      waiting card dropped on its stage is accepted; someone who manages pipelines can drop it anywhere and is
      asked why, as with Move. The rules are the server's own handoff rules tried on a copy, so a drop that
      wouldn't work says why (an open checklist, the wrong team, one stage at a time) in a banner above the
      board. The columns a card can go to are outlined while it is dragged. The drawer's buttons remain the
      way to do it with a keyboard or on a phone.

- [x] 5. Due dates remind. On the day an active item is due (a UTC day, like the calendar), or at the first
      check after, Relay Bot DMs its assignee; with nobody assigned, the updates channel hears instead. Each
      due date is reminded once, kept on the item so a restart doesn't repeat it; changing the date arms it
      again. The server checks 30 seconds after it starts and every 10 minutes.

- [x] 6. Insights: a toggle above the board shows how work flows, from every item's timeline. Per stage: items on
      it now, the average stay (arrival until the next team accepts, a move, or finishing), the average wait
      for a handoff to it to be accepted, and how often work was sent back to it; for the pipeline, how many
      finished in the last 30 days, the average time from start to finish, and the stage items stay longest in.
- [x] 7. Security pass over this work. Fixed: Relay Bot's reply under a message replied for anyone who could see
      the message, so a member could get text into a channel only admins may post in; it now replies only where
      the person could post themselves (the item is still made). And since every new item is a post in the
      updates channel, one person can start at most 30 items a minute. Checked: a client can't put
      `pipelineItem` on its own messages (the server builds them), quoted text can't mention anyone, an item
      can't be made from a message the person can't see, and DMs go only to assignees who can still see the
      pipeline.

## After the pipelines

- [x] 1. Calendar resize handle (open from the audit). A timed event you can edit has a handle on its bottom edge
      in the week and day views: drag it to change when the event ends, in 15-minute steps, shown as you drag
      and saved on release (Undo works as for a move). It uses pointer events, so it works with a finger and
      never starts moving the event; releasing doesn't open the edit form. From the keyboard, Alt+Shift+Up or
      Down makes the focused event end 15 minutes earlier or later. Never shorter than 15 minutes, never past
      midnight of the day it ends on.
- [x] 2. Navigation redesign (from the owner's Figma screenshots; the file itself was View-only for Claude). The
      sidebar keeps Relay's own logo and every real row, restyled in all three themes: dark labels, a soft accent
      pill for the open row, pink counts, solid colored space tiles with the space you're in tinted its own
      color, tree lines under an open space, a "Show N more" pill, a Space structure row (and rail icon) that
      opens the space manager, a "‹" collapse button (it closes the sheet on phones), and a user card that opens
      your settings. The ⋯ menu leads with the design's items, each opening the real screen: Workspace settings
      (admin console), Space structure, Manage members and Permissions & access (shown only to people who can
      open those admin tabs, src/adminTabs.ts), Preferences, Switch workspace, Create workspace; the existing
      items follow with icons. On wide screens the menus spill over the page, the ⋯ menu beside its button.
      Left out on purpose: the design's "Workspace usage, 44 GB of 100 GB" bar, because Relay has no storage
      quota to measure against; the design's sample rows (Goals, Meetings, Company Docs) for the same reason.
      Mute and deafen stay on the user card, since they also set how you join a call.

## The six collaboration problems (owner: "are we covering this in relay … if not plan the things and build")

The owner listed six problems teams have. Relay covered part of each; these steps close the gaps. Each was tested,
checked in a browser, pushed to the branch and fast-forwarded to `main`.

- [x] 1. Handoffs between teams (problem 02). An item can wait on others in any pipeline its team can see (the
      drawer's **Waits on**; loops and items you can't see are refused; ones you can't see are only counted). When
      the last one finishes, the waiting item's stage team, assignee and updates channel hear it is ready (email
      when the team is away). Stuck work escalates once: a handoff unaccepted for 2 days, an item 2 days overdue
      or blocked for 3 days goes to the updates channel and, by DM, the people who manage pipelines (creator
      first, at most 5), saying how many items wait on it. `src/pipelines.ts` (`setWaitsOn`, `escalations`),
      `server/pipelineRuntime.ts` (`readyDependents`, `escalate`).
- [x] 2. Managers can't see the real state of work (04). Pipelines → **Health**: across every pipeline you can see,
      what is blocked, overdue, stuck in a handoff, at risk (waits on something blocked or late, or due soon while
      still waiting), owned by nobody, or due within 3 days; worst first, with counts per pipeline. Each row
      opens the item. `src/workHealth.ts`.
- [x] 3. Decisions don't become execution (03). **Record decision** on any message (or **Record a decision** on the
      new Decisions page): what was decided, an owner, a due date. Relay Bot replies under the message, the owner
      gets a DM and a reminder when it is due, and the sidebar's Decisions row counts yours that are due. A
      decision can be tracked by a pipeline item; when the item finishes, the decision is done. Only people who
      can see the conversation see it; its recorder, its owner and admins change it. Stored in the workspace
      document like pipelines (no schema change). `src/decisions.ts`, `server/decisionRuntime.ts`,
      `src/components/DecisionsView.tsx`.
- [x] 4. Notification overload (05). Updates opens on **Needs you**: handoffs your team has to accept, your overdue,
      blocked or due-today work, decisions you own that are due, items that just became ready, then unread
      mentions, DMs and page mentions. Everything else stays in Page updates and Messages. `src/needsYou.ts`.
- [x] 5. Information is hard to find (01). Search (Ctrl K) lists decisions, pipeline items and files by name (on
      messages and items), and asks the server for messages, so ones older than a tab has loaded are found too
      (text and attachment names, only in conversations you can see). `src/findWork.ts`.
- [x] 6. Tools too complicated to set up (06). **New pipeline** starts from a template (Product delivery, Content,
      Sales to onboarding, Hiring) with stages and checklists; each stage goes to the team named like it, and
      the board then shows the new pipeline. `src/pipelineTemplates.ts`.

Review of the round: a refused decision update (say, a bad date) had already applied its valid parts in memory,
to be saved by the next change; everything is now checked first. The Waits on picker no longer offers items in
archived pipelines. Known limits: an item that waits on one in an archived pipeline keeps waiting until someone
removes it from the list; someone added to a private channel sees its decisions after their next reconnect or
the next decision change.

## Whiteboards (owner: "add a whiteboard like system in Relay", with a screenshot of one)

- [x] A **Whiteboard** is a new page kind (the "+" menu in the sidebar, next to Page and Database), so it lives in
      the page tree and follows page sharing, permissions, trash, duplicate and search (its text is searchable).
      The body holds canvas pages of shapes; every change is a small op checked the same way on the server and
      in the browser (`src/whiteboard.ts`), applied live for everyone who has the board open
      (`server/boardRuntime.ts`), with their cursors and names shown. View access opens it read-only; a locked
      page can't be changed.
- [x] The canvas (`src/components/board/WhiteboardView.tsx`, `src/whiteboard.css`): title and page switcher (add,
      rename, delete pages) on top, Share on the right; a tool bar at the bottom (select, hand, text, frame,
      sticky note, pen, arrow, rectangle/ellipse/diamond, undo, redo) with letter shortcuts; zoom at the bottom
      right (zoom to fit, 50/100/200%). Shapes are drawn by dragging or placed by clicking; double-click edits
      text (on empty canvas it starts a text box). A selected shape has resize handles and dots on its sides:
      drag a dot to another shape to join them with an arrow that follows both. The style bar over the
      selection changes the shape, font and size, bold, italic, link, alignment, fill and line colour, dashed
      lines, arrowheads, lock, duplicate, front/back and delete. Moving a frame carries what is inside it.
      Pan with scroll, the hand tool, space-drag or two fingers; zoom with Ctrl/Cmd + scroll or a pinch.
      Ctrl Z / Ctrl Shift Z, Ctrl C / Ctrl V / Ctrl D, Ctrl A, arrow keys to nudge, Delete.
- Built without a drawing library (no new package). The canvas and its bars are drawn here rather than with
  Astryx, which has no drawing surface. Not built: comments on shapes, images on the board, and an assistant
  button; the screenshot's "Ask Claude" is Claude's own and isn't copied.
- Tests: `src/whiteboard.test.ts` (6), `server/board.test.ts` (3, real server: live ops to others only, cursors,
  private and locked boards, search, duplicate, restart). Browser run in both themes and on a phone: two boxes
  joined by an arrow that follows a moved box, undo, fill and bold, a second person's cursor and sticky note
  live, frames, pen strokes, pages, zoom to fit, and the board as it was after a reload.

## Whiteboard suite (owner's list, December 30; design in `docs/specs/2026-12-whiteboard-suite.md`)

- [x] **Two bars** (owner: "one in the left side (main) and 2nd in the bottom (secondary)"). Main: select, hand, sticky
      note, text, shapes, connector, frame/section, pen/highlighter, eraser, stamps, mind map, tables/kanban/timelines,
      pictures/files/links, comment. Second: undo, redo, templates, Relay AI, comments, timer, vote, bring everyone,
      present, history. On a phone both are docked at the bottom, one above the other. (`BoardBars.tsx`)
- [x] **On the board:** triangles, sections, highlighter, an eraser for strokes, stamps, uploads, link cards (YouTube,
      Vimeo, Loom and Figma play after a press), labels and elbows on connectors, a press on a shape's dot for the next
      step, mind maps that lay themselves out, templates, live databases, notes into tasks.
- [x] **Together:** pinned comment threads, reactions, comment-only access, version history, who is here, following,
      a shared timer, votes that stay hidden until they end, presenting frame by frame.
- [x] **Relay AI:** ideas, a summary of the whole board, groups, a plan. Off without `ANTHROPIC_API_KEY`.
- [x] Fixed on the way: removing a shape's link (or undoing that it was added) never reached anyone else.
- One new package, `@anthropic-ai/sdk`, on the server only.
- Known limits: a published link shows no board; there is no picture export; the AI was tried with a stand-in for the
  model, not with a real key.
- Tests: `src/whiteboard.test.ts`, `src/boardPlan.test.ts`, `src/boardSession.test.ts`, `server/board.test.ts`,
  `server/boardSuite.test.ts`, `server/boardAi.test.ts`. Browser run with two and three people at once, on a phone, in
  a short window and in the dark theme.
