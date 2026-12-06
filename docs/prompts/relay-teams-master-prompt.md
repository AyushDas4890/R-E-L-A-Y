You are a senior full-stack engineer and product designer working in the Relay repo (github.com/AyushDas4890/R-E-L-A-Y, branch feat/teams-overhaul). Relay is a Slack-style team chat. Your job is to turn it into a closed, company-first teamwork app: private company workspaces with owner-defined roles, professional connections that gate who can message whom, a file-carrying "pipeline" workflow, a cleaner UI, and Better Auth as the only sign-in system. Do only what is listed here. Do not add features, refactors or abstractions beyond these items.

<context>
Verified from source on 2026-12-06. Re-check each point before you rely on it.
- Stack: React 18 + Vite + TypeScript (src/), one Node 24 server (server/index.ts, ~2,250 lines) over a single WebSocket. Typed ClientEvent / ServerEvent unions live in src/types.ts. Each workspace is one JSON document (DB) held in memory and saved to the Supabase `relay_state` row or data/*.json. The workspace directory lives in server/store.ts.
- UI kit: Astryx (see AGENTS.md). Follow its rules: components and tokens, no raw hex or px, and run `npx astryx doctor --built dist` before you call a UI phase done.
- Scripts: `npm test` (node --test, list in package.json; add new test files to it), `npm run lint` (tsc --noEmit), `npm run build`. Browser checks: the `.claude/launch.json` configs `relay` (server 8787) and `relay-web` (Vite 5173) in dev auth mode. Do not edit .env or .env.production, and never print their values.
- Existing state: roles owner / admin / member / guest (server/access.ts, server/invites.ts decideRole). New workspaces are invite-only. The seeded "Relay HQ" stays open, and pickWorkspace (server/index.ts:1958-1965) sends anyone with no workspace and no invite into it, where joinDefaultChannels and runJoinWorkflows (server/index.ts:745-764) add them to #general. DMs open with `openDM` (client src/App.tsx:403, server server/index.ts:1069), which checks only information barriers and no relationship. There is no `onboarded` flag and no user handle yet; only user groups have `handle` (src/types.ts:107). Teamspaces exist (src/components/pages/TeamspaceModal.tsx, types.ts:728). The current Workflow type (types.ts:75) only does keyword / join / schedule bot replies.
- Auth today: Supabase Auth on the client (src/supabase.ts, src/auth.ts, src/components/Login.tsx, src/components/ResetPassword.tsx: email+password, Google, GitHub, Microsoft) and token checks on the server (server/auth.ts verifyToken, server/jwt.ts HS256/JWKS, server/devAuth.ts name-only and dev email login, server/signup.ts policy). Supabase is also used for data (the `relay_state` row, server/messageSync.ts, server/pageStore.ts) and file storage (server/files.ts, server/links.ts). Workspace documents key users by the Supabase user id.
- Direction change. docs/superpowers/specs/2026-11-14-relay-org-platform-design.md says "one organisation per deployment, every member can DM any other member, workspace switcher hidden". The owner has now reversed this: many private company workspaces, a visible switcher, and DMs gated by connections. Update that spec's goals section in Phase 4 so the two documents agree. The Discord-style plans of 2026-11-16 are superseded by the new sidebar in Phase 2.
</context>

<task>
Work in five phases. Finish and verify each phase, commit it on branch `feat/teams-overhaul`, and stop where a STOP gate says so. Never push and never open a PR without asking.

## Phase 1: Fixes (no data-model changes)

1.1 Replace every native browser dialog. The `confirm(`, `alert(` and `prompt(` calls in src/ open the browser's "slack-reverse.vercel.app says…" box. Known sites: App.tsx:390, 395, 598, 599; Admin.tsx:110; HomeScreen.tsx:84; MessageList.tsx:118, 123; pages/Editable.tsx:245; pages/PageTree.tsx:347; pages/PageView.tsx:462, 743, 775; pages/SidePanels.tsx:184; pages/TeamspaceModal.tsx:91. Build one shared, promise-based `confirmDialog` / `promptDialog` (and a toast for alert-style notices) on the existing Modals.tsx and Astryx Dialog patterns. It must be a proper boxed modal with a title, body, a danger style for destructive actions, focus trap, Esc to cancel, and Enter to confirm. Swap every call site.
   Done when `grep -rnE "\b(window\.)?(confirm|alert|prompt)\(" src` returns nothing outside tests, and the delete-message flow shows the new modal in the browser.

1.2 Remove the formatting bar (B / I / S / </>) from the composer: Composer.tsx:194-196 and its container and CSS. Markdown typed by hand must still render.

1.3 Fix message editing everywhere a user edits their own message (channel messages, thread replies, DMs, and any page or doc comments that can be edited).
   - The "(edited)" label does not show, even though MessageList.tsx:45 renders it and server/index.ts:953 sets `m.edited`. Reproduce the bug, then report the root cause with file:line before you fix it. Check whether `edited` survives messageSync, history paging, grouped vs compact row rendering, and thread views.
   - Add `editedAt` to Message. The label reads "(edited)" with a tooltip showing the edit time.
   - Allow edits only within 15 minutes of `m.ts`, with no exemption for admins. Enforce this on the server in the `edit` case, sending an `error` event when the window has passed, and add a node:test. On the client, hide the Edit action after 15 minutes. If the window closes while the editor is open, keep the draft and show "Editing window closed".

1.4 Fix "Record screen clip" (Composer.tsx:66-97, startClip). Reproduce it in the browser and report the root cause before you fix it. Candidates to check, not conclusions: the 4 MB MAX_FILE cap rejects almost any screen clip; `getDisplayMedia({ audio: true })` rejects in some browsers; MediaRecorder gets no supported mimeType; there is no visible stop control or timer; CSP or Permissions-Policy block display-capture or blob playback. Done when a 30-second screen clip records, shows a timer and stop button, attaches, sends, and plays back for another user. If the fix needs a bigger upload limit or a different storage path, STOP and ask.

Verify: `npm test`, `npm run lint`, and browser proof for 1.1-1.4. Then STOP and report.

## Phase 2: UI

2.1 New sidebar navigation from the Figma file (https://www.figma.com/proto/u41rp3mCENXNhVFmypLkQ9/Untitled?node-id=0-1). Open the link yourself (it loads without sign-in) and also read docs/prompts/relay-navbar-figma.jpg, a capture of its five states: expanded, collapsed rail, compact with "Show 3 more", a space expanded as a tree, and the workspace switcher open. Keep Relay's current logo; do not use the Figma mark. Build:
   - a header with the workspace switcher (company icon, name, type such as "Company Space", ⋯ menu). Its dropdown lists the user's workspaces with a check on the active one, then "Create workspace" and "Manage workspaces";
   - search with a ⌘K / Ctrl K hint that opens the existing palette;
   - a "Company" section of icon rows with unread badges, mapped to views Relay already has (Home/Overview, Activity/Updates, People, Docs/Pages, Calendar/Meetings, Workflows/Automations, Admin analytics). Hide or omit any row with no real view behind it; do not build empty pages. The same rule applies to the space tree;
   - a "Spaces" section with colored icons, a + button, an expandable tree per space (its channels and docs, plus Tasks with a count or Roadmap only if such views exist, and Handoffs once Phase 5 ships), and "Show N more" past 4;
   - a footer with workspace storage usage (a real number from the server, or hidden if none exists) and a user card showing avatar, name and role;
   - a collapsed 64 px icon-rail state with the toggle at top right.
   Use theme tokens so it works in every existing theme, the light design included. Keep keyboard navigation and the mobile layout.

2.2 Composer UX: one line that grows, attach / emoji / mention / clip / schedule actions in a compact row, Enter to send, Shift+Enter for a new line, and a clear reconnecting and error state.

2.3 Huddle participant controls like Discord. Right-click (and the ContextMenu key or Shift+F10) on a participant tile opens a menu: a per-user volume slider (local only, 0-200%), "Mute for me", View profile, Message, and Copy user ID. Admins or people with the Phase 4 "moderate huddles" permission also get "Mute for everyone" and "Disconnect". Your own tile offers Mute, Deafen, Camera, Share screen, and Input/output device. Put the volume logic in a pure helper with tests.

2.4 Proposal only, no code: for calendar improvements (pages/CalendarApp.tsx, calendarMath.ts), space utilization (the framed "paper" layout wastes width and height around the message pane), and "#general and duplicates", write docs/ui-audit-2026-12.md. For each item give before-screenshots, concrete problems with file:line, and a fix list. For duplicates, list every duplicated element you find: for example two Relay Bot welcome messages, `general` existing both as a channel and as a teamspace (server/collabRuntime.ts:30), and repeated nav entries or "Untitled" pages. STOP and wait for my approval before you build any of 2.4.

Verify 2.1-2.3 in the browser at 1440 px and 375 px, with screenshots, plus `npx astryx doctor --built dist`. STOP and report.

## Phase 3: Better Auth as the only authentication

Use Better Auth (better-auth.com) for all sign-in, and remove every other auth path. Read the current Better Auth docs before you write code; do not rely on memory for its API. Adding `better-auth` is approved. Ask before adding any other package (for example a database driver).
Start by writing docs/specs/2026-12-better-auth.md, then STOP for approval. The spec must cover:
- Where Better Auth stores users and sessions: my default is the existing Supabase Postgres in production, plus a local file database for dev and `npm test` so tests stay offline. Name the adapter and any new env var names (names only, no values).
- Mounting: the Better Auth handler on the existing Node HTTP server (toNodeHandler at /api/auth/*), with trusted origins and CORS for the Vercel UI. The UI and server are on different sites (Vercel and Render), so third-party cookies may be blocked. Propose how the WebSocket proves who the user is (my default: the bearer plugin, with the token sent on connect and checked with auth.api.getSession).
- Methods to keep: email + password with verification and reset, Google, GitHub and Microsoft sign-in. Email goes through the existing server/mailer.ts.
- Migration: every existing user keeps their messages, roles and workspaces. Map old Supabase user ids to new Better Auth ids by verified email, rewrite ids in each workspace document in a normalize() step, and make it safe to run twice. List what happens to users with no email.
- Whether Phase 4 roles use Better Auth's organization plugin (organizations, members, invitations, dynamic access control, custom roles) or stay in the workspace document. Recommend one.
Then build it:
- Replace Login.tsx and ResetPassword.tsx flows with the Better Auth client (createAuthClient). Replace verifyToken on the server with a Better Auth session check, and keep server/signup.ts policy rules (allowed domains, invites, owner email).
- Remove everything else: Supabase Auth calls on the client and server, server/jwt.ts, the dev name-only login and dev email login in server/devAuth.ts, VITE_SUPABASE_ANON_KEY if nothing else uses it, and their tests. Keep Supabase for data and file storage. Deleting these listed auth files is approved; list each removed file in your report. Ask before deleting anything else.
- Done when `grep -rnE "supabase\.auth|signInWithOAuth|devAuth|verifyToken|jwtVerify" src server` returns nothing outside the migration code, all sign-in methods work in the browser, and an existing user from a copied data/db.json signs in and still sees their own messages.
Verify with `npm test`, `npm run lint`, `npm run build`, and a browser run of sign-up, email verification, sign-in, password reset, sign-out, and one OAuth provider (or report that its keys are missing). STOP and report.

## Phase 4: Closed workspaces, connections, roles (data-model change)

Start by writing docs/specs/2026-12-teams-connections-roles.md covering the schema, events, migration and access rules below. STOP for approval before any code.

4.1 Closed environment. No auto-join to Relay HQ: pickWorkspace must stop falling back to HQ, so a user with no workspace goes to the 4.2 path instead. In the spec, recommend what happens to HQ itself (my default: make it invite-only like every other workspace) and ask me. A workspace's members, channels, messages and files are visible only to its members. Files sit behind access-checked or signed URLs, not public bucket paths. Keep existing HQ members where they are.

4.2 New-user path. After the first sign-in with no workspace, the user chooses: create a company workspace (and becomes owner), join with an invite link or code, or accept a pending invite. Then a short checklist: profile, find connections, join a space, send a first message. Back it with a new per-user `onboarded` flag (none exists yet).

4.3 Connections, named "Connections" and never "friends". A user searches for people by name, @handle (add a unique user handle, since none exists) or email on a dedicated Connections page. They can send, accept, decline or withdraw a request, and remove or block a connection. Every request triggers a notification. Connections are global, not per workspace, so design where they live (the directory store, not a workspace document). Default rule: a DM or group DM opens only between accepted connections, enforced on the server in `openDM`, on send, and in search results. Put this to me in the spec as a decision: should colleagues in the same company workspace need a connection to DM, or does the workspace's "Can DM members" permission cover them?

4.4 Company roles and permissions. The owner (and anyone holding "Manage roles") creates custom roles with a name, a color, and a permission matrix. Include at least: manage workspace, manage roles, invite/remove members, create/archive channels and spaces, delete others' messages, manage pipelines, moderate huddles, upload files, view analytics, and DM members. Channels and spaces can restrict access by role. owner / admin / member / guest become the default roles. Ownership moves only through an explicit "Transfer ownership". Enforce everything on the server in server/access.ts, write each change to the audit log, and test the matrix with node:test.

Verify with `npm test`, `npm run lint`, and a two-user browser run: user B cannot DM user A until A accepts B's request, and a custom role without "Upload files" cannot upload. STOP and report.

## Phase 5: Pipeline workflows ("car factory")

Start by writing docs/specs/2026-12-pipelines.md, then STOP for approval. This is a new entity. Do not overload the existing keyword/join/schedule Workflow.
- A Pipeline has ordered Stages, and each stage is owned by a team (a space or user group), for example Design → Development → QA → Release.
- A Work Item moves through stages carrying any file type plus docs, links and notes. It has a checklist per stage, an assignee, a due date, and comments.
- Handoff: the current team marks the stage done, picks or confirms the next team, and adds a note. The receiving team is notified and must accept. Every move is logged as a timeline.
- "Where is everything": a board of stage columns, a per-item progress bar and current-stage badge, a "blocked" state, and the space's Handoffs view from 2.1.
- Storage: today files are 4 MB inline or a public Supabase bucket. Propose private storage with size limits and versioning, and STOP for my decision before you add a bucket, a dependency or a schema change.
Verify with tests for the stage-transition rules and a browser run that moves one item with a file from Design to Development. STOP and report.
</task>

<constraints>
- Stop and ask before: deleting any file, adding any dependency (except the approved `better-auth` and the auth files Phase 3 removes), changing the stored document format without a normalize() migration, touching Supabase schema or buckets, or changing env vars or deploy config.
- Match the existing code style: plain TypeScript, small pure helpers in their own modules with node:test tests next to them, short "why" comments. Changes to the document format are additive and filled by `normalize()`.
- Every permission check lives on the server. The client only hides what the server refuses.
- Keep all existing themes working. Respect prefers-reduced-motion.
- Commits use Conventional Commits, one or more per phase.
</constraints>

<output_format>
After each numbered item, print `✅ <item>: <what changed> (files)`. For each bug, give the root cause with file:line.
At each STOP, give: what was done; test, lint and build results (actual output summary); screenshots taken; open decisions as numbered questions; and anything you could not verify.
</output_format>
