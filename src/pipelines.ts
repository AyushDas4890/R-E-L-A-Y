// Pipelines: ordered stages owned by teams, and work items handed from one team to the next. The rules here are
// pure: the server applies them to the workspace document and saves it; the client uses them only to show the
// buttons the server would allow. See docs/specs/2026-12-pipelines.md (section 2 is the table these follow).
import type { FileAttachment } from './types.ts';

export type TeamRef = { kind: 'space'; id: string } | { kind: 'group'; id: string };
export interface Stage { id: string; name: string; team: TeamRef; checklist: string[] }
export interface Pipeline {
  id: string;
  name: string;
  description: string;
  stages: Stage[];
  createdBy: string;
  createdAt: number;
  archived?: boolean;
  // Where Relay Bot posts the item's handoffs, returns, blocks and finishes, if anywhere.
  channelId?: string;
}
export interface CheckItem { text: string; done: boolean }
export type FileVersion = FileAttachment & { by: string; at: number };
export interface ItemFile { id: string; name: string; stageId: string; versions: FileVersion[] }
export interface ItemLink { id: string; url: string; title: string }
export interface ItemComment { id: string; userId: string; text: string; ts: number }
export type TimelineEntry = { at: number; by: string } & (
  | { kind: 'created'; stageId: string }
  | { kind: 'handoff'; from: string; to: string; note: string }
  | { kind: 'accepted'; stageId: string }
  | { kind: 'returned'; stageId: string; note: string }
  | { kind: 'withdrawn'; stageId: string }
  | { kind: 'blocked'; reason: string }
  | { kind: 'unblocked' }
  | { kind: 'finished' }
  | { kind: 'file'; name: string; version: number }
  | { kind: 'assigned'; to?: string }
  | { kind: 'moved'; stageId: string; note: string }
  // What it waits on changed (only how many: the other items may be in pipelines some readers can't see).
  | { kind: 'waits'; count: number }
  // Everything it waited on is finished; `by` finished the last of them.
  | { kind: 'ready' }
);
export interface WorkItem {
  id: string;
  pipelineId: string;
  title: string;
  notes: string;
  stageId: string;
  state: 'active' | 'done';
  blocked?: { by: string; reason: string; at: number };
  handoff?: { from: string; to: string; by: string; note: string; at: number };
  assignee?: string;
  due?: string;
  // The due date someone was last reminded about, so each date is reminded once.
  remindedFor?: string;
  // Other items (in any pipeline) that have to finish before this one can go ahead.
  waitsOn?: string[];
  // What has been escalated already (src/pipelines.ts `escalations`), so a restart doesn't repeat it.
  escalated?: string[];
  // Sent to clients only, never stored: how many items it waits on aren't finished, including ones the reader
  // can't see.
  openDeps?: number;
  checks: Record<string, CheckItem[]>;
  files: ItemFile[];
  links: ItemLink[];
  comments: ItemComment[];
  timeline: TimelineEntry[];
  // The chat message it was made from, and the thread that message is in (its own id when it isn't a reply).
  source?: { channelId: string; messageId: string; threadId: string };
  createdBy: string;
  createdAt: number;
  updatedAt: number;
}

export const LIMITS = {
  stagesMin: 2,
  stagesMax: 12,
  pipelines: 50,
  itemsPerPipeline: 1000,
  // A file has to fit through the WebSocket (12 MB a frame) once base64 makes it a third bigger.
  fileBytes: 8 * 1024 * 1024,
  versions: 10,
  filesPerItem: 50,
  itemBytes: 100 * 1024 * 1024,
  checks: 30,
  links: 30,
  comments: 500,
  timeline: 500,
  text: 200,
  notes: 5000,
  waitsOn: 10,
} as const;

const DAY = 86_400_000;
// When something stuck goes up to the people who manage pipelines (src/pipelines.ts `escalations`).
export const ESCALATE = { handoffDays: 2, overdueDays: 2, blockedDays: 3 } as const;

// The person acting: which teams they're on, and what their role lets them do here.
export interface Actor {
  id: string;
  on: (team: TeamRef) => boolean;
  // "Manage pipelines" (or the owner): may do anything a team member may, and move items anywhere.
  manages: boolean;
  uploads: boolean;
}

