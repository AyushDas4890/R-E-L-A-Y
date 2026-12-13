# App gaps: what was built and the decisions behind it

Date: 2026-12-13. Branch: `feat/app-gaps`. This closes eight of the nine high-priority gaps from the Notion and
ClickUp comparison. Two-factor sign-in was left out on purpose. The product owner said to take the open
decisions without asking; each one is recorded here.

## 1. Full workspace export

- **What it holds:** "Export all data" (`exportVersion: 2`) holds the chat side as before, plus:
  - pages with their blocks, comments and databases
  - database row bodies, whiteboards and teamspaces
  - workflows, roles, pipelines, work items and decisions
- **What it leaves out:** page history snapshots.
- **Decision:** the export holds only the pages the person exporting can open. Other people's private pages stay
  out, matching how admins see pages in the app (docs/notion/plan.md, decision 3). Direct messages are still
  included, as before.

## 2. Sub-items

- **Stored:** `DbData.subItems?: { parent, children }` names two relation properties of a database to itself,
  linked two ways.
- **Turning it on:** "Add sub-item" in a row's menu turns sub-items on the first time. This needs the `edit`
  level, because it adds properties.
- **Rules (server):** one parent per row; no loops (`src/subItems.ts`). Turning sub-items off keeps the links
  as plain relations.
- **Duplicating a database:** its relations to itself now point at the copy, with row ids remapped.

## 3. Recurring tasks

- **Stored:** `RowTemplate.repeat?: Repeat`, with these fields:
  - `every`: day, week or month
  - `weekdays` and `monthDay` (31 means the last day)
  - `time` and `tzOffset`
  - optional `dueProp` and `dueIn`
  - `by` and `nextAt`, set by the server
- **Run list:** `PagesIndex.repeats` lists upcoming runs, so the 30-second clock never loads every database.
- **Decisions:**
  - Rows are made in the name of whoever set up the repeat. If that person can no longer add rows, the turn is
    skipped.
  - After downtime, one row is made, not one per missed turn.
  - A trashed database waits; once it is restored, it picks up again.
  - A duplicated database does not repeat until someone sets it up again.
- **Known limit:** times use a fixed offset from UTC (as scheduled workflows do), so a daily 09:00 moves by an
  hour across a daylight-saving change.

## 4. My tasks

- **Storage:** nothing new is stored. It is a view in the Company section.
- **Sources:**
  - database rows that name you in a person property (the server sends these and checks access)
  - channel list tasks, pipeline items and open decisions assigned to you
- **Ticking off:**
  - Ticking marks the task done where it lives: the status in the done group, or a ticked checkbox.
  - Pipeline items are finished from their pipeline.

## 5. Group DMs

- **Stored:** a channel with `kind: 'dm'`, 3 to 8 members, and an id starting `dm-g-`.
- **Decision (the rule):**
  - To start a group, you must be connected to everyone in it.
  - To start one or to post in one:
    - nobody in it may have blocked, or be barred from, anyone else in it
    - your role must allow DMs
  - Removing a connection later does not throw anyone out.
- **More decisions:**
  - Adding someone means starting a new group, so they never see older messages.
  - The same people again open the group they already have.
  - A group that shrinks below three, because people left the workspace, keeps working.

## 6. Public form links

- **Stored:** `Page.formLink?: { token, at }`. The token is the workspace id plus 18 random bytes.
- **Decision:** anyone with the link can answer, with no account. The answer becomes a row created by `form` (a
  reserved id) and runs the database's automations.
- **What is shown:** only fields a stranger can fill in. People, relations, files and computed properties are
  never shown.
- **Limits:**
  - 10 answers per caller per 10 minutes, and 300 per form per day
  - a 32 kB body, and field length caps
  - a hidden trap field that drops bot answers silently
- **The page:** plain HTML, no script. The CSP sets `form-action 'self'`.
- **Off and copies:** turning the link on or off is audited, and off works at once. A duplicate never copies
  the link.

## 7. Calendar subscription link

- **Stored:** `PagesIndex.calendarLinks: token -> userId`.
- **The feed:** `/cal/<token>.ics` gives the dated database rows that person can open now, read-only.
- **Reset:** "Make a new link" ends the old one at once.
- **Decision:** a read-only feed only. Two-way Google or Outlook sync would need app registrations with Google
  and Microsoft and is left for later.
- **Known limit:** reminders, scheduled messages and pipeline due dates show in Relay's calendar but not in the
  feed.

## 8. Installable app and push notifications

- **Install:** a web app manifest, icons drawn from the logo, and `public/sw.js`. The worker only shows
  notifications and caches nothing.
- **Stored:** `DB.pushSubs: userId -> PushSub[]`, per workspace, five per person at most.
- **When a push goes out:** for a mention or a DM, when the person has no tab open. The email rules apply:
  muted channels and Do Not Disturb are respected.
- **Decisions:**
  - Added the `web-push` package rather than hand-written encryption.
  - Signing out ends the browser's subscription. One browser serves one person: subscribing it removes it from
    anyone else.
  - Push on in a browser means on in every workspace it opens.
- **Environment:** `RELAY_VAPID_PUBLIC_KEY`, `RELAY_VAPID_PRIVATE_KEY` and `RELAY_VAPID_SUBJECT`. Push is off
  until both keys are set (see `.env.example`).
- **Not tested:** real delivery to a phone was not tested; the test browser denies notification permission.

## Routes

- **Routes added:**
  - `/form/<token>` and `/cal/<token>.ics` (server)
  - `/api/push-key`
- **Wiring:** `vercel.json` and the Vite dev proxy pass them through to the server.
- **Rate limits:** the new socket events have costs in `server/guards.ts`.
