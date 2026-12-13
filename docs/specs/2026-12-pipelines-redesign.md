# Relay Pipelines redesign: final plan

**Base:** Proposal 2 (team-member daily use).
**Grafted from Proposal 1:** wording discipline, the How it works tab, set-up clarity, one primary button and inline panels.
**Grafted from Proposal 3:** safe stage reordering, set-up problem checks, one row per item in Needs attention, and age tinting.

**Repo:** C:/Users/ayush/Slack---reverse-app-gaps. The baseline is commit 8e4a300. `git fetch` reported 0 commits behind origin/main, but `git fetch -q` ran quietly; if that fetch silently failed (for example on auth), the count is stale. Re-run `git fetch` without `-q` before building.

---

## 0. Code facts this plan relies on (checked in the repo, not taken from the proposals)

- **Reordering stages already works.** `update` replaces `p.stages` after `stagesChange` (server/pipelineRuntime.ts:245-250). `stagesChange` (src/pipelines.ts:472) only refuses removed stages that still have items on them or waiting for them. Reordering needs **no new op**, only one extra rule (section 9).
- **The pipeline description is already stored.** `create` and `update` accept `description` and keep up to 500 characters (runtime:233, 244). It only needs UI.
- **New items take everything in one op.** The `item` op already accepts `title`, `notes`, `assignee` and `due` (runtime:267-270). No follow-up `itemUpdate` is needed.
- **There is no event that creates one group.** `{t:'groups'}` replaces the whole array and needs manageWorkspace (server/index.ts:1439). Inline group creation is **cut**. Set-up links to the existing admin tab instead: App.tsx already has `openAdmin('groups')` (App.tsx:566, adminTabs.ts:13).
- **Only the last timeline entry is announced.** The runtime announces `item.timeline.at(-1)` and nothing before it (runtime:369). Any op that appends two entries (accept, then assign) loses the first post unless the loop changes. This plan changes it (section 9).
- **Teams are known on the client.** `groups[].members`, `teamspaces[].members` (a Record) and the default space (every non-guest) are all in the snapshot (pipelineView.ts:9-19). So member counts, "team members first" lists and "Who's on Design?" can all be computed on the client.
- **Server errors carry no request id.** A plain `{t:'error'}` goes to every `listen()` subscriber (store.ts:310). The drawer currently shows all of them (PipelinesView.tsx:386). Section 10 defines how refusals are matched to the request that caused them.
- **Bot posts reuse the client's timeline wording.** The runtime imports `timelineText` from src/pipelineView.ts (runtime:12). Changing a timelineText sentence changes the bot post too.
- **Pinned test strings:**
  - `'ann marked it blocked: “Waiting on paint”'` (server/pipelines.test.ts:150).
  - `'ANN handed it from Design to Development: “Specs inside”'` (pipelineView.test.ts:58).
  - `'Your team’s turn: 1 checklist item left, then hand it to Build'` (pipelineView.test.ts:176).
  - `'Due 1970-01-12 and still waits on 1 item'` (workHealth.test.ts:48).
- **App breakpoint:** `useMediaQuery('(max-width: 768px)')` from `@astryxdesign/core/hooks` (App.tsx:118). This plan uses **768 px** everywhere, not 600.
- **Astryx v0.7.16 exports everything this plan names:** TabList, MoreMenu, DropdownMenu, Popover, Stepper (has `orientation`), Collapsible, Selector (supports `{type:'section', title, options}`), ListItem (`endContent`, `onClick`, `swipeActions`), Timestamp (`date_weekday`, `relative_short`, `auto`), Token, Badge, Banner, EmptyState, AlertDialog, Skeleton, ScrollableArea, CheckboxList, MetadataList, InfoTip and Drawer (`experimental.isFullWidthOnMobile`).
  - **Collapsible defaults to `defaultIsOpen=true`.** Every collapsible below that is "closed" must pass `defaultIsOpen={false}`.
  - Before using any of these, read the props with `npx astryx component <Name>`.

---

## 1. Goals

1. A newcomer who opens Pipelines can tell, in one screen, what their team must do now and which single button does it.
2. "Waiting" means exactly one thing: a handoff nobody has accepted yet. Each action has one verb, used everywhere.
3. Every move works without dragging: on a 375 px phone, from the keyboard, and from a menu.
4. Set-up can't silently collapse into one team, can't lose edits when the server refuses, and explains spaces vs groups.
5. Ownership follows the work. When a team accepts an item, an assignee who isn't on that team stops getting it.
6. Fix the drift the audit found:
   - the openItem prop is read only on mount;
   - managers never see Withdraw;
   - archived pipelines can't be restored;
   - the Done column is capped at 20 with no way to see more;
   - toasts have no way to open the item;
   - dates show as raw ISO;
   - collab.css rules and `width={272}`.
7. Keep every server rule, permission, notification and storage location. Only two server changes are made, and both clearly pay off (section 9).

## 2. Mental model and wording (fixed: use these exact strings)

**The model, in one sentence.** It appears in empty states and at the top of How it works:

> "A pipeline is a line of teams. An item is one piece of work moving down the line. Each stage belongs to one team: the team ticks its checklist, then hands the item off to the next team, who accepts it or sends it back."

**Nouns:** Pipeline, Stage, Item, Checklist (each line in it is a "check"), Team. The default space is shown as **"Everyone"** in pickers and copy; its stored name is unchanged.

**Vocabulary table.** "Client label" is what buttons and headings say. "timelineText" is the sentence in History; it is also the bot post, because the runtime imports it.

| Concept | Old UI words | Client label | timelineText (bot posts too) | Tests touched |
|---|---|---|---|---|
| Handoff | Hand off, hand it on, handed on, Handoffs | **Hand off to <Stage>**; **Finish** on the last stage | unchanged: "ann handed it from Design to Build" | none |
| Accept | Accept | **Accept** | unchanged | none |
| Return | Return, Return to the sender, Sent back, returned | **Send back** (verb), **Sent back** (state) | "ann **sent it back to** Design: “…”" (was "returned it to") | pipelineView.test.ts: add a case |
| Withdraw | Withdraw | **Take back** | "ann **took back the handoff**" (was "withdrew the handoff") | pipelineView.test.ts: add a case |
| Block | Mark blocked, Unblock | **Mark blocked** / **Unblock**, state **Blocked**, prompt **"What's stopping it?"** | unchanged (pinned on the server) | none |
| Dependencies | Waits on, Waits on N | **Needs first** / **Needed by**; row token **"Needs 2 first"** | "ann said it **needs 2 other items first**" / "ann said it **no longer needs anything first**"; ready: "Everything it needed first is finished, so it can go ahead" | pipelineView.test.ts: update |
| Manager move | Move to… (unlabelled) | **Move to another stage…** with a "Manager" Token | unchanged | none |
| Health | Health | **Needs attention** | n/a | workHealth.test.ts |
| Stats | Stats, How work flows | **How fast work moves** (a section of How it works) | n/a | none |
| Filter "Waiting for my team" | | removed (now the "To accept" section) | n/a | pipelineView.test.ts filters |

**Server-only leftovers, deliberately kept** (pinned; the owner can rename them later):
- email body "handed … to …";
- escalation text "Another item waits on it." (server/pipelines.test.ts:311);
- refusal messages. They still match the regexes /checklist/, /Development/ and the others.