export type Verdict = { ok: true } | { ok: false; message: string };
const yes: Verdict = { ok: true };
const no = (message: string): Verdict => ({ ok: false, message });

export const stageIndex = (p: Pipeline, stageId: string): number => p.stages.findIndex((s) => s.id === stageId);
export const stageOf = (p: Pipeline, stageId: string): Stage | undefined => p.stages.find((s) => s.id === stageId);
const onStage = (p: Pipeline, stageId: string | undefined, a: Actor): boolean => {
  const s = stageId ? stageOf(p, stageId) : undefined;
  return a.manages || (!!s && a.on(s.team));
};

export const sees = (p: Pipeline, a: Actor): boolean => a.manages || p.stages.some((s) => a.on(s.team));

// How far along an item is: the stages it has finished out of all of them.
export function progressOf(p: Pipeline, item: WorkItem): number {
  if (item.state === 'done') return 1;
  const at = Math.max(0, stageIndex(p, item.stageId));
  return p.stages.length ? at / p.stages.length : 0;
}

const checklistFor = (s: Stage): CheckItem[] => s.checklist.map((text) => ({ text, done: false }));
const touch = (item: WorkItem, now: number, entry?: TimelineEntry) => {
  item.updatedAt = now;
  if (entry) item.timeline = [...item.timeline, entry].slice(-LIMITS.timeline);
};

export function create(p: Pipeline, a: Actor, fields: { id: string; title: string; notes?: string; assignee?: string; due?: string }, now: number): { ok: true; item: WorkItem } | { ok: false; message: string } {
  if (p.archived) return { ok: false, message: 'This pipeline is archived.' };
  const first = p.stages[0];
  if (!first || !onStage(p, first.id, a)) return { ok: false, message: `Only ${first ? `the team on ${first.name}` : 'a team on the first stage'} can start an item here.` };
  const title = fields.title.trim().slice(0, LIMITS.text);
  if (!title) return { ok: false, message: 'Give the item a title.' };
  const item: WorkItem = {
    id: fields.id, pipelineId: p.id, title, notes: (fields.notes ?? '').slice(0, LIMITS.notes), stageId: first.id, state: 'active',
    assignee: fields.assignee, due: cleanDue(fields.due), checks: { [first.id]: checklistFor(first) }, files: [], links: [], comments: [],
    timeline: [{ kind: 'created', stageId: first.id, at: now, by: a.id }], createdBy: a.id, createdAt: now, updatedAt: now,
  };
  return { ok: true, item };
}

// The checks for a stage, from the item if it has been there, otherwise fresh from the stage's template.
export const checksAt = (p: Pipeline, item: WorkItem, stageId: string): CheckItem[] => item.checks[stageId] ?? checklistFor(stageOf(p, stageId) ?? { id: '', name: '', team: { kind: 'group', id: '' }, checklist: [] });

function workable(p: Pipeline, item: WorkItem, a: Actor): Verdict {
  if (p.archived) return no('This pipeline is archived.');
  if (item.state === 'done') return no('This item is finished.');
  if (!onStage(p, item.stageId, a)) return no(`Only the team on ${stageOf(p, item.stageId)?.name ?? 'this stage'} can do that now.`);
  return yes;
}

// Handing on to the next stage, or finishing on the last one. The checklist of this stage has to be done first.
export function handoff(p: Pipeline, item: WorkItem, a: Actor, note: string, now: number): Verdict {
  const w = workable(p, item, a);
  if (!w.ok) return w;
  if (item.blocked) return no('Unblock the item before handing it on.');
  if (item.handoff) return no('A handoff is already waiting to be accepted.');
  const open = checksAt(p, item, item.stageId).filter((c) => !c.done).length;
  if (open) return no(`Finish this stage’s checklist first (${open} left).`);
  const at = stageIndex(p, item.stageId);
  const next = p.stages[at + 1];
  const text = note.trim().slice(0, LIMITS.notes);
  if (!next) {
    item.state = 'done';
    touch(item, now, { kind: 'finished', at: now, by: a.id });
    return yes;
  }
  item.handoff = { from: item.stageId, to: next.id, by: a.id, note: text, at: now };
  touch(item, now, { kind: 'handoff', from: item.stageId, to: next.id, note: text, at: now, by: a.id });
  return yes;
}

