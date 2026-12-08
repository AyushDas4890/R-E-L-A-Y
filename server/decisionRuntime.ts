// Decisions on the server: recorded from a message (or in a channel), owned by someone, due on a day, and done
// when someone says so or when the pipeline item tracking it finishes. Anyone who can see the decision's channel
// sees it; its recorder, its owner and admins change it. See src/decisions.ts.
import { randomUUID } from 'node:crypto';
import type { ServerEvent } from '../src/types.ts';
import { addEntry, cleanDay, DECISION_LIMITS, mayChange, type Decision, type DecisionEvent, type DecisionStatus } from '../src/decisions.ts';
import { createLimiter } from './guards.ts';

export interface DecisionDeps {
  db: { decisions: Decision[]; users: Record<string, { name: string; inactive?: boolean; bot?: boolean }> };
  canSeeChannel: (channelId: string, userId: string) => boolean;
  // Whether this person could post in the channel themselves, so the bot's replies never say what they couldn't.
  mayPost: (channelId: string, userId: string) => boolean;
  // A chat message this person can see.
  messageFor: (messageId: string, userId: string) => { channelId: string; text: string; threadId: string } | null;
  // A pipeline item this person can see, and whether it is finished.
  itemFor: (itemId: string, userId: string) => { title: string; done: boolean } | null;
  isAdmin: (userId: string) => boolean;
  online: () => string[];
  sendToUser: (userId: string, ev: ServerEvent) => void;
  post: (channelId: string, text: string, decisionId: string, threadId?: string) => void;
  dm: (userId: string, text: string, decisionId: string) => void;
  persist: () => void;
  now?: () => number;
}

// Other people's text quoted by Relay Bot: nothing in it may become a mention or break the bold.
export const decisionText = (d: Decision, line: string): string => `**Decision: ${d.title.replace(/\*/g, '∗')}**\n${line}`.replace(/</g, '‹');