**nextStep** (src/pipelineView.ts:230):
- **Kept as is:**
  - 'Your team’s turn: N checklist item(s) left, then hand it to X'
  - 'Ready: hand it to X'
  - 'With X (Team)'
  - 'Waiting for X (Team) to accept'
  - a manager's `mine` is always false.
- **Changed:** the accept branch becomes 'Your team’s turn: accept it, or send it back to X with a reason' (was "return it to"; not pinned).
- **New branch,** placed before the checklist branch when `sentBackOf(item)` returns a value and the viewer is on the stage: 'Sent back by Build: “Missing specs”. Fix it, then hand it to Build again'. It has `tone 'action'`, `mine true`, and `action 'handoff'` when the checks are complete, otherwise `'checklist'`.

**Item state.** One Token, computed by a new pure `itemState(p, item, a)`. The same words and colours appear on rows, in the drawer, in Your turn and in Needs attention.

| State | Rule | Token text | Colour |
|---|---|---|---|
| To accept | `item.handoff` set and the viewer is on `handoff.to`'s team (or manages) | "To accept" | info / blue |
| Waiting | `item.handoff` set and the viewer is not on the receiving team | "Waiting for Build to accept" | neutral |
| Sent back | `sentBackOf(item)` returns a value | "Sent back" | warning / orange |
| Ready | active, not blocked, no handoff, every check done | "Ready to hand off" (last stage: "Ready to finish") | accent |
| In progress | active otherwise | "In progress · 2 of 5" | neutral |
| Blocked | `item.blocked`; it replaces the Token above while it applies | "Blocked" | error / red |
| Done | `state === 'done'` | "Done" | success |

- **Extra tokens, shown only when true:** "Overdue" (error) and "Needs 2 first" (neutral; only while a dependency is still open).
- **Colour names:** use Token's own colour prop values. Check them with `npx astryx component Token`.

**`sentBackOf(item)` rule (pure, src/pipelineView.ts):**
1. Walk the timeline backwards. Stop at the first entry whose kind is one of handoff, accepted, returned, withdrawn, moved, created or finished.
2. If that entry is `returned`, the item has no handoff and the item is active, return `{ by, note, at, stageName }`.
   - `stageName` is the `to` of the nearest earlier `handoff` entry, or "the next stage" if that entry is gone.
3. Otherwise return null.

Effects of the rule:
- A new handoff, a manager move, or accepting clears the state.
- At the 500-entry cap, a trimmed `returned` entry simply gives null, so no stale reason is ever shown.

**Dates:**
- Due dates use `<Timestamp format="date_weekday">`, built from a **local** Date: `new Date(y, m-1, d)`, never `new Date('yyyy-mm-dd')`, which shifts across UTC.
- Due dates carry a suffix from a new `dueText(due, today)`: "(today)", "(in 6 days)", "(2 days late)".
- Ages use `relative_short` ("3d here").
- History and comments use `auto`.
- Raw yyyy-mm-dd never appears. This also covers the strings workHealth.ts and needsYou.ts build: they become "Due Fri 19 Dec".

**Age tint** on "Nd here": neutral; warning at 1 day before the ESCALATE threshold for that situation; error once at it. The thresholds are 2 days for a handoff not yet accepted, 3 days blocked, and 2 days overdue for the due date.

## 3. Page structure

**File split.** PipelinesView.tsx becomes the frame only. The rest moves into `src/components/pipelines/`:
- `YourTurn.tsx`
- `Board.tsx`
- `ItemRow.tsx`
- `ItemDrawer.tsx`
- `ActionPanel.tsx`
- `NeedsFirst.tsx`
- `HowItWorks.tsx`
- `NeedsAttention.tsx`
- `PipelineSetup.tsx`
- `ArchivedPipelines.tsx`
- `NewItemDialog.tsx`
- `usePipelineRequest.ts`

New pure modules: `src/yourTurn.ts` and `src/pipelineSetup.ts`, each with a test file that is added to the `npm test` script.

### 3.1 Frame (src/components/PipelinesView.tsx)

Keep the existing page Layout and LayoutHeader. Inside it, top to bottom:

1. **Row 1** (HStack, wraps):
   - Heading "Pipelines".
   - On the right, Selector **"Pipeline"** with a visible label. It appears only on the Board and How it works tabs, and only with 2 or more live pipelines.
   - Primary Button **"New item"**, shown only when `create` would pass for you in the picked pipeline (you are on stage 1's team, or you manage pipelines). On Your turn it opens the dialog with its own Pipeline selector.
   - Managers also get a MoreMenu labelled **"Pipeline settings"** with: "Edit this pipeline", "New pipeline", a divider, "Archived pipelines (N)".
2. **Row 2:** TabList (`layout="fill"` at 768 px and below, `"hug"` above, `hasDivider`) with these tabs:
   - **"Your turn"**: Badge = rows in To accept + Sent back to your team + Ready to hand off. Hidden for managers who are on no stage team.
   - **"Board"**
   - **"How it works"**
   - **"Needs attention"**: managers only; Badge = the number of items with a reason.
3. **Tab content.**

**Removed:**
- the help strip and its localStorage key `relay.pipelineHelp`;
- the Health and Stats toggles;
- the hidden-label picker;
- the six filter toggles;
- space-filter mode (the `spaceFilter` and `onClearFilter` props).

**Landing tab:**
1. If Your turn has any To accept or Sent back rows, open Your turn.
2. Otherwise open the last tab, stored in localStorage `relay.pipelines.tab`.
3. With no stored tab, open Your turn, or Needs attention for a manager on no team.

The first time a person opens a given pipeline on Board, show How it works for it once instead. Seen pipeline ids are kept in localStorage `relay.pipelines.seen`. The picked pipeline is kept in localStorage `relay.pipelines.last`.

**openItem fix:** replace the mount-only read (PipelinesView.tsx:53-56) with `useEffect(() => { if (!openItem) return; setPicked(item.pipelineId); setTab('board' unless the current tab is 'turn' or 'attention'); setOpenId(openItem); onOpened(); }, [openItem])`. This makes the Palette, Inbox, Calendar, My tasks, chat and toast "Open" all work while the page is already showing.

**Empty states,** shown instead of the tabs when you can see no live pipeline. Use EmptyState.
- **Manager:**
  - Title "Move work between teams".
  - Body: the model sentence.
  - Primary Button "Set up a pipeline".
  - If archived pipelines exist, Link "Archived pipelines (N)".
- **Member:**
  - Title "No pipelines yet".
  - Body "Pipelines are set up by Ana Ruiz and Ben Ode. Ask one of them to set one up for your team."
  - The names are the first 3 active, non-bot users whose role has managePipelines, computed from snapshot roles. If roles aren't in the snapshot, use "a workspace admin".
  - Button "Message Ana Ruiz" opens a DM with the first name, through the existing DM open.
- **While the first `pipelines` push hasn't arrived:** Skeleton rows, never an empty state.

### 3.2 Your turn (YourTurn.tsx + pure src/yourTurn.ts)

`yourTurn(state, a, today)` returns its sections in a fixed order. **Each item appears in exactly one section,** the first that matches. Empty sections are not rendered.

Each section renders as:
- a Heading (small) "<Section>" with a Badge count;
- a one-line Text that explains it;
- a `List` of `ListItem`s.

Rows always carry a secondary line that starts "<Pipeline> · <Stage>" when you can see 2 or more pipelines.

1. **"To accept"**: `waitingFor(p, item, a)`.
   - Explainer: "Accept it to take it on, or send it back if something's missing."
   - Row label: the title.
   - Description: "From Design · <Timestamp relative_short>" plus the handoff note in quotes, cut to one line.
   - endContent: Button **"Accept"** (primary, small) and Button **"Send back"** (small).
   - Both open the drawer on the matching panel (3.4). There is one code path for every action that asks for input.
2. **"Sent back to your team"**: `sentBackOf` returns a value, and you are on the item's stage.
   - Description: "Build sent it back · 1h ago: “Missing specs”".
   - endContent: Button "Open".
3. **"Ready to hand off"**: state Ready, and you are on the stage.
   - Description: "All 5 checks done".
   - endContent: Button **"Hand off to Build"**, or "Finish". It opens the drawer on that panel.
4. **"Blocked"**: blocked, and you are on the stage.
   - Description: "Blocked 3d: “Waiting on paint”".
   - endContent: Button **"Unblock"**, sent immediately with `{op:'block', reason:null}`.
5. **"Your team is working on"**: active, on your teams' stages.
   - Sorted overdue first, then due today, then by longest on the stage.
   - Description: "Design · 3 of 5 checks · Sam · Due Fri 19 Dec (in 6 days)".
   - endContent: at most one Token ("Overdue" or "Needs 2 first").
   - **Stages owned by Everyone:** list only the items assigned to you there, then one row "12 more anyone can pick up in Intake", which opens Board on that stage. This stops the fresh-workspace flood.
6. **"Waiting for others to accept"**: handoffs sent from your teams' stages.
   - Description: "Waiting for Build to accept · 5h".
   - endContent: Button **"Take back"**, which opens the drawer's Take back panel.
7. **Collapsible "Finished this week (7)"**, `defaultIsOpen={false}`: done items whose timeline passed through your stages in the last 7 days. Read-only.

**Team lens.** Only when you are on 2 or more stage teams: Selector **"Teams"** above the sections, with "All my teams" and then each team name. It is full width at 768 px and below.

**Empty states:**
- On at least one stage team, nothing to show: EmptyState
  - Title "Nothing needs your team right now".
  - Body "Items show up here when someone hands one to Design or Build, or when your team has work in progress." (uses your real team names).
  - Button "Open the board".
- On no stage team, not a manager: title "You're not on any stage team yet". Body: "Each stage belongs to a team. Ask Ana Ruiz or Ben Ode (they manage pipelines) to add you, or to add your team to a stage."
- Manager on no team: Your turn is hidden. Needs attention is their landing.

**Interactions:**
- Clicking a row opens the drawer.
- Counts update on every push.

### 3.3 Board (Board.tsx, ItemRow.tsx)

**Toolbar** (HStack, wraps):
- Selector **"Show"**, each option with an active-only count. Done is never counted:
  - "Everything"
  - "My teams' stages"
  - "Assigned to me"
  - "Blocked"
  - "Overdue"
- IconButton **"Find an item"**, which expands a TextInput searching title and notes.
- Under the toolbar:
  - the pipeline description as muted Text, if set;
  - for managers with no description, Link "Add a sentence about what this pipeline is for", which opens Setup on Basics.

**Wide layout** (above 768 px): a horizontal `ScrollableArea` of stage columns. Each column:
- is a `VStack` on a muted surface token, sized with a flex basis from spacing tokens;
- does **not** use Card, `width={272}` or collab.css.

In order, each column holds:
1. **Header:**
   - Heading with the stage name.
   - Text "Design team · 6 people".
   - Token "Your team" (accent) if it's yours.
   - Text "2 to accept · 5 in progress".
   - When non-zero, red Text "1 blocked · 1 overdue". Clicking it sets Show to Blocked or Overdue.
   - Info IconButton with a Popover: "Checklist: <checks>" (or "No checklist: Design can hand it off as soon as they accept it") and "Then it goes to Build."
2. **"To accept (2)"** sub-heading and List, only when present. These are items whose `handoff.to` is this stage.
   - They are shown here, **not** in the sender's column, so each item appears once, at the door of the team that must act.
   - Rows show "From Design" and the "To accept" or "Waiting for Build to accept" token.
   - The receiving team and managers get inline Buttons "Accept" and "Send back", which open the drawer panels.
   - **These rows are not draggable.**
3. **List of the stage's own items.** Items with a pending handoff are excluded, since they appear in the receiving column. Sort: blocked/overdue first, then Ready, then longest here.
4. **Empty column text:**
   - Stage 1: "Nothing here yet." plus Button "New item" if you're allowed.
   - Later stages: "Nothing here yet. Items arrive when Design hands them off."
5. **Last column, "Done":** collapsed. It shows "Done · 42" and Button "Show done items", which reveals the 20 most recent, then "Show 20 more". Done rows are not draggable.

**Narrow layout** (768 px and below):
- The toolbar stacks.
- Then a stage switcher HStack:
  - IconButton "Previous stage";
  - Selector "Stage" with options like "1. Design (4)", "2. Build (2 + 1 to accept)", …, "Done (42)";
  - IconButton "Next stage".
- Text "Stage 2 of 4 · Build team · 3 checks before handing off".
- Then the one column's lists.
- It opens on the first stage with work for one of your teams, otherwise stage 1.
- No drag. No horizontal scroll.

**Item row** (ListItem, clickable; the same component on Board, Your turn and Needs attention):
- `label`: the title, up to 2 lines.
- Description line 1: the nextStep text. It is accent and bold when `mine`.
- Description line 2: the state Token, plus Overdue / "Needs 2 first" when true, then "Sam · 3d here · Due Fri 19 Dec". With no owner, or an owner off the stage's team, it reads "Nobody on it".
- `endContent`: a MoreMenu labelled "Actions for <title>", with items from a pure `rowActions(p, item, a)`:
  - "Hand off to Build" or "Finish". It is always present while it's your stage. When the handoff rules refuse it, it is **disabled**, with the reason from `handoff()` tried on a `structuredClone`, e.g. "Tick 2 more checks first".
  - "Accept", "Send back…", "Take back…", "Mark blocked…" / "Unblock", "Open".
  - Managers: a divider, then "Move to another stage…".
  - Actions that don't apply are left out.
  - If DropdownMenuOption has no description slot (check with `npx astryx component DropdownMenu`), put the reason in parentheses in the label.
- **Removed from rows:** the stage token, the progress bar and the file count.

**Drag:**
- Only on a fine pointer (`useMediaQuery('(pointer: fine)')`) and only for the stage's own active rows.
- While dragging over a column, call `dropOn(...)`.
  - If it is ok, the column gets a highlighted surface token and a header line: "Drop to hand off to Build", or "Drop to move here (manager)".
  - If it refuses, the column dims and shows `dropOn`'s message in the header **before** release.
- **Every valid drop opens the drawer on the matching panel** (Hand off, or Move). Nothing moves silently.
- Refused drops do nothing; the reason was already visible. The post-drop warning Banner is removed.
- `dropOn`'s accept branch stays (it is tested) but is no longer reachable from the board, because rows waiting to be accepted already sit in their target column.

**Board empty state** (pipeline has no items at all): one EmptyState above the columns.
- Title "No items yet". Body "Design starts items here." Button "New item".
- If you can't start items: "Only Design starts items. You'll see them here when they reach Build." Link "Who's on Design?" opens a Popover listing the members.

### 3.4 Item drawer (ItemDrawer.tsx, ActionPanel.tsx, NeedsFirst.tsx)

A `Drawer`, 480 wide above 768 px, with `experimental.isFullWidthOnMobile`. It is a native modal, so **every follow-up question, result and refusal renders inside it.** No `promptDialog`, toast or outside Dialog is used from the drawer.

**DrawerHeader:**
- The title. For the current team while active, IconButton "Rename" turns it into a TextInput: Enter saves with `itemUpdate {title}`, Escape cancels.
- Subtitle "<Pipeline> · Stage 2 of 4 · Build team".
- Close.

**Body,** a VStack in this order:
1. **Status card** (Card). It holds the nextStep sentence (Heading, small), **one** primary Button chosen by state (below), helper Text under a disabled button, and IconButton "More actions" (MoreMenu). Above the sentence it shows at most one Banner:
   - Sent back (warning): "Build sent it back <Timestamp relative>: “Missing specs”. Fix what's missing, then hand it off again." It stays until the next handoff, because of the `sentBackOf` rule.
   - Blocked (error): "Blocked since Tue 9 Dec by Ann: “Waiting on paint”".
   - Ready (success): "Everything it needed first is finished." Shown while the latest dependency-related entry is `ready`.
   - Otherwise, if `source` is set: Text "Made from a message in #design" with Link "Open the conversation".
2. **"Where it is":** a `Stepper` of stage names with team names as secondary text.
   - Done stages are ticked, the current stage is active, upcoming stages are plain.
   - It uses `orientation="vertical"` at 768 px and below.
   - It replaces the ProgressBar, so stage 1 no longer reads 0%.
3. **"<Stage> checklist · 2 of 5 done":** a CheckboxList. For the team, Link Button "Add a check" reveals a TextInput.
   - InfoTip: "This checklist was copied when the item arrived. Editing the pipeline doesn't change it."
4. **Details** (MetadataList):
   - **"Who's on it":** Selector with a section "<Stage> team" (its members) first, then "Others who can see this pipeline", plus "Nobody yet". Next to it, Button "Take it" (assign to me; only if you're on the team).
   - **"Due":** DateInput with the `dueText` helper below it.
   - **"Notes":** TextArea, saved on blur, with Text "Saved" after the push confirms.
5. **Collapsible "Needs first (N)"** (NeedsFirst.tsx). It is closed when empty and hidden from non-team viewers when empty. It contains:
   - Text "This item needs these done first. Its team is told when they're finished."
   - A List of rows "title · pipeline · stage" with Token "Open" or "Done". The team gets IconButton "Remove".
   - Text "1 more in pipelines you can't see" (a count only).
   - A searchable Selector "Add an item it needs…". It sends `depends` with the whole id list, keeping hidden ids. Cycle and self refusals show inline under it.
   - Sub-heading "Needed by (2)" with a List.
   - Clicking a row switches the drawer to that item, with Link "Back to <previous title>".
6. **Collapsible "Files (2)"**: the existing list and FileInput.
7. **Collapsible "Links (0)"**: the existing list and URL input.
8. **Collapsible "Comments (4)"**, open when it has any. Each comment shows author, a `Timestamp auto` and the text. TextInput "Write a comment" with Button "Send".
9. **Collapsible "History"**, `defaultIsOpen={false}`. A List, newest first, of `timelineText` sentences with a `Timestamp auto`, plus a sub-heading "In Build · since Tue 9 Dec" each time a stage is entered.
10. **Managers not on the current stage's team:** Collapsible **"Act for Build (manager)"**, `defaultIsOpen={false}`. Text: "You're not on Build. You manage pipelines, so you can act for them." It holds the team's buttons, including "Take back" (fixing the bug where managers never saw Withdraw), and "Move to another stage…".

**Primary button by state,** for someone on the acting team:

| Case | Primary | Secondary / helper |
|---|---|---|
| To accept | "Accept" | "Send back" button |
| Checks left | **disabled** "Hand off to Build" | helper "Tick 2 more checks first". The button is never hidden. |
| Ready | "Hand off to Build" / "Finish" | none |
| Sent back | "Hand off to Build again" (disabled until checks are done) | helper "Check the reason above first." |
| Blocked | "Unblock" | none |
| Sent, not accepted (sender team) | none | Button "Take back"; text "Waiting for Build to accept · sent 3h ago by Ana" |
| Viewer not on the team | none | "Build has it. You can comment below." |
| Done | none | "Finished Tue 9 Dec by Build." |

The More actions menu holds "Mark blocked…", "Take back" (sender side), "Send back" (receiver side), then a divider and "Move to another stage…" with the "Manager" Token (managers only).

**Inline panels** (ActionPanel.tsx). Each replaces the status card's contents. Each has "Cancel" and one primary verb button. The verb button stays disabled until required text is present.
- **Hand off:**
  - Title "Hand off to Build".
  - Text "Build will be asked to accept it. Until they do, you can take it back." and "All 5 checks done".
  - If a dependency is still open, a warning Banner: "It still needs “Paint spec” first. You can hand it off anyway."
  - TextArea "Note for Build (optional)".
  - Button "Hand off".
- **Finish:** "Finish this item?" / "It moves to Done. Items that need it first are told." Button "Finish".
- **Accept:**
  - Title "Accept from Design?".
  - The sender's note in quotes.
  - Text "It moves to Build and gets Build's checklist."
  - Selector "Who's on it": "Me" is the default when you're on Build; then Build's members; then "Decide later".
  - Button "Accept". It sends `{op:'accept', id, assignee}` (section 9).
- **Send back:**
  - Title "Send back to Design".
  - Quick-pick Buttons "Missing information", "Not ready yet", "Wrong team". Each prefills the TextArea.
  - TextArea "What's missing?" (required).
  - Text "It goes back to Design with your reason. Nothing is lost."
  - Button "Send back".
- **Take back:** "Take it back from Build?" / "It stays with Design." Buttons "Keep it sent" / "Take back".
- **Mark blocked:** TextArea "What's stopping it?" (required) and Text "Everyone sees this on the item." Button "Mark blocked".
- **Move (manager):**
  - Selector "Move to" listing every stage, with the current one disabled.
  - Text "This skips accepting. It's saved in the audit log."
  - When the item is Done, Text "This reopens a finished item."
  - TextArea "Why?" (required).
  - Button "Move".

After success, the panel closes and the card shows a one-line confirmation for 4 s: "Handed off. Waiting for Build to accept." / "Accepted. Build has it now." / "Sent back to Design."

On a refusal the panel stays open, with the server's message in a Banner inside it.

**Race case.** If the refusal matches the pattern of a handoff already gone (the existing /Nothing is waiting/ or /Only the team/ messages), and the next push shows the item moved, the panel shows "Priya accepted this a moment ago." built from the latest timeline entry, instead of the raw message.

### 3.5 New item dialog (NewItemDialog.tsx)

A Dialog. No drawer is open at this point, so a Dialog is allowed. It is full screen at 768 px and below.

1. Title "New item in <Pipeline>".
2. Text "It starts with Design."
3. Selector "Pipeline": only when opened from Your turn and you can start items in 2 or more pipelines.
4. TextInput "What is it?" (required, placeholder "Door handle v2").
5. Collapsible "Add details (optional)", `defaultIsOpen={false}`, containing:
   - Selector "Who's on it": default "Nobody yet"; stage-1 team members first.
   - DateInput "Due".
   - TextArea "Notes".
6. Footer: "Cancel" / "Create item".

**Behaviour:**
- It sends **one** `item` op with title, notes, assignee and due.
- On success (the push contains a new item by you with that title, created after the send), the dialog closes and the drawer opens on the new item.
- A refusal, including the rate limit "a lot of new items", shows as a Banner in the dialog.

### 3.6 How it works (HowItWorks.tsx)

Everything is generated from the picked pipeline.

1. Heading "How <Pipeline> works", then the description. Managers with no description see Link "Add a sentence about what it's for".
2. The model sentence.
3. A vertical Stepper, one step per stage:
   - Title: "Design · Design team (6 people)".
   - "Checklist: Specs written, Design reviewed", or "No checklist: Design can hand it off as soon as they accept it."
   - "Then Design hands it to Build. Build accepts it, or sends it back with a reason."
   - The last step ends: "Build finishes it and it moves to Done."
   - Managers get Link "Edit stage", which opens Setup on Stages, scrolled to that stage.
4. Card "What the buttons do": a List of six rows, each a verb and one sentence.
   - Hand off: "Asks the next team to accept it. You can take it back until they do."
   - Accept: "Your team takes it on and gets this stage's checklist."
   - Send back: "Returns it to the team that sent it, with what's missing."
   - Take back: "Cancels a handoff that hasn't been accepted yet."
   - Mark blocked: "Marks it as stuck on something outside the team, with a reason."
   - Finish: "Ends the last stage and moves it to Done."
5. Collapsible "More you can do", `defaultIsOpen={false}`:
   - "Needs first: link items this one depends on. The team is told when they're finished."
   - "Who's on it and due dates: reminders go to that person."
   - "Ana Ruiz and Ben Ode manage pipelines and can move an item to any stage, with a reason. It's saved in the audit log."
6. Text "Who can see this pipeline: everyone in Design, Build and QA, plus people who manage pipelines."
   Text "Updates are posted in #car-updates", only when a channel is set.
7. Collapsible **"How fast work moves (last 30 days)"**, `defaultIsOpen={false}`. This replaces the Stats toggle and uses `flowOf` unchanged.
   - Summary: "12 items finished. They took 6 days on average. Build holds items longest (3 days)."
   - A List with one row per stage: "Design · 4 here now · usually 2 days here · 1 day to be accepted · sent back 3 times".
   - Caption: "Filters don't apply here."

### 3.7 Needs attention (NeedsAttention.tsx; managers only; rewrites workHealth.ts)

1. Text "4 of 37 active items need attention."
2. With 2 or more pipelines: a List of pipelines, e.g. "Car · 2 need attention". Clicking one narrows the view to that pipeline; Link "All pipelines" clears it. This replaces the 7-column Table.
3. ToggleButtonGroup inside a ScrollableArea, with counts. Kinds with 0 are hidden. Each kind has a Tooltip definition:
   - "Blocked": "Marked blocked. Managers are told after 3 days."
   - "Overdue": "Past its due date. Managers are told after 2 days late."
   - "Not accepted for 2+ days" (was 'Stuck in a handoff'): "Handed off 2 or more days ago and not accepted or sent back."
   - "Held up by another item" (was 'At risk'): "Something it needs first is blocked or overdue."
   - "Nobody on it" (was 'Nobody assigned'): "Accepted more than a day ago and nobody on this stage's team is on it." It excludes items waiting to be accepted, blocked items, and items less than 1 day into their stage. This stops the flood.
   - "Due in 3 days"
4. A List with **one row per item**: title; "Pipeline · Stage · Team · Sam"; a Token for the worst reason (in the order above); muted "also overdue" for any others. Row MoreMenu: "Open", "Move to another stage…" (which opens the drawer on the Move panel).
5. **"Set-up problems"** section, only when present. It comes from `setupProblems(pipelines, snap)` in src/pipelineSetup.ts. Example row: "Legal has no active members, so nobody can accept work in Contract review." Button "Fix in set-up".
6. Empty state: "Nothing needs attention. Items show here when they're blocked, overdue, not accepted for 2 days, or have nobody on them."

### 3.8 Set-up (PipelineSetup.tsx + pure src/pipelineSetup.ts)

One Dialog component, full screen at 768 px and below, with a scrolling middle.

- **New pipeline:** a horizontal Stepper "Basics · Stages · Check", with Back / Next. Create is only on Check.
- **Edit:** a TabList with the same three sections, footer "Archive pipeline…" / "Cancel" / "Save changes".

**Basics:**
- Template choice, new pipelines only: a List of selectable ListItems:
  - "Product delivery", "Content", "Sales to onboarding", "Hiring", each with its stage strip ("Design → Build → QA → Release") and a one-line why. The why strings are new static fields in pipelineTemplates.ts.
  - "Start from scratch: 2 empty stages".
- TextInput "Name".
- TextArea "What is it for? (optional)": the description, 500 characters, with a counter.
- Selector "Post updates in a channel (optional)", helper "Relay Bot posts when items are handed off, accepted, sent back, blocked and finished."

**Stages:**
- Intro: "Work goes from top to bottom. Each stage belongs to one team, and only that team can work on it there."
- One Card per stage containing:
  - Label "Stage N" and TextInput "Stage name".
  - Selector **"Team"**, placeholder "Pick a team". Options are sectioned:
    - "Groups: people picked by an admin" (e.g. "Design · 6 people")
    - "Spaces: everyone in the space"
    - "Everyone in the workspace (42 people)"
  - A template name match preselects the team and shows Token "Matched by name".
  - **Checklist:** one TextInput per check with IconButton "Remove check"; Button "Add a check"; helper "Leave it empty if the team can hand it off right away." Commas now work.
  - IconButtons "Move up", "Move down", "Remove stage".
  - On edit, Remove is disabled while items are on the stage or arriving at it: "3 items are on Review. Move them to another stage first."
  - On edit, checklist changes show Text "Items already on Review keep their current checklist. New arrivals get this one."
- Button "Add a stage". Past 7 stages: "Long pipelines are harder to follow." It is disabled at 12, showing "Up to 12 stages".

**Checks from `setupProblems(draft, snap)`,** rendered as Banners under the stage they concern:
- **Blocking (danger):**
  - "Pick a team for <Stage>."
  - "<Team> has no active members. Nobody could accept work in <Stage>."
- **Needs a tick (warning):** every stage uses Everyone: "Every stage belongs to everyone, so every member will see 'your turn' on every stage." CheckboxInput "Use Everyone anyway".
- **Advisory (warning):**
  - Adjacent stages with the same team: "Design also owns the next stage, so they'd hand off to themselves. Merge the stages, or pick another team."
  - Any one Everyone stage: "Everyone in the workspace can work on <Stage>. A stage usually belongs to one team."

**No teams besides Everyone:** a Banner at the top of Stages: "You don't have any teams yet. A team is a group of people, like 'Design'."
- People with manageWorkspace get Button "Create groups in Workspace settings". It saves the draft to sessionStorage `relay.pipelines.draft` and calls `openAdmin('groups')`, passed down from App.tsx as a new `onOpenAdmin` prop. Reopening New pipeline then offers Banner "Continue your draft?" with "Continue" / "Start over".
- Everyone else gets "Only workspace admins can create groups: Ana Ruiz, Ben Ode." and Button "Message Ana Ruiz".
- Link "Continue with Everyone for now".

**Check:**
- Heading "Here's how <Name> will work", followed by the same Stepper sentences as How it works.
- "Who will see it: 14 people (Design, Build and QA) plus people who manage pipelines."
- "Who can start items: the 6 people in Design."
- "Updates: #car-updates" / "No updates channel".
- On edit: "This change affects 7 active items."

**Saving:**
1. "Create pipeline" / "Save changes" shows a busy state and **keeps the dialog open** (section 10).
2. Success: the next `pipelines` push contains a pipeline with this name and stage-id fingerprint, or for edits, this id with the saved stage fingerprint.
   - Create success closes the dialog, opens How it works for the new pipeline with success Banner "<Name> is ready. Design can start adding items.", and Button "Add the first item".
3. A refusal keeps every edit and shows the message in a Banner on the Stages section.
4. No answer within 10 s: "Relay didn't confirm the save. Check your connection and try again."

**Archive:** "Archive pipeline…" opens an AlertDialog.
- Title "Archive <Name>?"
- Body "Nobody can add or move its items. You can restore it from Pipeline settings → Archived pipelines. It still counts toward the 50-pipeline limit."
- Buttons "Cancel" / "Archive".

### 3.9 Archived pipelines (ArchivedPipelines.tsx; managers)

It replaces the tab content and has Link "Back to pipelines". Heading "Archived pipelines". A List of rows: "<name> · 12 items" with Button **"Restore"**. Restore sends `{op:'archive', id, archived:false}`, then opens that pipeline's Board. Empty state: "No archived pipelines."

### 3.10 Elsewhere in Relay

- **Sidebar:**
  - Remove the per-space "Handoffs" rows: `spaceHandoffs`, `handoffSpace` state, the `extraSpaceRows` usage in App.tsx:536-545, and the PipelinesView `spaceFilter`/`onClearFilter` props.
  - Delete `handoffsForSpace` and its test cases.
  - Keep `PageTree`'s optional `extraSpaceRows` prop.
  - The Company "Pipelines" row and its badge are **unchanged**, so `companyRows()` and sidebar.test.ts are untouched.
  - Group-owned handoffs, which never had a row, are covered by Your turn.
- **Toasts** (store.ts:319-322):
  - Copy: '“Wheel” is waiting for Build to accept.' / 'Build sent “Wheel” back.' / '“Wheel” is done.' / '“Paint” is done, so “Wheel” can go ahead.'
  - Each toast gets an **"Open"** action calling `ctx.openPipelineItem(itemId)`.
  - If the toast helper has no action slot, add an optional `{label, onClick}` to it.
- **Inbox** (InboxView.tsx:11): label `handoff: 'Your team to accept'`, replacing 'Waiting on you'.
- **My tasks:** the 'where' column reads "Car · Build" (myTasks.ts). The disabled tick gets Tooltip "Finish it from the pipeline".
- **Calendar and Palette:** unchanged. Palette opening now works through the openItem effect.

## 4. Set-up flow (end to end)

1. A manager opens Pipelines.
   - With none: "Move work between teams" → "Set up a pipeline".
   - Otherwise: Pipeline settings → New pipeline.
2. **Basics:** pick a template row (stage strip and a why) or Start from scratch; name it; optionally say what it's for and pick an updates channel.
3. **Stages:**
   - Matched stages show "Matched by name"; every other stage reads "Pick a team", and Next is disabled with "Pick a team for Review". There is **no silent fallback to Everyone** any more.
   - Options show member counts and explain groups vs spaces.
   - Warnings flag a shared team on adjacent stages and Everyone stages. All-Everyone needs a tick.
   - With no teams, admins go to Workspace settings → User groups, with the draft kept. Others get named admins and a Message button.
   - Stages can be reordered, removed and edited one check per line.
4. **Check:** a generated walkthrough, who sees it, who starts items, where updates go.
5. **Create** waits for the server. Errors keep the draft. Success lands on How it works with "Add the first item".
6. **Later edits** use the same dialog as tabs.
   - Reordering is allowed. The server refuses it only if it would make a pending handoff skip a stage: "Accept or take back the handoff into Review first."
   - Removing an occupied stage is disabled with a count.
   - Archive asks first. Restore lives in Archived pipelines.

## 5. Daily flow

1. Priya (Build) sees the "Pipelines" badge, or the toast '“Wheel” is waiting for Build to accept.', and taps **Open**.
2. Pipelines opens on **Your turn**. "To accept · 2" is first.
   - She taps **Accept**. The drawer opens on "Accept from Design?" with Design's note, "Who's on it: Me". She taps Accept.
   - Wheel moves to Build. Ann from Design, the previous assignee and not on Build, is cleared, so Ann stops getting the item in My tasks, Inbox and DMs.
3. In the drawer, the status card reads 'Your team’s turn: 2 checklist items left, then hand it to QA'. The disabled "Hand off to QA" says "Tick 2 more checks first". She ticks the checks directly below, and the button enables.
   - "Hand off to QA" opens the inline panel; she adds a note and hands off.
   - The item appears under "Waiting for others to accept", with Take back.
4. QA sends it back with "Missing torque values".
   - It appears under "Sent back to your team".
   - The drawer pins the orange Banner with the reason, and the next step reads 'Sent back by QA: “Missing torque values”. Fix it, then hand it to QA again'.
5. Stuck on something outside the team: More actions → "Mark blocked…" → "What's stopping it?". The row turns red everywhere, and "Unblock" becomes the primary button.
6. People not on the team see "Build has it. You can comment below." There are no confusing disabled buttons.
7. Stage-1 members start work with **New item** (title plus optional owner, due date and notes, in one op).
8. On a phone: Your turn is the main view. Board shows one stage at a time. Every move goes through the row's Actions menu or the drawer's button.
9. Managers land on **Needs attention**: one row per problem item, set-up problems, and Move from the row menu. Inside an item, their override buttons sit in "Act for <Team> (manager)".

## 6. Borrowed ideas (with sources)

- **"To accept" as a separate front door with exactly two verbs.** Adapted from Linear Triage (https://linear.app/docs/triage). Send back always needs a reason. Snooze is not copied, because it hides work from teammates.
- **Cross-pipeline "Your turn" with fixed sections, empty ones hidden, each item once.** From Linear My Issues (https://linear.app/docs/my-issues), monday My Work (https://support.monday.com/hc/en-us/articles/360019300579-My-Work) and ClickUp Me Mode (https://help.clickup.com/hc/en-us/articles/6308948062871-Intro-to-Me-Mode-and-the-assignee-sidebar). Keyed on stage teams, not just the assignee.
- **"Waiting for others to accept" + "Take back" on the sender's side.** From Kissflow My items (https://kfdocs.kissflow.com/help/docs/get-started/my-items) and member actions including Withdraw (https://kfdocs.kissflow.com/help/docs/use/tasks/member-actions-in-a-process).
- **Send-back reason pinned until handed off again, plus quick-pick reasons.** From Kissflow send-back actions (https://kfdocs.kissflow.com/help/docs/build/processes/workflow-design/send-back-actions), Process Street approvals (https://www.process.st/help/docs/approvals/) and Asana Approvals (https://help.asana.com/s/article/approvals).
- **Blocked as an overlay on the state, not a separate column.** From Jira flags (https://support.atlassian.com/jira-software-cloud/docs/flag-an-issue/).
- **Small per-move panels that ask only what the move needs; the action menu lists only moves possible now, with the reason when disabled.** From Jira transitions (https://support.atlassian.com/jira-software-cloud/docs/transition-an-issue/).
- **Drag kept only as a pointer shortcut that opens the same panel; menus as the primary and touch path.** From NN/g drag-and-drop (https://www.nngroup.com/articles/drag-drop/).
- **"Nd here" with a tint tied to escalation thresholds.** From Trello Card Aging (https://support.atlassian.com/trello/docs/using-the-card-aging-power-up/). Cards are tinted, not faded.
- **Lean row anatomy (title, state, one meta line, actions).** From Pipedrive card customization (https://support.pipedrive.com/en/article/deal-card-customization-sorting).
- **Done collapsed with "Show more".** From Jira business boards' done housekeeping (https://support.atlassian.com/jira-software-cloud/docs/work-with-boards-in-business-projects/).
- **Generated How it works map, with blanks stated plainly.** From Pipefy Flow view (https://help.pipefy.com/en/articles/5368316-how-to-review-your-pipe-s-setup-in-flow) and phases as the stage contract (https://help.pipefy.com/en/articles/614634-the-basics-about-phases). It replaces the one-time strip, per NN/g onboarding guidance (https://www.nngroup.com/articles/onboarding-tutorials/).
- **Empty states that say where items come from and give a direct path.** From NN/g (https://www.nngroup.com/articles/empty-state-interface-design/).
- **Stage Stepper in the drawer; History newest first with stage markers.** From NN/g status trackers (https://www.nngroup.com/articles/status-tracker-progress-update/), Smashing progress trackers (https://www.smashingmagazine.com/2010/01/progress-trackers-in-web-design-examples-and-best-design-practices/) and GOV.UK task lists (https://design-system.service.gov.uk/patterns/complete-multiple-tasks/).
- **"Needs first" / "Needed by" plus a Ready banner.** From Asana dependencies (https://help.asana.com/s/article/use-dependencies-to-kick-work-off-at-the-right-time).
- **Set-up "Check" step that previews who sees and does what before going live (no test items).** From Kissflow simulate (https://kfdocs.kissflow.com/help/docs/build/processes/workflow-design/simulating-a-workflow).
- **Remove disabled with "N items are here", plus an edit impact line.** From HubSpot pipeline set-up (https://knowledge.hubspot.com/object-settings/set-up-and-customize-pipelines) and Jira's workflow editor (https://support.atlassian.com/jira-service-management-cloud/docs/using-the-new-workflow-editor/).
- **Set-up problems list for empty or deleted teams.** From Asana rules hygiene (https://help.asana.com/s/article/rules).
- **Manager rescue list.** From Kissflow admin actions (https://kfdocs.kissflow.com/help/docs/admin/processes/admin-actions-in-a-process).

## 7. What stays

These are unchanged:
- every transition rule;
- permissions and visibility (`sees`);
- limits;
- notification routing, emails, escalations and `remindDue`;
- storage in `db.pipelines` / `db.workItems`;
- the wire ops;
- `dropOn` and its pinned messages;
- the pinned nextStep strings;
- server bot and email wording except the two timelineText sentences in section 2;
- `flowOf`;
- Calendar, Palette and Decisions;
- the "Add to a pipeline" hover action;
- the Company sidebar row and badge.

## 8. Deliberately deferred

Each of these needs new stored fields or ops, or adds risk with little payoff now:
- per-stage target times (Proposal 3's `targetDays`), WIP limits;
- Report / "Post summary", the no-op walkthrough;
- inline group creation (the `groups` event replaces the whole array, so concurrent edits could be lost);
- swipe actions;
- snooze, followers;
- required vs optional checks;
- removing checks, links, files or comments;
- outcomes such as Cancelled;
- auto-assign on arrival;
- the "Add to a pipeline…" entry in the message More menu, and its details;
- splitting "Manage pipelines" into see and act.

## 9. Model and server changes (only two)

**A. Accept sets or clears the owner, in the same op.**

- `src/pipelines.ts` gets a new signature:
  `export function accept(p: Pipeline, item: WorkItem, a: Actor, now: number, owner?: { clear: boolean; to?: string }): Verdict`
- After the existing body (stage moved, checks copied, `accepted` entry added):
  - If `owner?.to`: `item.assignee = owner.to` and add `{kind:'assigned', to: owner.to, at: now, by: a.id}`.
  - Else if `owner?.clear`: `item.assignee = undefined` (no entry).
  - With `owner` undefined (the client preview in `dropOn`), the assignee is untouched.
- `server/pipelineRuntime.ts`, `case 'accept'`: **before** calling accept, read `const to = item.handoff && stageOf(p, item.handoff.to)`. Then:
  - `clear = !!item.assignee && !!to && !actorFor(item.assignee).on(to.team)`
  - `want = typeof ev.assignee === 'string' && to && sees(p, actorFor(ev.assignee)) && actorFor(ev.assignee).on(to.team) ? ev.assignee : undefined`
  - Call `accept(p, item, a, t, { clear, to: want })`. An invalid `assignee` is silently ignored.
  - The wire field is the **existing** `PipelineEvent.assignee`. There is no new field. Old clients still work and still get the clearing.
- **Announce every new entry, not only the last.** Replace the single `announce(p, item, entry, userId)` at runtime:369 with:
  `const start = lastBefore ? item.timeline.lastIndexOf(lastBefore) + 1 : 0; for (const e of item.timeline.slice(start)) announce(p, item, e, userId);`
  - The `accepted` entry still posts to the channel.
  - `assigned` DMs the new owner, except when it's the actor, because `tellAssignee` already skips `to === actor`.
  - Keep the existing `entry !== lastBefore` guard semantics.
- **Why:** today the previous team's person keeps the item in My tasks, Inbox and DMs, while the team now responsible looks unowned. A client follow-up `itemUpdate` would be two racy events and would double-post.

**B. Reordering can't make a handoff skip a stage.** Add to `stagesChange`, after the removed-stage check:
```
const idx = new Map(next.map((s, i) => [s.id, i]));
const skipped = items.find((i) => i.pipelineId === p.id && i.state === 'active' && i.handoff && idx.get(i.handoff.to) !== (idx.get(i.handoff.from) ?? -9) + 1);
if (skipped) return no(`Accept or take back the handoff into ${next[idx.get(skipped.handoff!.to)!]?.name ?? 'that stage'} first.`);
```
- **Why:** `update` already accepts a reordered array, so the UI can offer Move up and Move down on live pipelines. Without this rule, a reorder could leave a pending handoff aimed at a stage that is no longer next.

**Client-only, but behaviour changes:**
- `pipelineTemplates.ts`: the template match returns `''` instead of `options[0]` (line 59). The UI then requires a pick.
- timelineText: the two sentences in section 2.
- The `passes()` filters lose `'waiting'`. `'mine'` and `'all'` become active-only.

## 10. Matching server answers to requests (usePipelineRequest.ts)

There is no request id. This hook gives each sender one outstanding request:

```
send(ev, expect: (state: PipelineState) => boolean): void
// status: 'idle' | 'busy' | 'ok' | {error}
```

**Rules:**
1. While a request is busy, a plain `{t:'error'}` with no `code` that arrives **before** a push satisfying `expect` belongs to this request.
2. A push satisfying `expect` means `ok`.
3. Pushes that don't satisfy `expect` are ignored.
4. After 10 s, the result is error "Relay didn't confirm that. Check your connection and try again."

The server handles one socket's events in order, and its refusal is sent straight back, so mis-attribution needs another of the user's own tabs to fail at the same moment. That risk is accepted.

**`expect` per op:**

| Op | Success when the push shows |
|---|---|
| handoff | the item has a handoff, or state done |
| accept | the item's stageId is the old `handoff.to` |
| return / withdraw | no handoff |
| block | blocked matches the request |
| move | stageId is the target |
| check / itemUpdate / depends / comment / link / file | the item's `updatedAt` grew |
| item | a new item by me with that title, created after the send |
| create | a pipeline with the name and stage fingerprint |
| update | the stage fingerprint, name and description match |
| archive | `archived` matches |

The drawer stops listening to every `'error'` (PipelinesView.tsx:386) and uses this hook only.

## 11. Test plan

**Unit tests (`npm test`; add the new files to the script in package.json):**
- **src/pipelines.test.ts:**
  - accept with `{clear:true}` clears the assignee;
  - accept with `{to:'u2'}` sets it and appends `accepted` then `assigned`;
  - accept with no `owner` leaves it alone;
  - `stagesChange` refuses a reorder that makes a pending handoff skip, and allows a reorder with no pending handoffs.
- **server/pipelines.test.ts:**
  - accept by a Build member clears a Design assignee;
  - accept with `assignee` = a Build member sets them and DMs them 'ann assigned it to you';
  - accept with `assignee` = the actor gives no DM;
  - accept with `assignee` = a non-team user is ignored;
  - the updates channel still gets 'accepted it into';
  - a reorder via `update` with a pending handoff is refused with /take back the handoff/.
  - All existing pinned strings stay green.
- **src/pipelineView.test.ts:**
  - `sentBackOf`: returned → value; returned then handoff → null; returned then moved → null; returned entry trimmed by the cap → null.
  - `itemState` for all 7 rows of the table.
  - The new nextStep sent-back branch and the accept-branch wording.
  - timelineText for returned, withdrawn, waits and ready.
  - `rowActions` (disabled reason "Tick 2 more checks first", Move only for managers, Take back for a manager who is also the receiver).
  - `dueText`.
  - The filters without 'waiting'.
  - `handoffsForSpace` tests removed.
- **src/yourTurn.test.ts:**
  - each section's membership;
  - an item that qualifies for two sections appears only in the first;
  - an Everyone-owned stage lists only items assigned to me plus the "N more" count;
  - a manager on no team gets nothing.
- **src/pipelineSetup.test.ts:** no team → blocking; an empty group → blocking; all-Everyone → needs a tick; adjacent same team → advisory; member counts (group, space, default space excluding guests, inactive users and bots).
- **src/pipelineTemplates.test.ts:** an unmatched stage gives `''` (replacing the `space:general` fallback test). The comma-join helper and its test are deleted.
- **src/workHealth.test.ts:** the new labels, one row per item with the worst reason first, the "Nobody on it" exclusions, and the date-string change (no more '1970-01-12').
- **src/myTasks.test.ts:** "Car · Build".
- **src/needsYou.test.ts:** date strings if any change.

**Type check and build:** `npm run lint` (tsc), `npm run build`, then `npx astryx doctor --built dist`.

**Manual run** at 1280 px and at 375 px (`useMediaQuery` at 768), using a fresh workspace with only Everyone, plus a seeded one with 3 groups:
1. Set-up with a template in the fresh workspace forces "Pick a team" and the all-Everyone tick.
2. Your turn shows To accept → Accept with "Me" → the row moves into "Your team is working on", and the previous assignee is cleared.
3. Hand off disabled with its reason → tick checks → hand off → appears in "Waiting for others to accept" → Take back works.
4. Send back shows a pinned Banner until the next handoff.
5. Drag on desktop opens the drawer panel. A refused column shows its reason while hovering.
6. At 375 px: no horizontal scroll, the stage switcher works, every action is reachable from the row menu, and the drawer is full width.
7. Palette opens an item while Pipelines is already open.
8. Toast "Open" works.
9. Archive asks to confirm, and Restore works.
10. A refused stage removal keeps the dialog open with the edits intact.
11. A manager not on a team: Needs attention landing, "Act for" section, Take back visible.

## 12. Risks

- **Pinned tests:** listed per file in section 11. Server bot and email wording is kept except "sent it back to" and "took back the handoff". These change the channel posts for those two events. Call this out in release notes.
- **Assignee clearing** changes who gets DMs and due reminders. `remindDue` falls back to the updates channel when nobody is assigned, so there will be more channel posts.
- **Announcing all new entries:** any op that appends several entries now posts each one. Today only accept does. Check that the per-item post limiter (30 per 10 minutes) is untouched.
- **Showing waiting items in the receiving column** departs from placement by stageId. The "Waiting for others to accept" section and Take back mitigate it. `dropOn`'s accept branch becomes unused by the board but stays tested.
- **Request matching** without ids: see section 10. If it proves flaky, add an optional echoed `ref` to `{t:'error'}`. That is a small wire change, left out of this pass.
- **Naming admins** in member empty states shows their names to every member. Exclude inactive users and bots. Fall back to "a workspace admin" if roles aren't in the snapshot.
- **Unused Astryx components:** TabList, MoreMenu, Popover, Stepper, Timestamp, InfoTip and the Drawer experimental flag are new to this app. Read props with `npx astryx component` before use. Collab.css pipeline rules (161-171) and `width={272}` must be deleted, not ported.
- **Local storage keys** (`relay.pipelines.tab`, `.seen`, `.last`, the draft key) are per browser. A new device shows How it works once per pipeline again. That is acceptable, and far cheaper than the old always-on strip.
- **Stale checkout:** if a non-quiet `git fetch` reveals upstream commits, re-check accept, stagesChange, the template fallback and the pinned strings before building.