function receiving(p: Pipeline, item: WorkItem, a: Actor): Verdict {
  if (p.archived) return no('This pipeline is archived.');
  if (!item.handoff) return no('Nothing is waiting to be accepted.');
  if (!onStage(p, item.handoff.to, a)) return no(`Only the team on ${stageOf(p, item.handoff.to)?.name ?? 'the next stage'} can answer this handoff.`);
  return yes;
}

// Accepting can also say who is on it now, in the same step: `owner.to` assigns that person, `owner.clear`
// drops an assignee who isn't on the receiving team. Without `owner` (the board's preview) the assignee stays.
export function accept(p: Pipeline, item: WorkItem, a: Actor, now: number, owner?: { clear: boolean; to?: string }): Verdict {
  const r = receiving(p, item, a);
  if (!r.ok || !item.handoff) return r;
  const to = item.handoff.to;
  item.stageId = to;
  item.handoff = undefined;
  item.checks = { ...item.checks, [to]: checksAt(p, item, to) };
  touch(item, now, { kind: 'accepted', stageId: to, at: now, by: a.id });
  if (owner?.to) {
    item.assignee = owner.to;
    touch(item, now, { kind: 'assigned', to: owner.to, at: now, by: a.id });
  } else if (owner?.clear) {
    item.assignee = undefined;
  }
  return yes;
}

// The receiving team sends it back with a reason; the item stays where it was.
export function giveBack(p: Pipeline, item: WorkItem, a: Actor, note: string, now: number): Verdict {
  const r = receiving(p, item, a);
  if (!r.ok || !item.handoff) return r;
  const text = note.trim().slice(0, LIMITS.notes);
  if (!text) return no('Say why you’re returning it.');
  item.handoff = undefined;
  touch(item, now, { kind: 'returned', stageId: item.stageId, note: text, at: now, by: a.id });
  return yes;
}

export function withdraw(p: Pipeline, item: WorkItem, a: Actor, now: number): Verdict {
  if (!item.handoff) return no('Nothing is waiting to be accepted.');
  if (!onStage(p, item.handoff.from, a)) return no('Only the team that handed it on can withdraw it.');
  item.handoff = undefined;
  touch(item, now, { kind: 'withdrawn', stageId: item.stageId, at: now, by: a.id });
  return yes;
}

export function setBlocked(p: Pipeline, item: WorkItem, a: Actor, reason: string | null, now: number): Verdict {
  const w = workable(p, item, a);
  if (!w.ok) return w;
  if (reason === null) {
    if (!item.blocked) return no('The item isn’t blocked.');
    item.blocked = undefined;
    touch(item, now, { kind: 'unblocked', at: now, by: a.id });
    return yes;
  }
  const text = reason.trim().slice(0, LIMITS.text);
  if (!text) return no('Say what it’s waiting on.');
  item.blocked = { by: a.id, reason: text, at: now };
  touch(item, now, { kind: 'blocked', reason: text, at: now, by: a.id });
  return yes;
}

// Only people who manage pipelines can put an item on any stage, and they say why.
export function move(p: Pipeline, item: WorkItem, a: Actor, stageId: string, note: string, now: number): Verdict {
  if (!a.manages) return no('You need “Manage pipelines” to move items between stages.');
  if (p.archived) return no('This pipeline is archived.');
  if (!stageOf(p, stageId)) return no('That stage no longer exists.');
  const text = note.trim().slice(0, LIMITS.notes);
  if (!text) return no('Say why you’re moving it.');
  item.stageId = stageId;
  item.state = 'active';
  item.handoff = undefined;
  item.checks = { ...item.checks, [stageId]: checksAt(p, item, stageId) };
  touch(item, now, { kind: 'moved', stageId, note: text, at: now, by: a.id });
  return yes;
}

