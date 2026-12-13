// Pipelines on the server: applies the rules in src/pipelines.ts to the workspace document, checks who may do
// what, sends each person only the pipelines they can see, and tells receiving teams about handoffs.
// See docs/specs/2026-12-pipelines.md.
import { randomUUID } from 'node:crypto';
import type { FileAttachment, ServerEvent, User, UserGroup } from '../src/types.ts';
import { permissionsOf, type RoleDef } from '../src/roles.ts';
import {
  accept, addFile, addLink, check, cleanStages, comment, create, edit, escalations, giveBack, handoff, LIMITS, move, openDeps, sees,
  setBlocked, setWaitsOn, stageOf, stagesChange, waitingFor, withdraw,
  type Actor, type Pipeline, type PipelineEvent, type PipelineNewsKind, type PipelineState, type Stage, type TeamRef, type TimelineEntry, type WorkItem,
} from '../src/pipelines.ts';
import { timelineText } from '../src/pipelineView.ts';
import { cleanUpload } from './files.ts';
import { createLimiter } from './guards.ts';

export interface PipelineDeps {
  db: { pipelines: Pipeline[]; workItems: WorkItem[]; groups: UserGroup[]; users: Record<string, User>; roles: RoleDef[] };
  onSpace: (spaceId: string, userId: string) => boolean;
  // The spaces this person can see, so a stage can only be given to a team that exists.
  spacesFor: (userId: string) => string[];
  online: () => string[];
  sendToUser: (userId: string, ev: ServerEvent) => void;
  offload: (file: FileAttachment) => Promise<FileAttachment>;
  persist: () => void;
  audit: (actor: string, action: string, detail: string) => void;
  // Emails one person (by their workspace email), when email is set up. Used when nobody on a team is online.
  email?: (userId: string, subject: string, text: string) => void;
  // Relay Bot's messages about an item: in a pipeline's updates channel, and in a DM with the assignee.
  post?: (channelId: string, text: string, itemId: string, threadId?: string) => void;
  dm?: (userId: string, text: string, itemId: string) => void;
  // Whether this person may pick this channel for a pipeline's updates (a channel they can see, not a DM).
  channelOk?: (channelId: string, userId: string) => boolean;
  // A chat message this person can see, for an item made from it.
  // mayReply: whether they could post there themselves, so the bot's reply never says what they couldn't.
  messageFor?: (messageId: string, userId: string) => { channelId: string; text: string; threadId: string; mayReply: boolean } | null;
  now?: () => number;
}

// Handing off and returning wait on another team, so when none of that team is online they get an email:
// once per person, item, stage and kind a day (an item handed back and forth doesn't flood anyone), and to
// at most this many people per handoff.
const MAX_EMAILED_PER_HANDOFF = 25;
const EMAILED: PipelineNewsKind[] = ['handoff', 'returned', 'ready'];
// Escalations go to this many of the people who manage pipelines, the pipeline's creator first.
const MAX_ESCALATED_TO = 5;

// What the updates channel hears about, and what the assignee hears about work on their item by someone else.
const POSTED: TimelineEntry['kind'][] = ['created', 'handoff', 'accepted', 'returned', 'blocked', 'unblocked', 'finished', 'moved', 'ready'];
const TOLD_ASSIGNEE: TimelineEntry['kind'][] = ['assigned', 'handoff', 'accepted', 'returned', 'blocked', 'moved', 'finished', 'ready'];
const DAY = 86_400_000;

// Relay Bot's words for an update: the item and its pipeline, then what happened, as the timeline says it.
// Titles, notes and names are other people's text, so nothing in them may turn into a mention (which would
// notify someone) or break the bold around the title.
export function updateText(p: Pipeline, item: WorkItem, line: string): string {
  return `**${item.title.replace(/\*/g, '∗')}** · ${p.name}\n${line}`.replace(/</g, '‹');
}

export function tookText(item: WorkItem, at: number): string {
  const days = Math.floor((at - item.createdAt) / DAY);
  return days <= 0 ? 'Started and finished the same day.' : `${days} ${days === 1 ? 'day' : 'days'} from start to finish.`;
}