export function createDecisions(deps: DecisionDeps) {
  const { db } = deps;
  const now = deps.now ?? Date.now;
  const nameOf = (id: string) => db.users[id]?.name ?? 'Someone';
  const live = (id: string) => !!db.users[id] && !db.users[id].inactive && !db.users[id].bot;
  // Every decision is a reply in its conversation, so one person can't record hundreds a minute.
  const recordOnce = createLimiter(20, 60_000);
  const dmOnce = createLimiter(10, 10 * 60_000);

  const stateFor = (userId: string): Decision[] => db.decisions.filter((d) => deps.canSeeChannel(d.channelId, userId));
  function pushAll(): void {
    for (const userId of new Set(deps.online())) deps.sendToUser(userId, { t: 'decisions', decisions: stateFor(userId) });
  }

  // The conversation it came from hears about it, when the person acting could have posted there.
  function reply(d: Decision, actor: string, line: string): void {
    if (!deps.mayPost(d.channelId, actor)) return;
    deps.post(d.channelId, decisionText(d, line), d.id, d.source?.threadId);
  }
  function tellOwner(d: Decision, actor: string, line: string): void {
    if (!d.owner || d.owner === actor || !live(d.owner) || !deps.canSeeChannel(d.channelId, d.owner) || !dmOnce(`${d.owner} ${d.id}`)) return;
    deps.dm(d.owner, decisionText(d, line), d.id);
  }
  const ownerOk = (owner: unknown, channelId: string): owner is string => typeof owner === 'string' && live(owner) && deps.canSeeChannel(channelId, owner);
  const ownerLine = (d: Decision) => `${d.owner ? `Owner: ${nameOf(d.owner)}` : 'No owner yet'}${d.due ? ` · due ${d.due}` : ''}`;

  function setStatus(d: Decision, status: DecisionStatus, by: string, note: string, t: number): void {
    d.status = status;
    addEntry(d, { kind: 'status', status, note: note.slice(0, DECISION_LIMITS.note), at: t, by });
  }

  // Returns an error message for the person, or nothing when it worked.
  function handle(userId: string, ev: DecisionEvent): string | void {
    const t = now();
    if (ev.op === 'create') {
      const from = typeof ev.messageId === 'string' ? deps.messageFor(ev.messageId, userId) : undefined;
      if (from === null) return 'That message is gone, or you can’t see it.';
      const channelId = from?.channelId ?? (typeof ev.channelId === 'string' ? ev.channelId : '');
      if (!channelId || !deps.canSeeChannel(channelId, userId)) return 'Pick a conversation you can see.';
      const title = typeof ev.title === 'string' ? ev.title.trim().slice(0, DECISION_LIMITS.title) : '';
      if (!title) return 'Say what was decided.';
      if (ev.owner != null && !ownerOk(ev.owner, channelId)) return 'The owner has to be someone who can see this conversation.';
      if (db.decisions.length >= DECISION_LIMITS.perWorkspace) return `A workspace can keep up to ${DECISION_LIMITS.perWorkspace} decisions.`;
      if (!recordOnce(userId)) return 'That’s a lot of decisions at once. Wait a minute and try again.';
      const d: Decision = {
        id: randomUUID(), title, detail: typeof ev.detail === 'string' ? ev.detail.slice(0, DECISION_LIMITS.detail) : from?.text.slice(0, DECISION_LIMITS.detail) ?? '',
        channelId, source: from && typeof ev.messageId === 'string' ? { messageId: ev.messageId, threadId: from.threadId } : undefined,
        owner: typeof ev.owner === 'string' ? ev.owner : undefined, due: cleanDay(ev.due), status: 'open',
        createdBy: userId, createdAt: t, updatedAt: t, history: [{ kind: 'made', at: t, by: userId }],
      };
      db.decisions.push(d);
      deps.persist();
      pushAll();
      reply(d, userId, `${nameOf(userId)} recorded this decision. ${ownerLine(d)}`);
      tellOwner(d, userId, `${nameOf(userId)} made you the owner of this decision${d.due ? `, due ${d.due}` : ''}.`);
      return;
    }

    const d = db.decisions.find((x) => x.id === ev.id);
    if (!d || !deps.canSeeChannel(d.channelId, userId)) return 'That decision no longer exists.';
    if (!mayChange(d, userId, deps.isAdmin(userId))) return 'Only whoever recorded it, its owner or an admin can change it.';

    if (ev.op === 'update') {
      // Everything is checked before anything changes, so a refusal leaves the decision as it was.
      const title = typeof ev.title === 'string' ? ev.title.trim().slice(0, DECISION_LIMITS.title) : undefined;
      if (title === '') return 'Say what was decided.';
      if (ev.owner != null && !ownerOk(ev.owner, d.channelId)) return 'The owner has to be someone who can see this conversation.';
      const due = ev.due == null ? undefined : cleanDay(ev.due);
      if (ev.due != null && !due) return 'That isn’t a date.';
      let edited = false;
      if (title !== undefined && title !== d.title) { d.title = title; edited = true; }
      if (typeof ev.detail === 'string' && ev.detail !== d.detail) { d.detail = ev.detail.slice(0, DECISION_LIMITS.detail); edited = true; }
      if (edited) addEntry(d, { kind: 'edited', at: t, by: userId });
      if (ev.owner !== undefined && (ev.owner ?? undefined) !== d.owner) {
        d.owner = ev.owner ?? undefined;
        addEntry(d, { kind: 'owner', to: d.owner, at: t, by: userId });
        tellOwner(d, userId, `${nameOf(userId)} made you the owner of this decision${d.due ? `, due ${d.due}` : ''}.`);
      }
      if (ev.due !== undefined && due !== d.due) {
        d.due = due;
        addEntry(d, { kind: 'due', due, at: t, by: userId });
      }
    } else if (ev.op === 'status') {
      const status = ev.status;
      if (status !== 'open' && status !== 'done' && status !== 'dropped') return 'Unknown status.';
      if (status === d.status) return;
      const note = typeof ev.note === 'string' ? ev.note.trim() : '';
      if (status === 'dropped' && !note) return 'Say why it’s dropped.';
      setStatus(d, status, userId, note, t);
      const said = note ? `: “${note.slice(0, DECISION_LIMITS.note)}”` : '';
      reply(d, userId, status === 'done' ? `${nameOf(userId)} marked it done${said}` : status === 'dropped' ? `${nameOf(userId)} dropped it${said}` : `${nameOf(userId)} reopened it${said}`);
      tellOwner(d, userId, status === 'done' ? `${nameOf(userId)} marked it done${said}` : status === 'dropped' ? `${nameOf(userId)} dropped it${said}` : `${nameOf(userId)} reopened it${said}`);
    } else if (ev.op === 'link') {
      if (ev.itemId === null) {
        if (!d.itemId) return;
        d.itemId = undefined;
        addEntry(d, { kind: 'linked', at: t, by: userId });
      } else {
        const item = typeof ev.itemId === 'string' ? deps.itemFor(ev.itemId, userId) : null;
        if (!item || typeof ev.itemId !== 'string') return 'That pipeline item no longer exists, or you can’t see it.';
        d.itemId = ev.itemId;
        addEntry(d, { kind: 'linked', itemId: ev.itemId, at: t, by: userId });
        reply(d, userId, `${nameOf(userId)} is tracking it in Pipelines: “${item.title}”`);
        if (item.done && d.status === 'open') {
          d.status = 'done';
          addEntry(d, { kind: 'implemented', at: t, by: userId });
        }
      }
    } else {
      return 'Unknown decision action.';
    }
    deps.persist();
    pushAll();
  }

  // When a linked pipeline item finishes, the decision is done. `isDone` answers for items by id, whoever sees
  // them. Returns whether anything changed, so the caller saves.
  function syncItems(isDone: (itemId: string) => boolean, by: string): boolean {
    const t = now();
    let changed = false;
    for (const d of db.decisions) {
      if (d.status !== 'open' || !d.itemId || !isDone(d.itemId)) continue;
      d.status = 'done';
      addEntry(d, { kind: 'implemented', at: t, by });
      changed = true;
      if (deps.mayPost(d.channelId, by)) deps.post(d.channelId, decisionText(d, 'Its pipeline item finished, so it’s done.'), d.id, d.source?.threadId);
      tellOwner(d, by, 'Its pipeline item finished, so it’s done.');
    }
    if (changed) pushAll();
    return changed;
  }

  // On the day an open decision is due, or the first check after, its owner gets a Relay Bot DM; with no owner,
  // the conversation hears instead. Once per due date.
  function remindDue(today: string): boolean {
    let changed = false;
    for (const d of db.decisions) {
      if (d.status !== 'open' || !d.due || d.due > today || d.remindedFor === d.due) continue;
      d.remindedFor = d.due;
      changed = true;
      const text = decisionText(d, d.due === today ? `It’s due today (${d.due}).` : `It was due on ${d.due} and isn’t done.`);
      if (d.owner && live(d.owner) && deps.canSeeChannel(d.channelId, d.owner)) deps.dm(d.owner, text, d.id);
      else deps.post(d.channelId, text, d.id, d.source?.threadId);
    }
    if (changed) pushAll();
    return changed;
  }

  return { handle, stateFor, pushAll, syncItems, remindDue };
}