export function check(p: Pipeline, item: WorkItem, a: Actor, index: number, done: boolean, now: number): Verdict {
  const w = workable(p, item, a);
  if (!w.ok) return w;
  const list = checksAt(p, item, item.stageId);
  if (!Number.isInteger(index) || !list[index]) return no('That checklist item no longer exists.');
  item.checks = { ...item.checks, [item.stageId]: list.map((c, i) => (i === index ? { ...c, done } : c)) };
  touch(item, now);
  return yes;
}

// The items this one waits on that aren't finished. An id that no longer exists holds nothing up.
export function openDeps(item: WorkItem, all: readonly WorkItem[]): WorkItem[] {
  if (!item.waitsOn?.length) return [];
  const want = new Set(item.waitsOn);
  return all.filter((i) => want.has(i.id) && i.state !== 'done');
}

// Whether `from` already waits, directly or through others, on `target`.
function reaches(from: string, target: string, byId: Map<string, WorkItem>): boolean {
  const seen = new Set<string>();
  const stack = [from];
  while (stack.length) {
    const id = stack.pop()!;
    if (id === target) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    stack.push(...(byId.get(id)?.waitsOn ?? []));
  }
  return false;
}

// Says which other items have to finish first. `mayLink` is whether the person can see that item.
export function setWaitsOn(p: Pipeline, item: WorkItem, a: Actor, ids: string[], all: readonly WorkItem[], mayLink: (other: WorkItem) => boolean, now: number): Verdict {
  const w = workable(p, item, a);
  if (!w.ok) return w;
  const next = [...new Set(ids.filter((x) => typeof x === 'string'))];
  if (next.length > LIMITS.waitsOn) return no(`An item can wait on up to ${LIMITS.waitsOn} others.`);
  const byId = new Map(all.map((i) => [i.id, i]));
  for (const id of next) {
    const other = byId.get(id);
    if (id === item.id) return no('An item can’t wait on itself.');
    if (!other || !mayLink(other)) return no('That item no longer exists, or you can’t see it.');
    if (reaches(id, item.id, byId)) return no(`“${other.title}” already waits on this one, so they would wait on each other.`);
  }
  // Items it already waited on that this person can't see stay: they can't take away what they can't see.
  const hidden = (item.waitsOn ?? []).filter((id) => { const o = byId.get(id); return o && !mayLink(o); });
  const merged = [...new Set([...hidden, ...next])].slice(0, LIMITS.waitsOn);
  const before = item.waitsOn ?? [];
  if (merged.length === before.length && merged.every((id) => before.includes(id))) return yes;
  item.waitsOn = merged.length ? merged : undefined;
  touch(item, now, { kind: 'waits', count: merged.length, at: now, by: a.id });
  return yes;
}

// What has been stuck long enough to escalate, each with a key so it is escalated once: a handoff nobody has
// accepted, an item well past its due date (a UTC day), an item blocked for days.
export function escalations(p: Pipeline, item: WorkItem, now: number, today: string): { key: string; line: string }[] {
  if (p.archived || item.state !== 'active') return [];
  const out: { key: string; line: string }[] = [];
  const days = (ms: number) => Math.floor(ms / DAY);
  if (item.handoff && now - item.handoff.at >= ESCALATE.handoffDays * DAY) {
    const n = days(now - item.handoff.at);
    out.push({ key: `handoff:${item.handoff.at}`, line: `The handoff to ${stageOf(p, item.handoff.to)?.name ?? 'the next stage'} has waited ${n} days to be accepted.` });
  }
  if (item.due && item.due < today) {
    const late = days(Date.parse(today) - Date.parse(item.due));
    if (late >= ESCALATE.overdueDays) out.push({ key: `due:${item.due}`, line: `It is ${late} days overdue (it was due on ${item.due}).` });
  }
  if (item.blocked && now - item.blocked.at >= ESCALATE.blockedDays * DAY) {
    out.push({ key: `blocked:${item.blocked.at}`, line: `It has been blocked for ${days(now - item.blocked.at)} days: “${item.blocked.reason}”.` });
  }
  return out.filter((e) => !item.escalated?.includes(e.key));
}