export function createPipelines(deps: PipelineDeps) {
  const { db } = deps;
  const now = deps.now ?? Date.now;

  function actorFor(userId: string): Actor {
    const user = db.users[userId];
    const perms = permissionsOf(user, db.roles);
    const on = (team: TeamRef): boolean => {
      if (!user || user.inactive || user.bot) return false;
      if (team.kind === 'space') return deps.onSpace(team.id, userId);
      return !!db.groups.find((g) => g.id === team.id)?.members.includes(userId);
    };
    return { id: userId, on, manages: perms.has('managePipelines'), uploads: perms.has('uploadFiles') };
  }

  // What one person gets: the pipelines they can see, their items, and how many handoffs wait for their teams.
  function stateFor(userId: string): PipelineState {
    const a = actorFor(userId);
    const pipelines = db.pipelines.filter((p) => sees(p, a));
    const byId = new Map(pipelines.map((p) => [p.id, p]));
    // openDeps counts what an item waits on in pipelines this person can't see too, without naming it.
    const items = db.workItems.filter((i) => byId.has(i.pipelineId)).map((i) => (i.waitsOn?.length ? { ...i, openDeps: openDeps(i, db.workItems).length } : i));
    return { pipelines, items, waiting: items.filter((i) => waitingFor(byId.get(i.pipelineId)!, i, a)).length };
  }

  function pushAll(): void {
    for (const userId of new Set(deps.online())) deps.sendToUser(userId, { t: 'pipelines', ...stateFor(userId) });
  }

  const emailOnce = createLimiter(1, 24 * 3600_000);
  // Someone blocking and unblocking over and over can't flood a channel or a person.
  const postOnce = createLimiter(30, 10 * 60_000);
  const dmOnce = createLimiter(10, 10 * 60_000);
  // Every new item is a post in the updates channel, so one person can't start hundreds in a minute.
  const createOnce = createLimiter(30, 60_000);
  const nameOf = (id: string) => db.users[id]?.name ?? 'Someone';

  function announce(p: Pipeline, item: WorkItem, entry: TimelineEntry, actor: string): void {
    let line = timelineText(entry, nameOf, p);
    if (entry.kind === 'finished') line += `. ${tookText(item, entry.at)}`;
    const text = updateText(p, item, line);
    if (p.channelId && POSTED.includes(entry.kind) && postOnce(item.id)) deps.post?.(p.channelId, text, item.id);
    tellAssignee(p, item, entry.kind === 'assigned' ? entry.to : item.assignee, actor, TOLD_ASSIGNEE.includes(entry.kind) ? text : null);
  }

  // Only someone who can still see the pipeline hears about it, and never about their own doing.
  function tellAssignee(p: Pipeline, item: WorkItem, to: string | undefined, actor: string, text: string | null): void {
    if (!text || !to || to === actor || !sees(p, actorFor(to)) || !dmOnce(`${to} ${item.id}`)) return;
    deps.dm?.(to, text, item.id);
  }

  // A channel from a client: left as it is (undefined), none (null), or one this person may pick.
  const badChannel = (raw: unknown, userId: string): boolean =>
    raw !== undefined && raw !== null && (typeof raw !== 'string' || !deps.channelOk?.(raw, userId));

  // Everyone on a stage's team except whoever just acted hears about it: a toast for those online, or an email
  // when none of them is.
  function tell(p: Pipeline, stageId: string, except: string, kind: PipelineNewsKind, item: WorkItem): void {
    const stage = stageOf(p, stageId);
    if (!stage) return;
    const online = new Set(deps.online());
    let told = 0;
    for (const userId of online) {
      if (userId !== except && actorFor(userId).on(stage.team)) {
        deps.sendToUser(userId, { t: 'pipelineNews', kind, itemId: item.id, title: item.title, stage: stage.name });
        told += 1;
      }
    }
    if (told || !deps.email || !EMAILED.includes(kind)) return;
    const by = db.users[except]?.name ?? 'Someone';
    const note = kind === 'handoff' ? item.handoff?.note : [...item.timeline].reverse().find((e) => e.kind === 'returned')?.note;
    const subject = kind === 'handoff' ? `“${item.title}” is waiting for ${stage.name}` : kind === 'ready' ? `“${item.title}” is ready to go ahead` : `“${item.title}” came back to ${stage.name}`;
    const what = kind === 'handoff'
      ? `${by} handed “${item.title}” to ${stage.name} in ${p.name}. Someone on the team needs to accept it.`
      : kind === 'ready'
        ? `Everything “${item.title}” in ${p.name} waited on is finished, so ${stage.name} can go ahead with it.`
        : `${by} returned “${item.title}” to ${stage.name} in ${p.name}.`;
    const text = note?.trim() ? `${what}\n\nTheir note: ${note.trim()}` : what;
    const team = Object.keys(db.users).filter((id) => id !== except && actorFor(id).on(stage.team)).slice(0, MAX_EMAILED_PER_HANDOFF);
    for (const userId of team) if (emailOnce(`${userId} ${item.id} ${stageId} ${kind}`)) deps.email(userId, subject, text);
  }

  // Due dates (UTC days, like the calendar): on the day an active item is due, or the first check after, its
  // assignee gets a Relay Bot DM; with nobody assigned, the updates channel hears instead. Once per due date.
  // Returns whether anything changed, so the caller saves.
  function remindDue(today: string): boolean {
    let changed = false;
    for (const item of db.workItems) {
      if (item.state !== 'active' || !item.due || item.due > today || item.remindedFor === item.due) continue;
      const p = db.pipelines.find((x) => x.id === item.pipelineId);
      if (!p || p.archived) continue;
      item.remindedFor = item.due;
      changed = true;
      const text = updateText(p, item, item.due === today ? `It’s due today (${item.due}).` : `It was due on ${item.due} and isn’t finished.`);
      if (item.assignee && db.users[item.assignee] && sees(p, actorFor(item.assignee))) deps.dm?.(item.assignee, text, item.id);
      else if (p.channelId) deps.post?.(p.channelId, text, item.id);
    }
    if (changed) pushAll();
    return changed;
  }

  // When an item finishes, the items that waited only on it (or on it last) are ready: their stage's team, their
  // assignee and their updates channel hear so. Nothing names the finished item, which they may not be able to see.
  function readyDependents(done: WorkItem, actor: string): void {
    const t = now();
    for (const d of db.workItems) {
      if (d.state !== 'active' || !d.waitsOn?.includes(done.id) || openDeps(d, db.workItems).length) continue;
      const dp = db.pipelines.find((x) => x.id === d.pipelineId);
      if (!dp || dp.archived) continue;
      const entry: TimelineEntry = { kind: 'ready', at: t, by: actor };
      d.timeline = [...d.timeline, entry].slice(-LIMITS.timeline);
      d.updatedAt = t;
      announce(dp, d, entry, actor);
      tell(dp, d.stageId, actor, 'ready', d);
    }
  }

  // Work stuck for days goes up: once per handoff, due date or block, Relay Bot posts in the updates channel and
  // DMs the people who manage pipelines (the creator first). Returns whether anything changed, so the caller saves.
  function escalate(today: string): boolean {
    const t = now();
    let changed = false;
    const managers = Object.keys(db.users).filter((id) => !db.users[id].inactive && !db.users[id].bot && actorFor(id).manages);
    for (const item of db.workItems) {
      const p = db.pipelines.find((x) => x.id === item.pipelineId);
      if (!p) continue;
      const due = escalations(p, item, t, today);
      if (!due.length) continue;
      item.escalated = [...(item.escalated ?? []), ...due.map((e) => e.key)].slice(-20);
      changed = true;
      const waiting = db.workItems.filter((d) => d.state === 'active' && d.waitsOn?.includes(item.id)).length;
      const chain = waiting ? ` ${waiting === 1 ? 'Another item waits' : `${waiting} other items wait`} on it.` : '';
      const text = updateText(p, item, `Escalated: ${due.map((e) => e.line).join(' ')}${chain}`);
      if (p.channelId) deps.post?.(p.channelId, text, item.id);
      const to = [p.createdBy, ...managers.filter((id) => id !== p.createdBy)].filter((id) => managers.includes(id)).slice(0, MAX_ESCALATED_TO);
      for (const userId of to) if (dmOnce(`${userId} ${item.id}`)) deps.dm?.(userId, text, item.id);
    }
    if (changed) pushAll();
    return changed;
  }

  function teamExists(team: TeamRef, userId: string): boolean {
    return team.kind === 'space' ? deps.spacesFor(userId).includes(team.id) : db.groups.some((g) => g.id === team.id);
  }

  // Stages from a client: ids it made up are fine as long as they're unique; every team has to exist.
  function stagesFrom(raw: unknown, userId: string): Stage[] | string {
    const list = Array.isArray(raw) ? raw.map((s) => ({ ...s, id: typeof s?.id === 'string' && s.id ? s.id : randomUUID().slice(0, 8) })) : raw;
    const stages = cleanStages(list);
    if (!stages) return `A pipeline needs ${LIMITS.stagesMin} to ${LIMITS.stagesMax} stages, each with a name and a team.`;
    const missing = stages.find((s) => !teamExists(s.team, userId));
    return missing ? `The team for ${missing.name} no longer exists.` : stages;
  }

  // Returns an error message for the person, or nothing when it worked.
  async function handle(userId: string, ev: PipelineEvent): Promise<string | void> {
    const a = actorFor(userId);
    const t = now();
    const id = typeof ev.id === 'string' ? ev.id : '';

    if (ev.op === 'create' || ev.op === 'update' || ev.op === 'archive') {
      if (!a.manages) return 'You need “Manage pipelines” to set up pipelines.';
      if (ev.op === 'create') {
        if (db.pipelines.length >= LIMITS.pipelines) return `A workspace can have up to ${LIMITS.pipelines} pipelines.`;
        const name = typeof ev.name === 'string' ? ev.name.trim().slice(0, 80) : '';
        if (!name) return 'Give the pipeline a name.';
        const stages = stagesFrom(ev.stages, userId);
        if (typeof stages === 'string') return stages;
        if (badChannel(ev.channelId, userId)) return 'Pick a channel you can see for the updates.';
        const p: Pipeline = { id: randomUUID(), name, description: typeof ev.description === 'string' ? ev.description.slice(0, 500) : '', stages, createdBy: userId, createdAt: t, channelId: ev.channelId ?? undefined };
        db.pipelines.push(p);
        deps.audit(userId, 'pipeline.create', `${name}: ${stages.map((s) => s.name).join(' → ')}`);
      } else {
        const p = db.pipelines.find((x) => x.id === id);
        if (!p) return 'That pipeline no longer exists.';
        if (ev.op === 'archive') {
          p.archived = ev.archived === true || undefined;
          deps.audit(userId, 'pipeline.archive', `${p.name}${p.archived ? '' : ' (restored)'}`);
        } else {
          if (typeof ev.name === 'string' && ev.name.trim()) p.name = ev.name.trim().slice(0, 80);
          if (typeof ev.description === 'string') p.description = ev.description.slice(0, 500);
          if (badChannel(ev.channelId, userId)) return 'Pick a channel you can see for the updates.';
          if (ev.channelId !== undefined) p.channelId = ev.channelId ?? undefined;
          if (ev.stages !== undefined) {
            const stages = stagesFrom(ev.stages, userId);
            if (typeof stages === 'string') return stages;
            const v = stagesChange(p, stages, db.workItems);
            if (!v.ok) return v.message;
            p.stages = stages;
          }
          deps.audit(userId, 'pipeline.update', `${p.name}: ${p.stages.map((s) => s.name).join(' → ')}`);
        }
      }
      deps.persist();
      pushAll();
      return;
    }

    if (ev.op === 'item') {
      const p = db.pipelines.find((x) => x.id === id);
      if (!p || !sees(p, a)) return 'That pipeline no longer exists.';
      if (db.workItems.filter((i) => i.pipelineId === p.id).length >= LIMITS.itemsPerPipeline) return `A pipeline can hold up to ${LIMITS.itemsPerPipeline} items.`;
      if (!createOnce(userId)) return 'That’s a lot of new items at once. Wait a minute and try again.';
      const assignee = typeof ev.assignee === 'string' && sees(p, actorFor(ev.assignee)) ? ev.assignee : undefined;
      const from = typeof ev.messageId === 'string' ? deps.messageFor?.(ev.messageId, userId) ?? null : undefined;
      if (from === null) return 'That message is gone, or you can’t see it.';
      const r = create(p, a, { id: randomUUID(), title: String(ev.title ?? ''), notes: typeof ev.notes === 'string' ? ev.notes : from?.text ?? '', assignee, due: ev.due }, t);
      if (!r.ok) return r.message;
      if (from && typeof ev.messageId === 'string') r.item.source = { channelId: from.channelId, messageId: ev.messageId, threadId: from.threadId };
      db.workItems.push(r.item);
      deps.persist();
      pushAll();
      announce(p, r.item, r.item.timeline[0], userId);
      // The conversation it came from hears where it went.
      if (from?.mayReply) deps.post?.(from.channelId, updateText(p, r.item, `${nameOf(userId)} added this to ${p.stages[0].name}`), r.item.id, from.threadId);
      if (r.item.assignee) tellAssignee(p, r.item, r.item.assignee, userId, updateText(p, r.item, `${nameOf(userId)} assigned it to you`));
      return;
    }

    const item = db.workItems.find((i) => i.id === id);
    const p = item && db.pipelines.find((x) => x.id === item.pipelineId);
    if (!item || !p || !sees(p, a)) return 'That item no longer exists.';
    const note = typeof ev.note === 'string' ? ev.note : '';
    const lastBefore = item.timeline.at(-1);
    const wasDone = item.state === 'done';
    let news: { stageId: string; kind: PipelineNewsKind } | null = null;
    let verdict: { ok: boolean; message?: string };

    switch (ev.op) {
      case 'handoff': {
        verdict = handoff(p, item, a, note, t);
        if (verdict.ok) news = item.state === 'done' ? { stageId: p.stages[0].id, kind: 'finished' } : { stageId: item.handoff!.to, kind: 'handoff' };
        break;
      }
      case 'accept': {
        // Ownership follows the work: an assignee who isn't on the receiving team is cleared, and the person who
        // accepts can name who is on it now (someone on that team who can see the pipeline; anyone else is ignored).
        const to = item.handoff && stageOf(p, item.handoff.to);
        const clear = !!item.assignee && !!to && !actorFor(item.assignee).on(to.team);
        const want = typeof ev.assignee === 'string' && to && sees(p, actorFor(ev.assignee)) && actorFor(ev.assignee).on(to.team) ? ev.assignee : undefined;
        verdict = accept(p, item, a, t, { clear, to: want });
        break;
      }
      case 'return': {
        const from = item.handoff?.from;
        verdict = giveBack(p, item, a, note, t);
        if (verdict.ok && from) news = { stageId: from, kind: 'returned' };
        break;
      }
      case 'withdraw':
        verdict = withdraw(p, item, a, t);
        break;
      case 'block':
        verdict = setBlocked(p, item, a, typeof ev.reason === 'string' ? ev.reason : null, t);
        break;
      case 'depends': {
        const ids = Array.isArray(ev.ids) ? ev.ids.filter((x): x is string => typeof x === 'string') : [];
        verdict = setWaitsOn(p, item, a, ids, db.workItems, (other) => {
          const op = db.pipelines.find((x) => x.id === other.pipelineId);
          return !!op && sees(op, a);
        }, t);
        break;
      }
      case 'move':
        verdict = move(p, item, a, typeof ev.stageId === 'string' ? ev.stageId : '', note, t);
        if (verdict.ok) deps.audit(userId, 'item.move', `${item.title} → ${stageOf(p, item.stageId)?.name ?? ''}: ${note.trim().slice(0, 100)}`);
        break;
      case 'check':
        verdict = check(p, item, a, Number(ev.index), ev.done === true, t);
        break;
      case 'itemUpdate': {
        const raw = ev.patch && typeof ev.patch === 'object' ? ev.patch : {};
        const str = (v: unknown) => (typeof v === 'string' ? v : undefined);
        const patch = {
          title: str(raw.title), notes: str(raw.notes), addCheck: str(raw.addCheck),
          assignee: raw.assignee === null ? null : str(raw.assignee),
          due: raw.due === null ? null : str(raw.due),
        };
        verdict = edit(p, item, a, patch, t, (uid) => Object.hasOwn(db.users, uid) && sees(p, actorFor(uid)));
        break;
      }
      case 'link':
        verdict = addLink(p, item, a, { id: randomUUID(), url: String(ev.url ?? '').trim(), title: String(ev.title ?? '') }, t);
        break;
      case 'comment':
        verdict = comment(p, item, a, { id: randomUUID(), userId, text: String(ev.text ?? ''), ts: t });
        break;
      case 'file': {
        const upload = cleanUpload(ev.file);
        if (!upload) return 'That file couldn’t be read.';
        // Ask the rules first, on a copy, so a refused file is never stored.
        const dry = addFile(p, structuredClone(item), a, upload, 'dry', t);
        if (!dry.ok) return dry.message;
        let stored: FileAttachment;
        try {
          stored = await deps.offload(upload);
        } catch (e) {
          console.error('pipeline file upload failed', e);
          return 'The file couldn’t be stored. Try again.';
        }
        verdict = addFile(p, item, a, stored, randomUUID(), t);
        break;
      }
      default:
        return 'Unknown pipeline action.';
    }
    if (!verdict.ok) return verdict.message ?? 'That didn’t work.';
    deps.persist();
    pushAll();
    if (news) tell(p, news.stageId, userId, news.kind, item);
    // Every entry this op added is announced (accepting and assigning in one op makes two), in order.
    const start = lastBefore ? item.timeline.lastIndexOf(lastBefore) + 1 : 0;
    if (!lastBefore || start > 0) for (const e of item.timeline.slice(start)) announce(p, item, e, userId);
    else if (item.timeline.at(-1) !== lastBefore) announce(p, item, item.timeline.at(-1)!, userId);
    if (!wasDone && item.state === 'done') {
      readyDependents(item, userId);
      deps.persist();
      pushAll();
    }
    if (ev.op === 'comment') tellAssignee(p, item, item.assignee, userId, updateText(p, item, `${nameOf(userId)} commented: “${item.comments.at(-1)?.text ?? ''}”`));
  }

  return { handle, stateFor, pushAll, actorFor, remindDue, escalate };
}
