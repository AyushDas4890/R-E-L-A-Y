# Relay documentation

Relay is one place for a team's chat, docs, tasks and calendar. Channels and direct messages sit beside pages, databases, whiteboards, a calendar, pipelines that move work between teams, and a record of decisions. Relay Bot follows up with reminders, recaps, answers and workflow replies.

- **The app:** [slack-reverse.vercel.app](https://slack-reverse.vercel.app)
- **The public site and help center:** [relay-landing-page-five.vercel.app](https://relay-landing-page-five.vercel.app)
- **Source:** [github.com/AyushDas4890/R-E-L-A-Y](https://github.com/AyushDas4890/R-E-L-A-Y)

This document describes every feature as the code at `main` behaves (December 2026). Where a feature has a limit, the limit is stated. Section 22 lists what Relay does not do.

---

## Contents

1. [Accounts and signing in](#1-accounts-and-signing-in)
2. [Workspaces, Relay HQ and your personal home](#2-workspaces-relay-hq-and-your-personal-home)
3. [Finding your way around](#3-finding-your-way-around)
4. [Channels and direct messages](#4-channels-and-direct-messages)
5. [Writing messages](#5-writing-messages)
6. [Relay Bot](#6-relay-bot)
7. [Workflows](#7-workflows)
8. [Huddles: voice, video and screen sharing](#8-huddles-voice-video-and-screen-sharing)
9. [Pages](#9-pages)
10. [Databases](#10-databases)
11. [Calendar](#11-calendar)
12. [Whiteboards](#12-whiteboards)
13. [My tasks](#13-my-tasks)
14. [Pipelines](#14-pipelines)
15. [Decisions](#15-decisions)
16. [Notifications](#16-notifications)
17. [Search](#17-search)
18. [People, profiles and connections](#18-people-profiles-and-connections)
19. [Appearance, shortcuts and devices](#19-appearance-shortcuts-and-devices)
20. [Administration](#20-administration)
21. [You and your data](#21-you-and-your-data)
22. [What Relay does not do](#22-what-relay-does-not-do)
23. [Limits at a glance](#23-limits-at-a-glance)
24. [For developers: how Relay is built and run](#24-for-developers-how-relay-is-built-and-run)

---

## 1. Accounts and signing in

**Ways to sign in**
- **Email and password.** Choose Create account, enter your email and a password, then open the link in the confirmation email. Forgot password sends a reset link to `/reset`.
- **GitHub.** Available on the live app.
- **Google and Microsoft.** Built in, but each one appears only when the server has that provider's keys. The live app does not have them yet.

**Invite codes.** If someone sent you an invite code, enter it on the sign-in page. You join that workspace with the role the invite gives.

**Who becomes owner.** On a new server, the person whose email matches `RELAY_OWNER_EMAIL` becomes owner on first sign-in. Without that setting, the first person to sign in becomes owner.

**Terms.** If an admin has set workspace terms, everyone must accept them before using the workspace.

## 2. Workspaces, Relay HQ and your personal home

**Workspaces.** A workspace is one team's space: its people, channels, pages, databases, pipelines and decisions. You can belong to several. Create one, switch between them, rename one you own, or leave one from the workspace menu at the top of the sidebar. There is no directory for finding open workspaces; you join with an invite.

**Relay HQ** is the default workspace on a fresh server. It is invite-only.

**Personal home.** Outside any workspace you have your own Home screen with a notepad for notes, to-dos and links that only you see.

**Spaces and teamspaces.** Inside a workspace, pages are grouped into spaces:
- **Company space:** everyone in the workspace (guests excluded).
- **Teamspaces:** open (anyone can join), closed (members add people) or private. A teamspace can be limited to certain roles.
- **Private:** pages only you can see.

## 3. Finding your way around

**The sidebar** has three parts.
1. **Company rows:**
   - **Overview:** the workspace home with recent pages and upcoming items.
   - **My tasks:** everything assigned to you (section 13).
   - **Updates:** your Inbox of mentions, comments, shares, reminders, assignments, access requests and pipeline items (section 16).
   - **Messages:** direct messages and group conversations.
   - **People:** the workspace directory.
   - **Huddles:** calls in progress.
   - **Calendar** (section 11).
   - **Later:** messages you saved.
   - **Workflows** (section 7).
   - **Pipelines**, with a badge for what your team needs to do (section 14).
   - **Decisions** (section 15).
2. **Spaces:** the page tree of each space.
3. **Channels and direct messages,** with sections you can make, starred channels at the top, and drag to reorder.

**Command palette.** Press Ctrl K (⌘K on a Mac) to search and jump anywhere (section 17). Type `>` to run a command instead.

**On a phone** (screens up to 768 px wide), the sidebar becomes a drawer and a bottom tab bar holds Home, DMs, Activity, Later and You.

## 4. Channels and direct messages

**Channels**
- **Public channels** anyone in the workspace can find and join. **Private channels** only their members see.
- Any member who is not a guest can add people to a channel.
- **Admins-only posting:** a channel can be set so only admins post, for announcements.
- **Role-restricted channels:** an admin can limit a channel to certain roles.
- **Topic:** set it with `/topic`.
- **Channel canvas:** one shared document per channel for plans and notes. It autosaves; if two people edit at the same time, the last save wins.
- **Task list:** every channel has a To do / In progress / Done board. Each task has an owner and a due date.
- **Per-channel notifications:** All messages, Mentions only, or Mute (section 16).

**Direct messages (DMs)**
- A DM needs three things together: you are connected with the person (section 18), your role allows DMs, and no information barrier separates you.
- **Group conversations:** choose New group in Messages and pick two to seven of your connections, for a group of up to eight people including you. Only the people in it can read it. The conversation is named after its members ("Bob and Cat").

## 5. Writing messages

**Formatting.** Bold, italic, strike, inline code, code blocks, lists and quotes, with Markdown-style shortcuts.

**Mentions.** Type `@` and pick a person, or a user group by its handle (for example `@designers`), to notify them.

**Threads.** Reply to any message to start a thread in a side panel. The channel shows the reply count and the time of the last reply, so the channel itself stays short. A thread can be summarized.

**Reactions, pins and saving**
- React with emoji.
- Pin a message to the channel; pinned messages are listed in the channel details.
- Save a message for later; it appears under Later.

**Editing and deleting.** You can edit your own message for 15 minutes after sending it, and delete it at any time.

**Scheduled messages.** Schedule a message to send in 1 minute, 30 minutes, 1 hour, 3 hours or tomorrow. There is no custom time.

**Files.**
- Up to 5 files per message.
- Each file up to 4 MB, and up to 8 MB per message in total.
- The first link in a message gets a preview.

**Voice and screen clips.** Record a clip of up to 2 minutes and 4 MB, then send it like a file. There is no transcript.

**Slash commands**

| Command | What it does |
|---|---|
| `/remind me <what> in <time>` | Relay Bot reminds you. `/remind #channel <what> in <time>` posts the reminder in a channel. |
| `/topic <text>` | Sets the channel topic. |
| `/huddle` | Starts a huddle in this conversation. |
| `/summarize` | Relay Bot posts a summary of the channel, in the channel. |
| `/recap` | Relay Bot sends you a recap of the channel in your DM with it. |
| `/explain <term>` | Relay Bot explains a term from how it is used in the messages you can see. |
| `/shrug`, `/me` | Classic chat shortcuts. |

**Flagging.** Flag a message to send it to admins for review (section 20).

**Typing and unread.** You see who is typing. Unread markers and your read position follow you across devices. Older history loads as you scroll up.

## 6. Relay Bot

Relay Bot is the workspace's helper. It is listed under Apps and has its own DM.

**What it does**
- **Reminders** set with `/remind`. It confirms in relative time ("in 2h"); the `#channel` form gives a clock time.
- **Summaries and recaps** of channels and threads, and summaries of text files.
- **Answers from your messages:** ask it in its DM, or @mention it in a channel. It searches messages you can see and answers with the best match.
- **Huddle notes** after a call (section 8).
- **Workflow replies** (section 7) and **pipeline updates** in a pipeline's updates channel (section 14).

**How it works.** Relay Bot has no AI model. Summaries, answers and action items come from keyword search and text extraction. It answers only in its DM, when @mentioned, or through workflows.

**Page Assistant.** On a page, the assistant panel summarizes the page and pulls out action items, the same way.

## 7. Workflows

A workflow makes Relay Bot reply on its own. Open Workflows to build one, or start from a template (stand-up, incident triage, IT help desk, design welcome and others).

**Triggers (one per workflow)**
- **Keyword:** a message containing a word or phrase, such as `!incident`, in any channel or one channel. Keywords match whole words and ignore case, so `!it` does not fire on `!items`.
- **Someone joins a channel.**
- **A schedule:** every weekday or every day at a time. Scheduled workflows are checked every 20 seconds and post within a 5-minute window of the time.

**Reply.** The message Relay Bot posts. Keyword workflows reply in a thread under the trigger message; join and schedule workflows post in the channel.

**Branch.** Optionally, one condition: if the trigger message contains certain text, post a second reply instead. For example, a help-desk workflow can answer "password" questions differently.

**Who can change them.** Any member can publish their own workflow. Only its creator or an admin can edit or turn it off. A turned-off workflow stays quiet.

## 8. Huddles: voice, video and screen sharing

**Starting one.** Press the headphones button in any channel or DM header, or type `/huddle`.

**In a huddle**
- Up to 6 people, peer to peer in the browser (WebRTC). A relay (TURN) server is used when a direct connection is not possible.
- Voice, video and screen sharing. Screen sharing is not available on phones.
- Minimize the call into a small player you can drag around while you keep working.
- Change each person's volume. Moderators can mute or disconnect someone.

**Huddle notes.** When a huddle ends, Relay Bot posts a note with how long it lasted, who joined, and action items matched by keyword. It posts only if the call lasted 2 minutes or more, or people chatted during it. There is no recording or transcript.

## 9. Pages

Pages are documents made of blocks, like Notion. They live in a space's page tree and can be nested inside each other.

**Writing**
- **Slash menu:** type `/` to insert a block.
- **Blocks:** text, headings 1 to 3, bulleted, numbered and to-do lists, toggles, quotes, callouts, dividers, simple tables, code blocks (with a language picker and copy button; no syntax colouring), images (upload or link), files, bookmarks, a table of contents, breadcrumbs, two columns, and equations (shown as plain text).
- **Databases inside pages:** an inline database, or a linked view of one that already exists (section 10).
- **Block handle:** drag to move, turn into another block type, colour, duplicate, copy a link to the block, or delete.
- **Markdown shortcuts** as you type, plus undo and redo.
- **Mentions:** `@` a person, a page or a date. `[[` links to another page.
- **Date reminders:** in a page, set a reminder for in 1 hour or tomorrow at 9:00.

**Page settings.** Icon and cover, font, small text, full width, and lock (stops accidental edits).

**Page tree.** Move, rename, duplicate, copy link, add to favorites, delete. Deleted pages go to trash, where they can be restored. Trash is not emptied automatically.

**Templates.** Start a page from the template library.

**Working together**
- **Live co-editing:** everyone sees changes and cursors as they happen.
- **Comments** on a page or a block, with replies, mentions and resolve.
- **Suggested edits** that the page's editors accept or reject.
- **Version history:** the last 25 versions are kept, and any of them can be restored.
- **Verified pages:** mark a page as verified for 90 days, so readers know it is current.

**Sharing**
- **Share** a page with people, a group or the whole workspace, at one of four levels: view, comment, edit or full access.
- A page inherits its parent's access unless you turn that off.
- People without access can request it; the owner gets the request in their Inbox.
- **Publish to the web:** a read-only public link. Visitors can read without signing in. They don't see comments, names or history, and they can't edit.
- Information barriers (section 20) also apply to page sharing.

**Import and export**
- Import a Markdown file as a page, or a CSV file as a database (Templates → Import).
- Turn a channel canvas into a page, or a channel task list into a database.
- Export a page as Markdown.

## 10. Databases

A database is a table whose rows are also pages. Open a row to see it as a page with its properties at the top.

**Properties (columns)**
- Text, number, select, multi-select, status (with To do, In progress and Done groups), date, person, checkbox, URL, email, phone.
- Created time, created by, last edited time, last edited by, and an auto-numbered ID.
- **Relation** to another database (one-way or two-way) and **rollup** to summarize related rows.
- **Formula.**
- **Button:** clicking it in a row sets a value or notifies someone.
- **Files** (pasted https links; no upload) and **place** (plain text; no map).

**Views.** One database can have many views: **table, board, list, gallery, calendar, timeline, chart** (bar, line or donut) and **feed**.
- Each view has its own filters (with and/or groups, two levels deep), sorts and grouping. Grouping works in table and board views.
- Search inside a view, footer calculations, and up to 10 conditional colour rules.
- Your view changes stay yours until you choose **Save for everyone**.

**Rows**
- Drag rows to reorder. Deleted rows go to the database's trash and can be restored. A database can be locked.
- **Sub-items:** choose Add sub-item on a row to break it into smaller rows. Sub-items sit under their parent row.

**Row templates.** Save a set of property values once, then pick the template from the arrow next to New to start a row with those values filled in.

**Repeating rows.** Make a template repeat every day, on chosen weekdays, or monthly on a day, at a set time. Relay adds the row by itself. Database settings show when it runs next, for example "Every Mon, Thu at 14:30, next Thu 18 Dec, 14:30".

**Automations.** In database settings, choose Automations. When a row is added or a property changes, Relay can set another property or notify someone, with several actions per rule. Automations do not trigger each other, and there is no schedule trigger.

**Forms**
- Choose Form in database settings, pick the fields and which are required, and set the submit label. Each answer becomes a new row and runs the database's automations.
- **Inside Relay:** signed-in members fill it in.
- **Public form link:** turn it on to let anyone with the link answer, without an account. They see only simple fields: text, numbers, choices, dates, a checkbox, links and contact details. People, relations, files and computed fields never show. Answers are rate-limited, oversized answers are refused, and a hidden field catches bots. Make a new link at any time to stop the old one working.

**CSV.** Import a CSV as a database, and export any database as CSV.

## 11. Calendar

Open **Calendar** from the sidebar. It shows every dated row from the databases you can open, in **month, week and day** views.

- Drag an item to another day to change its date. Drag its edge to change how long it runs. Items can also be moved with the keyboard.
- Choose which databases show.
- Read-only layers show your reminders, scheduled messages and pipeline due dates.

**Subscribe in another calendar app.** Choose Subscribe to get a private link that Google Calendar, Outlook or Apple Calendar can subscribe to "from URL". It shows the dated items you can open in this workspace and refreshes about every hour. Dates without a time are all-day events. Anyone with the link can read it, so keep it private; Make a new link stops the old one.

## 12. Whiteboards

A whiteboard is a page you draw on together. Add shapes, sticky notes, pen strokes, arrows and text. Use frames to group parts of the board. Everyone sees each other's cursors live.

## 13. My tasks

**My tasks** gathers everything assigned to you, wherever it lives:
- database rows with you in a person property (only from databases you can open);
- channel task-list items;
- pipeline items you are on;
- open decisions you own.

They are grouped **Overdue, Today, Next 7 days, Later** and **No due date**. Finished work drops off the list. Select a task to open it where it lives. Pipeline items can't be ticked off here; finish them from the pipeline.

## 14. Pipelines

A pipeline is a line of teams. An item is one piece of work moving down the line. Each stage belongs to one team: the team ticks its checklist, then hands the item off to the next team, who accepts it or sends it back.

Use it when work passes between teams, for example Design → Development → QA → Release, or Sales → Onboarding.

### 14.1 Words used

| Word | Meaning |
|---|---|
| **Stage** | One step of the pipeline, owned by one team (a user group, a teamspace, or Everyone). |
| **Item** | One piece of work. It is on exactly one stage at a time. |
| **Checklist** | The checks a stage must tick before handing the item off. Each item gets a copy when it arrives. |
| **Hand off** | Ask the next team to accept the item. On the last stage this is **Finish**, which moves it to Done. |
| **Accept** | The receiving team takes the item on. It moves to their stage and gets their checklist. |
| **Send back** | The receiving team refuses it, with a reason. The reason stays on the item until it is handed off again. |
| **Take back** | The sending team cancels a hand-off that hasn't been accepted yet. |
| **Blocked** | Stuck on something outside the team, with a reason everyone sees. |
| **Needs first** | Other items this one depends on. The team is told when they are finished. |

### 14.2 The tabs

**Your turn** shows only what your teams need to do now. Each item appears once, in the first section that fits:
1. **To accept:** hand-offs waiting for your team, with Accept and Send back buttons.
2. **Sent back to your team:** with the reason.
3. **Ready to hand off:** every check done.
4. **Blocked:** with an Unblock button.
5. **Your team is working on:** late and long-waiting items first.
6. **Waiting for others to accept:** what you handed off, with a Take back button.
7. **Finished this week** (folded away).

If you are on several stage teams, a Teams picker narrows the list.

**Board** shows one column per stage plus Done.
- Items waiting to be accepted sit at the stage of the team that must accept them, in a "To accept" area.
- The Show menu filters to everything, your teams' stages, assigned to you, blocked or overdue. You can also search titles and notes.
- Each column says which team owns it, how many people are in it, and what is waiting.
- On a computer, drag an item to another column; this opens the matching hand-off or move form, so nothing moves by accident. Where a drop isn't allowed, the column says why before you let go.
- On a phone, the board shows one stage at a time, with arrows and a stage picker.
- Done is folded: Show done items, then Show 20 more.

**How it works** explains the chosen pipeline in plain words: each stage, its team and member count, its checklist, and where work goes next. It also explains each button, who can see the pipeline, its updates channel, and **How fast work moves** (items finished in the last 30 days, average time, time per stage, time to be accepted, and how often items are sent back). The first time you open a pipeline's Board, How it works shows once instead.

**Needs attention** (managers only) lists items that are blocked, overdue, not accepted for 2 or more days, held up by another item, due within 3 days, or accepted a day or more ago with nobody on them. It also lists set-up problems, such as a stage team with no active members.

### 14.3 An item

Open an item to see:
- **A status card** with the next step in one sentence and one main button for it. For example, "Your team's turn: 1 checklist item left, then hand it to QA" with a disabled Hand off button and "Tick 1 more check first".
- **Where it is:** a step-by-step view of the stages.
- **The stage's checklist.** The team can add checks.
- **Who's on it** (the stage team's members first), **Due** and **Notes**.
- **Needs first and Needed by:** link other items; the team is told when they finish.
- **Files** (up to 50, 8 MB each), **Links** and **Comments**.
- **History:** every step, newest first.

Every action that needs input opens a small form inside the item: a note for the hand-off, a reason to send back or block, who takes it on when accepting. If the server refuses, the form stays open with the reason.

### 14.4 Rules

- Only the team on stage 1 (or a manager) can start items.
- Only the team on an item's stage (or a manager) can work on it.
- An item can't be handed off until its checklist is done, or while it is blocked.
- Accepting sets who is on it. If the person on it isn't in the new team, they are cleared, so the item stops reaching them.
- People who manage pipelines can **move an item to any stage**. This skips accepting, needs a reason, and is saved in the audit log.
- Waiting items, blocked items and overdue items are escalated to managers after 2, 3 and 2 days.
- A pipeline is visible to everyone on its stage teams and to pipeline managers.

### 14.5 Setting one up

You need the **Manage pipelines** permission. Choose **Pipeline settings → New pipeline**:
1. **Basics:** start from a template (Product delivery, Content, Sales to onboarding, Hiring) or from scratch. Name it, say what it's for, and optionally pick a channel where Relay Bot posts hand-offs, accepts, send-backs, blocks and finishes.
2. **Stages:** 2 to 12 stages, top to bottom. Pick a team for every stage; there is no silent default. Teams show their member counts. Add one check per line, and reorder or remove stages. Warnings flag a team with no active members, the same team on two stages in a row, and stages that belong to everyone.
3. **Check:** a preview of how it will work, who will see it and who can start items.

Edit a pipeline later from **Pipeline settings → Edit this pipeline**. A stage with items on it can't be removed. Reordering is refused if it would make a waiting hand-off skip a stage. Archived pipelines can be restored from **Archived pipelines**.

**From chat.** Hover a message and choose **Add to a pipeline** to start an item from it. The message becomes the item's notes, and a reply under the message links to it.

## 15. Decisions

A decision records what a conversation agreed on, who owns making it happen, and by when.

- Record one from a message (hover → Record a decision) or from the Decisions view. It belongs to a channel, and anyone who can see that channel can see it.
- Each decision has an **owner**, an optional **due date**, and a **status**: open, done or dropped. Status changes keep a note and a history.
- Decisions past their due date and still open show as overdue. Open decisions you own appear in My tasks.
- Whoever recorded it, its owner, and workspace admins can change it.

## 16. Notifications

**Updates (Inbox)** collects mentions, comments, shares, reminders, assignments, access requests and pipeline items waiting for your team ("To accept"). Mark all read or archive all.

**Activity** (on phones) shows message mentions, thread replies and DMs.

**Per-channel levels.** All messages, Mentions only (the default), or Mute.

**Do Not Disturb.** Pause notifications for 30 minutes, 1 hour, 4 hours, or until tomorrow at 9:00.

**Email.** When you are away, mentions and DMs can be emailed to you. This needs a mail provider on the server.

**Browser notifications** appear while a Relay tab is open.

**Push notifications** reach your phone or desktop with no Relay tab open. Turn them on in your settings. They work only when the server has push (VAPID) keys, which the live app does not have yet.

**Pipeline toasts** tell you when an item is waiting for your team, sent back, or done, with an Open button.

## 17. Search

Press **Ctrl K** (⌘K on a Mac).
- Results update with every letter: commands first, then people, then channels and DMs, then pages, database rows, decisions, pipeline items and files, then messages.
- **Messages:** the server searches every message you can see (up to 20 results, for 2 or more characters).
- End a search with **?** to get the best answer from loaded messages.
- **Recent** items show when the box is empty.
- Type **>** for command mode.
- Selecting a message opens its channel or thread at that message.

## 18. People, profiles and connections

**People.** The workspace directory, with each person's profile, role and status.

**Your profile.** Name, picture and a custom status.

**Connections** decide who can DM whom, across workspaces. Find someone by name, @handle or full email address and send a request. When they accept, you are connected. Accept, decline or withdraw requests from the Connections page; you get a notification for each request. You can remove a connection or block someone at any time.

## 19. Appearance, shortcuts and devices

- **Themes:** Notebook (the default), System (follows your device), Apple and Apple dark. Plus accent colour, density and a background image. These stay on the device you set them on.
- **Synced across devices:** your channels, saved items, sidebar sections, stars, reminders, unread position, notification levels and Do Not Disturb.
- **Keyboard shortcuts:** a shortcuts sheet lists them all.
- **Install as an app.** In Chrome or Edge, use the install button in the address bar. On a phone, choose Add to Home Screen. Relay then opens in its own window.

## 20. Administration

The admin console is open to people whose role allows it.

**Roles**
- Built in: **owner, admin, member, guest.** Guests see only the channels they were added to and what is shared with them.
- **Custom roles** built from these permissions:
  - **Manage workspace:** rename, settings, legal holds, reports, exports, user groups and channel access.
  - **Manage roles:** create and edit roles, and give people roles.
  - **Invite members:** create and revoke invites, restore removed people.
  - **Remove members.**
  - **Create channels and spaces.**
  - **Delete others' messages.**
  - **Manage pipelines:** create and change pipelines and their stages, move items, see Needs attention.
  - **Moderate huddles:** mute or disconnect people.
  - **Upload files** to messages and pages.
  - **View analytics.**
  - **DM members:** direct messages with connections.

**People**
- **Invites** that expire and can be revoked. Each sets a role and default channels.
- **Sign-up policy** (in the Invites tab): invite-only, or open to allowed email domains.
- Remove members and restore them later.

**User groups and information barriers**
- Create groups with an @handle, to mention a whole team at once and to own pipeline stages.
- **Information barriers:** pair two groups so their members can't DM, huddle in DMs, or share pages with each other. Barriers don't affect posting in channels.

**Compliance**
- **Message retention:** delete messages older than a set age. The default keeps everything.
- **Legal hold:** keep chosen people's messages despite retention.
- **Audit log** of admin actions and pipeline moves.
- **Flagged messages** for review.
- **Terms** that everyone must accept.

**Analytics.** Totals, people active in the last 7 days, messages per day for 14 days, and the top channels and posters.

**Export all data.** Downloads one file with the workspace's people, channels, messages, canvases, lists and groups, plus pages, databases, whiteboards, pipelines and decisions. Settings, invites and the audit log are not included. Only people with Manage workspace can export.

## 21. You and your data

- **Leave a workspace:** open the workspace name and choose Leave workspace. You are removed from its channels and groups, your sessions end, and your messages stay under your name. The only owner must make someone else owner first.
- **Delete your account:** removes your Relay account. It does not delete your GitHub, Google or Microsoft account.
- **What admins can see:** admins can see workspace analytics, flagged messages, the audit log and exports. DMs are not shown to admins in the app, but a full data export includes every message, DMs too.

## 22. What Relay does not do

These are common in similar products but are **not** in Relay today:
- **AI:** no AI model. Recaps, answers and action items are keyword-based.
- **Security:** no two-factor authentication, SAML/OIDC single sign-on or SCIM.
- **Integrations:** no public API, webhooks, Slack/Teams/GitHub/Jira connections or app importers.
- **Calendar:** no two-way sync with Google or Outlook (subscribing to Relay's calendar link is one-way and read-only).
- **Calls:** no recording, captions or transcripts.
- **Apps:** no native iOS, Android or desktop app, and no offline use. Relay can be installed from the browser.
- **Chat:** no forwarding, custom emoji, email-to-channel or custom scheduled-send times.
- **Docs:** no synced blocks, third-party embeds, syntax highlighting, rendered equations, or PDF/HTML export.
- **Databases:** no dashboards, Gantt dependencies, property- or row-level permissions, file uploads in the Files property, or schedule-triggered automations.
- **Forms:** no conditional logic and no embedding on another website.
- **Tasks:** no time tracking, sprints, goals or milestones.

## 23. Limits at a glance

| What | Limit |
|---|---|
| Group conversation | 3 to 8 people |
| Files per message | 5, up to 4 MB each and 8 MB in total |
| Voice or screen clip | 2 minutes, 4 MB |
| Editing a message | 15 minutes after sending |
| Huddle | 6 people |
| Huddle notes | after 2+ minutes, or chat during the call |
| Page versions kept | 25 |
| Page verification | 90 days |
| Conditional colour rules per view | 10 |
| Message search | 20 results, 2+ characters |
| Pipelines per workspace | 50 |
| Stages per pipeline | 2 to 12 |
| Items per pipeline | 1,000 |
| Files per pipeline item | 50, up to 8 MB each |
| Scheduled workflow timing | checked every 20 s, posts within 5 min |
| Calendar link refresh | about every hour |

## 24. For developers: how Relay is built and run

### 24.1 Architecture

| Part | Technology | Where it runs |
|---|---|---|
| Web app (UI) | React 19, Vite, the Astryx design system | Vercel: slack-reverse.vercel.app |
| Server | Node (`server/index.ts`): one WebSocket for live data, plus HTTP routes for sign-in, files, public forms, calendar links and push | Render: relay-server-m7b5.onrender.com |
| Storage | Supabase: one JSON document per workspace, page bodies stored separately, files in storage. Without Supabase, data is kept on disk under `DATA_DIR`. | Supabase |
| Sign-in | Better Auth: email and password, GitHub, Google, Microsoft | On the server |
| Calls | WebRTC mesh, with an optional TURN relay | In the browsers |
| Public site | A separate repository (RELAY-Landing-page), Vite and React | Vercel: relay-landing-page-five.vercel.app |

**Rules live in pure modules** shared by the UI and the server. For example, `src/pipelines.ts` decides what a pipeline action may do; the server applies it (`server/pipelineRuntime.ts`), and the UI uses the same rules to show only the buttons the server would accept. Each pure module has a test file next to it.

### 24.2 Running it locally

```powershell
npm install
```

```powershell
npm run dev
```

The server runs on port 8787 and the UI on port 5173. Without Supabase settings, data is stored on disk in `DATA_DIR`. Set `RELAY_EMAIL_PROVIDER=outbox` to write emails to a file instead of sending them.

**Checks**

```powershell
npm test
```

```powershell
npm run lint
```

```powershell
npm run build
```

`npm test` runs the node test suite (612 tests at the time of writing). New test files must be added to the `test` script in `package.json`. `npm run lint` is the TypeScript check. After building, `npx astryx doctor --built dist` checks the Astryx rules.

### 24.3 Settings (environment variables)

**Server**

| Variable | What it is for |
|---|---|
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | Data and file storage. Without them, state is kept on disk under `DATA_DIR`. |
| `BETTER_AUTH_SECRET` | Signs sessions. Required in production; without it sign-in is off. |
| `BETTER_AUTH_URL` | The public address that serves `/api/auth`. Falls back to `RELAY_APP_URL`. |
| `GITHUB_CLIENT_ID`/`_SECRET`, `GOOGLE_CLIENT_ID`/`_SECRET`, `MICROSOFT_CLIENT_ID`/`_SECRET`/`_TENANT_ID` | Each sign-in provider appears only when its keys are set. |
| `RELAY_OWNER_EMAIL` | The person with this email becomes owner on first sign-in. |
| `RELAY_APP_URL` | The UI's public address, used in emails and links. |
| `RELAY_PUBLIC_URL` | The server's own public address, for file and picture links. Render sets its own. |
| `RELAY_EMAIL_PROVIDER`, `RESEND_API_KEY`, `RELAY_EMAIL_FROM` | Email for sign-in links and notifications. |
| `RELAY_VAPID_PUBLIC_KEY`, `RELAY_VAPID_PRIVATE_KEY` | Push notifications. Make a pair with `npx web-push generate-vapid-keys`. Push is off without them. |

**UI (set at build time)**

| Variable | What it is for |
|---|---|
| `VITE_WS_URL` | The server's WebSocket address, for example `wss://<server>/ws`. |
| `VITE_SUPABASE_URL` | For pictures served from storage. |
| `VITE_TURN_URL`, `VITE_TURN_USERNAME`, `VITE_TURN_CREDENTIAL` | An optional TURN relay for calls. |
| `VITE_LANDING_URL` | Where the app's links to the public site point. |

### 24.4 Deploying

- Pushing to `main` deploys both parts: Vercel rebuilds the UI, and Render redeploys the server.
- The public site deploys from `main` of its own repository.
- Render's free plan sleeps when idle, so the first request after a pause can take up to a minute.

### 24.5 Where to read more

- `README.md`: a tour of the app and the deploy steps.
- `docs/specs/`: design specs, including `2026-12-pipelines-redesign.md` (behaviour), `2026-12-pipelines-visual.md` (look), `2026-12-app-gaps.md` and `2026-12-teams-connections-roles.md`.
- `docs/email-notifications.md` and `docs/supabase-setup.md`: email and storage set-up.
- `AGENTS.md`: rules for building UI with Astryx.