export function cleanDue(due: unknown): string | undefined {
  return typeof due === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(due) && !Number.isNaN(Date.parse(due)) ? due : undefined;
}

export interface ItemPatch { title?: string; notes?: string; assignee?: string | null; due?: string | null; addCheck?: string }
export function edit(p: Pipeline, item: WorkItem, a: Actor, patch: ItemPatch, now: number, mayAssign: (userId: string) => boolean): Verdict {
  const w = workable(p, item, a);
  if (!w.ok) return w;
  if (patch.title !== undefined) {
    const t = patch.title.trim().slice(0, LIMITS.text);
    if (!t) return no('Give the item a title.');
    item.title = t;
  }
  if (patch.notes !== undefined) item.notes = patch.notes.slice(0, LIMITS.notes);
  if (patch.assignee !== undefined) {
    if (patch.assignee !== null && !mayAssign(patch.assignee)) return no('That person can’t see this pipeline.');
    item.assignee = patch.assignee ?? undefined;
    touch(item, now, { kind: 'assigned', to: item.assignee, at: now, by: a.id });
  }
  if (patch.due !== undefined) item.due = patch.due === null ? undefined : cleanDue(patch.due);
  if (patch.addCheck !== undefined) {
    const text = patch.addCheck.trim().slice(0, LIMITS.text);
    const list = checksAt(p, item, item.stageId);
    if (!text) return no('Write the checklist item.');
    if (list.length >= LIMITS.checks) return no(`A stage can have up to ${LIMITS.checks} checklist items.`);
    item.checks = { ...item.checks, [item.stageId]: [...list, { text, done: false }] };
  }
  touch(item, now);
  return yes;
}

const bytesOf = (item: WorkItem) => item.files.reduce((n, f) => n + f.versions.reduce((m, v) => m + v.size, 0), 0);

// A file with the same name as one already on the item becomes its next version; the oldest past the limit goes.
export function addFile(p: Pipeline, item: WorkItem, a: Actor, file: FileAttachment, newId: string, now: number): { ok: true; version: number } | { ok: false; message: string } {
  const w = workable(p, item, a);
  if (!w.ok) return w;
  if (!a.uploads) return { ok: false, message: 'Your role in this workspace can’t upload files.' };
  if (file.size > LIMITS.fileBytes) return { ok: false, message: `Files can be up to ${LIMITS.fileBytes / 1024 / 1024} MB.` };
  if (bytesOf(item) + file.size > LIMITS.itemBytes) return { ok: false, message: `An item can hold up to ${LIMITS.itemBytes / 1024 / 1024} MB of files.` };
  const version: FileVersion = { ...file, by: a.id, at: now };
  const same = item.files.find((f) => f.name === file.name);
  if (same) {
    same.versions = [...same.versions, version].slice(-LIMITS.versions);
    same.stageId = item.stageId;
  } else {
    if (item.files.length >= LIMITS.filesPerItem) return { ok: false, message: `An item can hold up to ${LIMITS.filesPerItem} files.` };
    item.files = [...item.files, { id: newId, name: file.name, stageId: item.stageId, versions: [version] }];
  }
  const n = same ? same.versions.length : 1;
  touch(item, now, { kind: 'file', name: file.name, version: n, at: now, by: a.id });
  return { ok: true, version: n };
}

export function addLink(p: Pipeline, item: WorkItem, a: Actor, link: ItemLink, now: number): Verdict {
  const w = workable(p, item, a);
  if (!w.ok) return w;
  if (!/^https?:\/\/\S+$/i.test(link.url) || link.url.length > 2000) return no('Links start with http:// or https://.');
  if (item.links.length >= LIMITS.links) return no(`An item can hold up to ${LIMITS.links} links.`);
  item.links = [...item.links, { id: link.id, url: link.url, title: (link.title.trim() || link.url).slice(0, LIMITS.text) }];
  touch(item, now);
  return yes;
}

export function comment(p: Pipeline, item: WorkItem, a: Actor, c: ItemComment): Verdict {
  if (!sees(p, a)) return no('You can’t see this pipeline.');
  const text = c.text.trim().slice(0, LIMITS.notes);
  if (!text) return no('Write something first.');
  item.comments = [...item.comments, { ...c, text }].slice(-LIMITS.comments);
  item.updatedAt = c.ts;
  return yes;
}

