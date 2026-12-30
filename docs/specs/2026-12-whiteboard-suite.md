# Whiteboard suite

Turns the whiteboard (progress log: "Whiteboards") into a full team canvas, so a Relay team can brainstorm, decide
and turn the result into tasks without a second product. Owner's list, December 30; approved in five parts.

## What is added

1. **Tools:** triangle, section, highlighter, eraser, stamps, picture and file upload, link cards and embeds,
   labels and elbows on connectors.
2. **Collaboration:** comment threads pinned to a shape or a spot, emoji reactions, comment-only access that can
   really comment, version history with preview and restore, who is here, follow a teammate, "bring everyone to me".
3. **Planning:** mind maps that lay themselves out, one-click next step for flowcharts, templates (the ones that fit the
   board's title first), live tables, kanban boards and timelines, sticky notes into tasks.
4. **Sessions:** shared timer, dot voting, presenting frame by frame.
5. **Relay AI:** ideas as sticky notes, a summary, grouping by topic, a plan. Shown as a preview; nothing lands on the
   board until someone accepts it.

Not in this version: exporting a board as a picture, boards on the public web, audio in sessions.

## Approach

Considered: (a) replacing the canvas with a library such as tldraw or Excalidraw: more tools at once, but a licence or
a second document model, and it would throw away the ops, permissions and tests that exist; (b) growing the canvas we
have. Chose (b).

- **Shapes** stay plain data changed by ops (`src/whiteboard.ts`), so every new kind gets undo, live editing, copies and
  locks for free. New kinds: `triangle`, `section`, `stamp`, `image`, `file`, `embed`, `data`, `mind`.
- **Tables, kanban and timelines are Relay databases.** A `data` shape shows one by its page id. A new one is a page
  under the board, so it follows the board's access and shows up in My tasks. Nothing is copied.
- **What names a person never travels in a shape.** Reactions, votes and the timer are the board's *session*
  (`src/boardSession.ts`), changed by events of their own. The server fills in who did it, so nobody can vote or react
  as someone else. While a vote runs, each person is sent only their own dots and how many people voted.
- **Comments** are the page comments that exist. Their `blockId` holds the shape's id, or `@page:x:y` for a spot.
- **History** keeps whole boards: one before an edit when the last is over ten minutes old, and one when someone
  asks. At most
  25, and at most 2 MB together, stored apart from the board so that a stroke doesn't rewrite them.
- **Following** sends views only while someone follows: the server tells a leader that they have followers.
- **Embeds** load nothing until pressed, since the other site then learns who is reading. Only YouTube, Vimeo, Loom and
  Figma may be framed (`frame-src`), each in a sandbox. Everything else is a link card.
- **AI** runs on the server with `ANTHROPIC_API_KEY`. Without it the buttons are not shown. It costs the owner money and
  anyone can sign up, so there is a limit per person and one for the whole server per day (`RELAY_AI_PER_PERSON`, 20;
  `RELAY_AI_PER_DAY`, 200). Board text is given to the model as data, and answers are checked against what was asked.

- **Two bars** (owner, December 30): the main one down the left side holds what goes on the board; the second one along
  the bottom holds what happens around it (undo, templates, AI, comments, timer, vote, following, presenting, history).
  On a phone the left bar is docked at the bottom, with the second one above it.

## Who may do what

| Level | Can |
|---|---|
| View | look, follow, open links and tasks |
| Comment | also comment, react, vote, ask for a summary |
| Edit | also draw, run the timer and votes, bring everyone, restore versions, use the rest of AI |

A locked board takes no drawing, restoring or new tasks; comments, reactions, votes and the timer still work.

## Order of work

- [ ] 1. Shapes and ops (`src/whiteboard.ts`), mind map layout (`src/mindmap.ts`), templates (`src/boardTemplates.ts`)
- [ ] 2. Session rules (`src/boardSession.ts`) and server events: session, presence, follow, history, tasks
- [ ] 3. AI on the server (`server/boardAi.ts`)
- [ ] 4. Canvas: new tools and kinds
- [ ] 5. Panels: comments, history, AI, session bar, presenting
- [ ] 6. Checked in a browser with two people; README, progress log and the public site's words
