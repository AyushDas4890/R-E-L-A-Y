# Pipelines: work that moves between teams

Status: built with the defaults below while the owner is away (master prompt, Phase 5). Storage stays on what
exists today; the storage choices that need a bucket, a dependency or a schema change wait for the owner.

## Goal

A company hands work from team to team, like a car moving down a line: Design → Development → QA → Release.
Each team finishes its part, hands the item on with a note, and the next team accepts it. Anyone involved can
see where everything is.

This is a new entity. The existing **Workflow** (keyword, join and schedule bot replies, `src/types.ts`
`Workflow`) is left alone.

## 1. Model

Stored in the workspace document, beside channels and groups. Both lists are new, so `normalize()` fills them
with `[]` for every stored workspace and cleans what it finds (`cleanPipelines`, `cleanItems`). No schema change:
the workspace document is already one JSON row or file.

```ts
type TeamRef = { kind: 'space'; id: string } | { kind: 'group'; id: string };

interface Stage { id: string; name: string; team: TeamRef; checklist: string[] }  // checklist = template

interface Pipeline {
  id: string; name: string; description: string;
  stages: Stage[];            // 2 to 12, in order
  createdBy: string; createdAt: number; archived?: boolean;
}

interface WorkItem {
  id: string; pipelineId: string; title: string; notes: string;
  stageId: string;            // where it is now
  state: 'active' | 'done';
  blocked?: { by: string; reason: string; at: number };
  handoff?: { from: string; to: string; by: string; note: string; at: number };  // stage ids; waiting to be accepted
  assignee?: string; due?: string;                 // due is a date, yyyy-mm-dd
  checks: Record<string, { text: string; done: boolean }[]>;  // per stage id, copied from the stage template
  files: ItemFile[]; links: { id: string; url: string; title: string }[];
  comments: { id: string; userId: string; text: string; ts: number }[];
  timeline: TimelineEntry[];
  createdBy: string; createdAt: number; updatedAt: number;
}

interface ItemFile { id: string; name: string; stageId: string; versions: (FileAttachment & { by: string; at: number })[] }

type TimelineEntry = { at: number; by: string } & (
  | { kind: 'created'; stageId: string } | { kind: 'handoff'; from: string; to: string; note: string }
  | { kind: 'accepted'; stageId: string } | { kind: 'returned'; stageId: string; note: string }
  | { kind: 'withdrawn'; stageId: string } | { kind: 'blocked'; reason: string } | { kind: 'unblocked' }
  | { kind: 'finished' } | { kind: 'file'; name: string; version: number } | { kind: 'assigned'; to?: string }
  | { kind: 'moved'; stageId: string; note: string });
```