// Handoffs waiting for one of this person's own teams (not just ones they could answer as a manager): the badge.
export function waitingFor(p: Pipeline, item: WorkItem, a: Actor): boolean {
  const to = item.handoff ? stageOf(p, item.handoff.to) : undefined;
  return !p.archived && !!to && a.on(to.team);
}

// --- Pipelines themselves ---

// Stage ids key each item's checklists, so names JavaScript objects treat specially are never ids.
const ID_RE = /^[\w-]{1,64}$/;
const SPECIAL = new Set(['__proto__', 'constructor', 'prototype']);
const ID = { test: (v: string) => ID_RE.test(v) && !SPECIAL.has(v) };
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
function cleanTeam(raw: unknown): TeamRef | null {
  const t = raw as Partial<TeamRef> | null;
  return t && (t.kind === 'space' || t.kind === 'group') && typeof t.id === 'string' && ID.test(t.id) ? { kind: t.kind, id: t.id } : null;
}

export function cleanStages(raw: unknown): Stage[] | null {
  if (!Array.isArray(raw)) return null;
  const seen = new Set<string>();
  const stages: Stage[] = [];
  for (const s of raw.slice(0, LIMITS.stagesMax)) {
    const team = cleanTeam(s?.team);
    const name = str(s?.name, 60);
    const id = typeof s?.id === 'string' && ID.test(s.id) && !seen.has(s.id) ? s.id : null;
    if (!team || !name || !id) return null;
    seen.add(id);
    const checklist = Array.isArray(s.checklist) ? s.checklist.map((c: unknown) => str(c, LIMITS.text)).filter(Boolean).slice(0, LIMITS.checks) : [];
    stages.push({ id, name, team, checklist });
  }
  return stages.length >= LIMITS.stagesMin ? stages : null;
}

export function cleanPipelines(raw: unknown): Pipeline[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((p): Pipeline[] => {
    const stages = cleanStages(p?.stages);
    if (!p || typeof p.id !== 'string' || !ID.test(p.id) || !str(p.name, 80) || !stages) return [];
    return [{ id: p.id, name: str(p.name, 80), description: str(p.description, 500), stages, createdBy: String(p.createdBy ?? ''), createdAt: Number(p.createdAt) || 0, archived: p.archived === true || undefined,
      channelId: typeof p.channelId === 'string' && p.channelId && p.channelId.length <= 128 ? p.channelId : undefined }];
  }).slice(0, LIMITS.pipelines);
}

function idList(raw: unknown, max: number, self: string): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const ids = [...new Set(raw.filter((x): x is string => typeof x === 'string' && ID.test(x) && x !== self))].slice(0, max);
  return ids.length ? ids : undefined;
}

