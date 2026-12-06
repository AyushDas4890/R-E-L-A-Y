// Pipelines on the server: applies the rules in src/pipelines.ts to the workspace document, checks who may do
// what, sends each person only the pipelines they can see, and tells receiving teams about handoffs.
// See docs/specs/2026-12-pipelines.md.
import { randomUUID } from 'node:crypto';
import type { FileAttachment, ServerEvent, User, UserGroup } from '../src/types.ts';
import { permissionsOf, type RoleDef } from '../src/roles.ts';
import {
  accept, addFile, addLink, check, cleanStages, comment, create, edit, giveBack, handoff, LIMITS, move, sees, setBlocked, stageOf,
  stagesChange, waitingFor, withdraw,
  type Actor, type Pipeline, type PipelineEvent, type PipelineNewsKind, type PipelineState, type Stage, type TeamRef, type WorkItem,
} from '../src/pipelines.ts';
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
  now?: () => number;
}

// Handing off and returning wait on another team, so when none of that team is online they get an email:
// once per person, item, stage and kind a day (an item handed back and forth doesn't flood anyone), and to
// at most this many people per handoff.
const MAX_EMAILED_PER_HANDOFF = 25;
const EMAILED: PipelineNewsKind[] = ['handoff', 'returned'];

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
    const items = db.workItems.filter((i) => byId.has(i.pipelineId));
    return { pipelines, items, waiting: items.filter((i) => waitingFor(byId.get(i.pipelineId)!, i, a)).length };
  }

  function pushAll(): void {
    for (const userId of new Set(deps.online())) deps.sendToUser(userId, { t: 'pipelines', ...stateFor(userId) });
  }

  const emailOnce = createLimiter(1, 24 * 3600_000);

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
    const subject = kind === 'handoff' ? `“${item.title}” is waiting for ${stage.name}` : `“${item.title}” came back to ${stage.name}`;
    const what = kind === 'handoff'
      ? `${by} handed “${item.title}” to ${stage.name} in ${p.name}. Someone on the team needs to accept it.`
      : `${by} returned “${item.title}” to ${stage.name} in ${p.name}.`;
    const text = note?.trim() ? `${what}\n\nTheir note: ${note.trim()}` : what;
    const team = Object.keys(db.users).filter((id) => id !== except && actorFor(id).on(stage.team)).slice(0, MAX_EMAILED_PER_HANDOFF);
    for (const userId of team) if (emailOnce(`${userId} ${item.id} ${stageId} ${kind}`)) deps.email(userId, subject, text);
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
        const p: Pipeline = { id: randomUUID(), name, description: typeof ev.description === 'string' ? ev.description.slice(0, 500) : '', stages, createdBy: userId, createdAt: t };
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
      const assignee = typeof ev.assignee === 'string' && sees(p, actorFor(ev.assignee)) ? ev.assignee : undefined;
      const r = create(p, a, { id: randomUUID(), title: String(ev.title ?? ''), notes: typeof ev.notes === 'string' ? ev.notes : '', assignee, due: ev.due }, t);
      if (!r.ok) return r.message;
      db.workItems.push(r.item);
      deps.persist();
      pushAll();
      return;
    }

    const item = db.workItems.find((i) => i.id === id);
    const p = item && db.pipelines.find((x) => x.id === item.pipelineId);
    if (!item || !p || !sees(p, a)) return 'That item no longer exists.';
    const note = typeof ev.note === 'string' ? ev.note : '';
    let news: { stageId: string; kind: PipelineNewsKind } | null = null;
    let verdict: { ok: boolean; message?: string };

    switch (ev.op) {
      case 'handoff': {
        verdict = handoff(p, item, a, note, t);
        if (verdict.ok) news = item.state === 'done' ? { stageId: p.stages[0].id, kind: 'finished' } : { stageId: item.handoff!.to, kind: 'handoff' };
        break;
      }
      case 'accept':
        verdict = accept(p, item, a, t);
        break;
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
  }

  return { handle, stateFor, pushAll, actorFor };
}