A **team** is a teamspace (its members; the default space means everyone who isn't a guest) or a user group
(its members). A pipeline can mix both.

## 2. Transition rules (pure, `src/pipelines.ts`, with node:test)

Who counts as being on a stage: the members of its team. People with **Manage pipelines** (and the owner) can do
everything a team member can, so a stuck item can always be moved.

| Action | Who | Allowed when | Result |
|---|---|---|---|
| Create item | anyone who can see the pipeline and is on the first stage's team (or manages) | pipeline not archived | at stage 1, checklist copied, timeline `created` |
| Hand off | current stage's team | active, not blocked, no handoff waiting, every checklist item of this stage done, not the last stage | `handoff` set to the next stage, timeline `handoff` with the note; the next team is notified |
| Finish | current stage's team | as hand off, but on the last stage | `state: 'done'`, timeline `finished` |
| Accept | the receiving stage's team | handoff waiting | item moves to that stage, `handoff` cleared, timeline `accepted` |
| Return | the receiving stage's team | handoff waiting; a note is required | `handoff` cleared, item stays, timeline `returned` with the note; the sender team is notified |
| Withdraw | the sending stage's team | handoff waiting | `handoff` cleared, timeline `withdrawn` |
| Block / unblock | current stage's team | active; a reason is required to block | `blocked` set or cleared, timeline entry. A blocked item can't be handed off |
| Move to any stage | Manage pipelines only | active; a note is required | jumps there, clears handoff, timeline `moved` |
| Edit title, notes, assignee, due, links, checklist | current stage's team | active | updated; assignee must be able to see the pipeline |
| Add a file or a new version | current stage's team, with **Upload files** | active; limits below | a new file, or a new version of the file with the same name |
| Comment | anyone who can see the pipeline | always | added |
| Create, edit, archive pipelines | Manage pipelines | a stage can't be removed while items sit in it or wait for it | |

"Picks or confirms the next team": the handoff dialog names the receiving stage and its team, and the sender
confirms it. Handoffs go only to the next stage. Skipping ahead is a **Move** by someone who manages pipelines,
so the order of the line means something.

Progress: `finished stages / all stages` (a done item is 100%), shown as a bar with the current-stage badge.

## 3. Visibility

A pipeline is seen by the members of any of its stages' teams, by people with **Manage pipelines**, and by the
owner. Everyone else doesn't get it at all; the server filters what it sends. Guests see a pipeline only through
a team they belong to.

## 4. Events

- Client → server: one event, `{ t: 'pipeline', op, ... }`, with ops `create`, `update`, `archive` (pipelines)
  and `item`, `itemUpdate`, `handoff`, `accept`, `return`, `withdraw`, `block`, `move`, `check`, `file`,
  `link`, `comment` (items). Rate cost 5; a file costs as a message upload does.
- Server → client: `{ t: 'pipelines', pipelines, items }`, filtered for each person, sent with `init` and after
  every change. `{ t: 'pipelineNews', kind, itemId, title, stage }` is a toast for a handoff waiting for your
  team, a returned item, or an item finished.
- Audit log: `pipeline.create`, `pipeline.update`, `pipeline.archive`, `item.move` (Move only; the rest is the
  item's own timeline).

## 5. Where it shows

- **Pipelines** in the Company section of the sidebar, with a badge counting handoffs waiting for your teams.
- The pipeline page is a **board**: one column per stage, a card per item with title, assignee, due date,
  progress bar, and badges for **Blocked** and **Handoff waiting**. Done items sit in a closed "Done" column.
- The item opens in a side drawer: details, this stage's checklist, files with versions, links, notes,
  comments and the timeline, plus the action buttons that the rules allow for you.
- Each space's tree gets a **Handoffs** row through the existing `PageTree` `extraSpaceRows` slot. It shows the
  count of handoffs waiting for that space's stages and opens the list of them.

## 6. Storage (owner decision)

Today a file is either inline in the document (no Supabase) or uploaded to the `relay-files` bucket under an
unguessable path, and people get signed links that end (`server/links.ts`). The bucket itself is still public
(owner question 5 of Phase 4).

**Built now (option A, no bucket, dependency or schema change):** item files go through the same `FileStore`
as messages, so they get the same signed links. Versions are kept in the document: a file with the same name
on the same item adds a version. Limits: 8 MB a file (what fits through today's 12 MB WebSocket frame once
base64-encoded; the composer keeps its own 4 MB), 10 versions a file (the oldest is dropped from the item), 100 MB an item, 50 files an item.

**Proposed, waiting for the owner:**
- B. A dedicated private bucket `relay-pipelines` with Supabase's own size limit (for example 50 MB a file) and
  signed URLs, so big design files fit and the 8 MB cap rises for pipelines only. That's a bucket change.
- C. Make `relay-files` private (Phase 4, question 5). With A, that is enough for private storage.
- D. Uploading big files straight to storage with signed upload URLs, rather than through the WebSocket
  (12 MB frame limit today). This needs the bucket from B and some client work, but no new package.

## Decisions taken without the owner

1. Pipelines and items live in the workspace document, so there is no schema change.
2. A team is a teamspace or a user group, both of which already exist.
3. Handoffs go only to the next stage; people who manage pipelines can **Move** an item anywhere, with a note.
4. A stage's checklist must be complete before its team can hand off.
5. The receiving team can **Return** an item with a note; the prompt only asked for accept.
6. Visibility follows the stage teams (section 3); there is no per-pipeline sharing.
7. Notifications are in-app (a toast and the sidebar badge). When nobody on the receiving team is online, a
   handoff or a return is emailed to the team (owner's go-ahead, December 6): once per person, item, stage and
   kind a day, at most 25 people per handoff. Finishing an item is not emailed.
8. Storage option A, with the limits in section 6.

## Owner questions

1. Storage: stay with A, or add the private bucket B (and D for large files)?
2. ~~Should handoffs also be emailed to the receiving team when they're away?~~ Yes (built).
3. Should a stage be able to hand off to a team other than the next stage's own (routing), or is **Move** enough?

## Tests

- `src/pipelines.test.ts`: each row of the table in section 2, for an allowed and a refused case; the progress
  sum; the limits on files, versions and stages; `cleanPipelines` and `cleanItems` on bad stored data.
- `server/pipelines.test.ts` (real server): a two-team pipeline; an item with a file handed from Design to
  Development and accepted; a stranger gets nothing; a team member without **Upload files** is refused; the
  state survives a restart.
- A browser run moves one item with a file from Design to Development.
