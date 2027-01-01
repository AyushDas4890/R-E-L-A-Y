# What similar apps have that Relay doesn't

Date: 2026-12-26. This follows `2026-12-app-gaps.md`, which covered Notion and ClickUp basics. "Missing" below means a search of
`src/` and `server/` on commit c293fe6 found no trace of the feature.

Sources read: Slack help center (notify a channel, notifications, threads, polls, custom emoji, forward, import), Zulip help
index and feature matrix, ClickUp feature list, Basecamp feature page, Mattermost channel docs, "What's new in Microsoft Teams".
Discord, Google Chat, Pumble and Twist pages could not be opened, so claims about them rest on search results only.

## Building now

Everything here works inside Relay as it is: no outside service, no new dependency, and only additive stored fields filled by
`normalize()`, so older data and older tabs keep working.

| # | Feature | Who has it | Relay today |
|---|---------|------------|-------------|
| 1 | `@channel` and `@here`, with a confirm step in channels of six or more and a permission | Slack, Zulip | Only people and groups can be mentioned |
| 2 | Threads view: every thread you follow, unread first; follow and unfollow; "also send to channel" | Slack, Teams | Replies are only visible inside their channel |
| 3 | Forward a message with a note; copy a link to a message that opens and previews it | Slack, Teams, Zulip, ClickUp | No forward, no message link |
| 4 | Polls: options, one or many choices, anonymous, close | Zulip, Discord | None |
| 5 | Full emoji picker with search and `:shortcodes:`, plus custom emoji | Slack, Zulip | 12 fixed emoji |
| 6 | Mark as unread from a message; unread filter in the sidebar | Zulip, Mattermost | Read state only moves forward |
| 7 | Keyword alerts, a weekly notification schedule, a status that clears itself | Slack, ClickUp | Do Not Disturb by hand only |
| 8 | Drafts and scheduled in one place, drafts that survive a reload; saved snippets | Teams, ClickUp, Zulip | Drafts live in memory and are lost on reload |
| 9 | Search filters (`from:` `in:` `has:` `before:` `after:`) and jump to a date | Zulip | Plain text search |
| 10 | Archive a channel | Mattermost, Zulip | Channels last forever |
| 11 | Incoming webhooks per channel, and personal API tokens with a small REST API | Zulip, Basecamp, ClickUp | None, so nothing can post into Relay |
| 12 | Import a Slack export (channels, people, messages, threads) | Zulip, ClickUp | None |
| 13 | Check-ins: ask a team a question on a schedule and collect the answers in one place | Basecamp | A workflow can post a question, answers are scattered |
| 14 | Goals with number, yes/no and task targets that update by themselves | ClickUp | None |
| 15 | Time tracking on tasks: timer, manual entry, weekly timesheet | ClickUp | None |
| 16 | Raise a hand and send reactions in a huddle | ClickUp | None |

Built on 2026-12-27: 1, 2, 3, 4, 5, 6 and 10 (`server/chatRuntime.ts`, `src/chat.css`, tests in `server/chat.test.ts` and
`src/chat.test.ts`).

Built on 2026-12-31: the drafts half of 8 (`src/unsent.ts`, `src/components/DraftsView.tsx`). Drafts are kept in the browser, per
person and workspace, and removed on sign-out; attachments are not kept, and drafts don't follow someone to another device.
Saved snippets are still to do.

Built on 2027-01-01: the schedule and self-clearing status of 7 (`src/quiet.ts`, `src/clearAfter.ts`), the filters of 9 (`src/searchQuery.ts`)
and 12 (`server/slackImport.ts`, `src/slackImport.ts`).

## Order

1. Chat: 1, 2, 3, 5, 6, then 4, 10.
2. Attention: 7, 8, 9.
3. Openings to other tools: 11, 12.
4. Work: 13, 14, 15, 16.

## Rules that hold for all of them

- The server decides. Every event checks `canSee`, `canPost` and the role permission, as existing events do.
- A forward, a link preview, a search filter or an API call never shows someone a message they could not open.
- `@channel` and `@here` respect mute, Do Not Disturb and the schedule. Guests cannot use them by default.
- Anonymous polls never send voter ids to any browser, the author's included.
- Webhook URLs and API tokens are random, shown once, stored hashed, revocable, rate limited and written to the audit log.
- An imported person is a placeholder without access until they join with the same confirmed email.
- Every new feature has server tests, works by keyboard, at 390 px and in both themes.

## Left for the owner to decide

- **Two-factor sign-in.** Decided on 2026-12-26: left out. Slack, ClickUp and others have it, and the installed Better Auth
  includes a plugin if that changes.
- **Read receipts.** Zulip has them. Some teams see them as surveillance.
- **AI answers from a language model.** Needs a provider, a key and a running cost. Today's summaries are local heuristics.
- **Huddle captions and recording.** Browser captions send audio to the browser's vendor; recording needs consent rules.
- **Single sign-on, SCIM, shared channels between companies, two-way calendar sync, desktop apps.** Each needs outside accounts or
  a separate product.