// Items whose pipeline is gone are dropped; an item on a stage that no longer exists goes back to the first.
export function cleanItems(raw: unknown, pipelines: Pipeline[]): WorkItem[] {
  if (!Array.isArray(raw)) return [];
  const byId = new Map(pipelines.map((p) => [p.id, p]));
  return raw.flatMap((i): WorkItem[] => {
    const p = i && typeof i.pipelineId === 'string' ? byId.get(i.pipelineId) : undefined;
    if (!p || typeof i.id !== 'string' || !ID.test(i.id) || !str(i.title, LIMITS.text)) return [];
    const stageId = stageOf(p, i.stageId) ? i.stageId : p.stages[0].id;
    const handoff = i.handoff && stageOf(p, i.handoff.from) && stageOf(p, i.handoff.to) ? i.handoff : undefined;
    const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
    return [{
      id: i.id, pipelineId: p.id, title: str(i.title, LIMITS.text), notes: typeof i.notes === 'string' ? i.notes.slice(0, LIMITS.notes) : '',
      stageId, state: i.state === 'done' ? 'done' : 'active', blocked: i.blocked?.reason ? i.blocked : undefined, handoff,
      assignee: typeof i.assignee === 'string' ? i.assignee : undefined, due: cleanDue(i.due), remindedFor: cleanDue(i.remindedFor),
      waitsOn: idList(i.waitsOn, LIMITS.waitsOn, i.id), escalated: Array.isArray(i.escalated) ? i.escalated.filter((k: unknown) => typeof k === 'string' && k.length <= 80).slice(-20) : undefined,
      checks: Object.fromEntries(p.stages.flatMap((s) => {
        const list = i.checks && typeof i.checks === 'object' && Object.hasOwn(i.checks, s.id) ? i.checks[s.id] : undefined;
        return Array.isArray(list) ? [[s.id, list.filter((c: CheckItem) => c && typeof c.text === 'string').map((c: CheckItem) => ({ text: c.text, done: c.done === true }))]] : [];
      })),
      files: arr<ItemFile>(i.files).filter((f) => f && typeof f.name === 'string' && Array.isArray(f.versions) && f.versions.length),
      links: arr<ItemLink>(i.links).filter((l) => l && typeof l.url === 'string'),
      comments: arr<ItemComment>(i.comments).filter((c) => c && typeof c.text === 'string'),
      timeline: arr<TimelineEntry>(i.timeline).filter((t) => t && typeof t.kind === 'string'),
      source: i.source && typeof i.source.channelId === 'string' && typeof i.source.messageId === 'string' && typeof i.source.threadId === 'string'
        ? { channelId: i.source.channelId, messageId: i.source.messageId, threadId: i.source.threadId } : undefined,
      createdBy: String(i.createdBy ?? ''), createdAt: Number(i.createdAt) || 0, updatedAt: Number(i.updatedAt) || 0,
    }];
  });
}

// A stage can't go while items sit in it or wait for it, so nothing is left on a stage that isn't there. Stages
// can be reordered, as long as every waiting handoff still goes to the stage right after the one it came from.
export function stagesChange(p: Pipeline, next: Stage[], items: WorkItem[]): Verdict {
  const keep = new Set(next.map((s) => s.id));
  const stranded = items.filter((i) => i.pipelineId === p.id && i.state === 'active' && (!keep.has(i.stageId) || (i.handoff && !keep.has(i.handoff.to))));
  if (stranded.length) return no(`Move the ${stranded.length === 1 ? 'item' : `${stranded.length} items`} off a removed stage first.`);
  // A new order can't leave a handoff waiting for a stage that is no longer the next one after its sender.
  const idx = new Map(next.map((s, i) => [s.id, i]));
  const skipped = items.find((i) => i.pipelineId === p.id && i.state === 'active' && i.handoff && idx.get(i.handoff.to) !== (idx.get(i.handoff.from) ?? -9) + 1);
  if (skipped) return no(`Accept or take back the handoff into ${next[idx.get(skipped.handoff!.to)!]?.name ?? 'that stage'} first.`);
  return yes;
}

// The one client event for pipelines and their items (docs/specs/2026-12-pipelines.md, section 4).
export type PipelineOp = 'create' | 'update' | 'archive' | 'item' | 'itemUpdate' | 'handoff' | 'accept' | 'return' | 'withdraw' | 'block' | 'move' | 'check' | 'file' | 'link' | 'comment' | 'depends';
export interface PipelineEvent {
  t: 'pipeline';
  op: PipelineOp;
  // A pipeline for create/update/archive/item, otherwise an item.
  id?: string;
  name?: string;
  description?: string;
  stages?: Stage[];
  archived?: boolean;
  title?: string;
  notes?: string;
  assignee?: string;
  due?: string;
  patch?: ItemPatch;
  note?: string;
  reason?: string | null;
  stageId?: string;
  index?: number;
  done?: boolean;
  file?: FileAttachment;
  url?: string;
  text?: string;
  // create/update: the updates channel, or null for none.
  channelId?: string | null;
  // item: the chat message it is made from.
  messageId?: string;
  // depends: the items it waits on (the whole list).
  ids?: string[];
}
export type PipelineNewsKind = 'handoff' | 'returned' | 'finished' | 'ready';
export interface PipelineState { pipelines: Pipeline[]; items: WorkItem[]; waiting: number }
