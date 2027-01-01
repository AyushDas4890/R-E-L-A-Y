// Pure helpers for who may see or change what. No I/O so they can be unit-tested in isolation.
import type { ListItem, User, Workflow } from '../src/types.ts';
import { isAdmin } from '../src/premium.ts';
import { BUILT_IN_IDS, MAX_CUSTOM_ROLES, cleanPermissions, permissionsOf, type Permission, type RoleDef } from '../src/roles.ts';

// Emails are only for admins and the person themself.
export function userView(full: User, viewer: User | undefined): User {
  // Where someone from an import wrote, and with which address, is only for handing it to them when they join.
  const { imported: _imported, ...u } = full;
  if (!u.email || u.id === viewer?.id || isAdmin(viewer)) return u;
  const { email: _email, ...rest } = u;
  return rest;
}

export interface Actor { id: string; admin: boolean }

// A workflow belongs to whoever published it. Admins may change any; ones without an owner
// (the seeded defaults) are admin-only.
export function canEditWorkflow(w: Workflow, actor: Actor): boolean {
  return actor.admin || (!!w.createdBy && w.createdBy === actor.id);
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// The editor sends the whole list back. Fold it into the stored one without letting it touch
// workflows its sender doesn't own: those keep their stored version, and omitting one doesn't delete it.
// `rejected` counts refused changes; `overrode` counts changes an admin made to other people's workflows.
// `visible` says which stored ones the sender was shown: they can't have meant to delete the others.
export function mergeWorkflows(prev: Workflow[], incoming: Workflow[], actor: Actor, max = 50, visible: (w: Workflow) => boolean = () => true): { list: Workflow[]; rejected: number; overrode: number } {
  const byId = new Map(prev.map((w) => [w.id, w]));
  const seen = new Set<string>();
  const list: Workflow[] = [];
  let rejected = 0;
  let overrode = 0;
  for (const w of incoming) {
    if (seen.has(w.id)) continue;
    seen.add(w.id);
    const old = byId.get(w.id);
    if (!old) {
      list.push({ ...w, createdBy: actor.id });
      continue;
    }
    const next = { ...w, createdBy: old.createdBy };
    if (same(next, old)) {
      list.push(old);
    } else if (canEditWorkflow(old, actor)) {
      list.push(next);
      if (old.createdBy !== actor.id) overrode += 1;
    } else {
      list.push(old);
      rejected += 1;
    }
  }
  for (const old of prev) {
    if (seen.has(old.id)) continue;
    if (!visible(old)) {
      list.push(old);
    } else if (canEditWorkflow(old, actor)) {
      if (old.createdBy !== actor.id) overrode += 1;
    } else {
      list.push(old);
      rejected += 1;
    }
  }
  // Over the limit, the sender's new ones go, never somebody else's stored ones.
  for (let i = list.length - 1; i >= 0 && list.length > max; i--) {
    if (byId.has(list[i].id)) continue;
    list.splice(i, 1);
    rejected += 1;
  }
  return { list, rejected, overrode };
}

export interface ListPatch { id: unknown; patch?: unknown; remove?: unknown }

const MAX_ITEMS = 500;

// Applies one change to one list item, so two people editing different items don't overwrite each
// other. Returns null when the change is invalid or does nothing.
export function applyListPatch(items: ListItem[], ev: ListPatch, isUser: (id: string) => boolean): ListItem[] | null {
  if (typeof ev.id !== 'string' || !ev.id || ev.id.length > 64) return null;
  const old = items.find((it) => it.id === ev.id);
  if (ev.remove === true) return old ? items.filter((it) => it.id !== ev.id) : null;
  if (!ev.patch || typeof ev.patch !== 'object') return null;
  const p = ev.patch as Record<string, unknown>;
  if (!old && items.length >= MAX_ITEMS) return null;
  const next: ListItem = old ? { ...old } : { id: ev.id, title: '', done: false, assignee: '', due: '', status: 'todo' };
  if (typeof p.title === 'string') next.title = p.title.trim().slice(0, 200);
  if (p.status === 'todo' || p.status === 'doing' || p.status === 'done') {
    next.status = p.status;
    next.done = p.status === 'done';
  } else if (typeof p.done === 'boolean') {
    next.done = p.done;
    next.status = p.done ? 'done' : (next.status === 'done' ? 'todo' : next.status);
  }
  if (typeof p.assignee === 'string') next.assignee = isUser(p.assignee) ? p.assignee : '';
  if (typeof p.due === 'string') next.due = p.due.slice(0, 10);
  if (!next.title) return null;
  return old ? items.map((it) => (it.id === ev.id ? next : it)) : [...items, next];
}

// Admins may remove members and guests; only an owner may remove an admin or another owner.
// Nobody removes themself this way (that is leaveWorkspace) or a bot.
// `mayRemove`: the actor's role holds "Remove members" (server/index.ts checks it with `can`).
export function removeVerdict(actor: User | undefined, target: User | undefined, mayRemove = isAdmin(actor)): 'ok' | 'owner-only' | 'no' {
  if (!actor || !mayRemove || !target || target.bot || target.inactive || target.id === actor.id) return 'no';
  return (target.role === 'owner' || target.role === 'admin') && actor.role !== 'owner' ? 'owner-only' : 'ok';
}

// ---- Company roles (docs/specs/2026-12-teams-connections-roles.md, section 4). Every check goes through `can`.

export function can(user: User | undefined, roles: RoleDef[], perm: Permission): boolean {
  return permissionsOf(user, roles).has(perm);
}

// Someone who isn't the owner may only hand out what they hold themselves, or they could make a role with
// "Manage roles" plus everything else and give it to themselves through a friend.
const within = (actor: User, roles: RoleDef[], perms: Permission[]) => {
  const mine = permissionsOf(actor, roles);
  return actor.role === 'owner' || perms.every((p) => mine.has(p));
};

export type Verdict = { ok: true } | { ok: false; message: string };
const no = (message: string): Verdict => ({ ok: false, message });
const yes: Verdict = { ok: true };

// Creating or changing a role. `incoming` is what the client sent; the result says whether it may be stored.
export function roleSaveVerdict(actor: User | undefined, roles: RoleDef[], incoming: { id: string; permissions: unknown }): Verdict {
  if (!actor || !can(actor, roles, 'manageRoles')) return no('You need “Manage roles” to change roles.');
  if (incoming.id === 'owner') return no('The owner role always has every permission.');
  const prev = roles.find((r) => r.id === incoming.id);
  if (!prev && roles.filter((r) => !r.builtIn).length >= MAX_CUSTOM_ROLES) return no(`A workspace can have up to ${MAX_CUSTOM_ROLES} custom roles.`);
  const next = cleanPermissions(incoming.permissions);
  // Taking away is fine; adding needs the actor to hold what is added. Their own role can't be edited by them.
  const added = next.filter((p) => !prev?.permissions.includes(p));
  if (!within(actor, roles, added)) return no('You can only give a role permissions you have yourself.');
  if (actor.role !== 'owner' && (actor.customRole ?? actor.role) === incoming.id) return no('Ask the owner or another admin to change your own role.');
  return yes;
}

export function roleDeleteVerdict(actor: User | undefined, roles: RoleDef[], id: string): Verdict {
  if (!actor || !can(actor, roles, 'manageRoles')) return no('You need “Manage roles” to change roles.');
  const role = roles.find((r) => r.id === id);
  if (!role) return no('That role no longer exists.');
  if (role.builtIn) return no('Built-in roles can be edited but not deleted.');
  if (!within(actor, roles, role.permissions)) return no('You can only delete roles whose permissions you have yourself.');
  return yes;
}

// Giving someone a role: a built-in base (admin, member, guest) or a custom role. Ownership never moves this way.
export function assignVerdict(actor: User | undefined, target: User | undefined, roles: RoleDef[], roleId: string): Verdict {
  if (!actor || !can(actor, roles, 'manageRoles')) return no('You need “Manage roles” to give people roles.');
  if (!target || target.bot || target.inactive) return no('That person isn’t in the workspace.');
  if (target.id === actor.id) return no('You can’t change your own role.');
  if (roleId === 'owner') return no('Use “Transfer ownership” to make someone the owner.');
  if (target.role === 'owner') return no('The owner’s role changes only through “Transfer ownership”.');
  const role = roles.find((r) => r.id === roleId);
  if (!role) return no('That role no longer exists.');
  const current = roles.find((r) => r.id === (target.customRole ?? target.role ?? 'member'));
  // Neither the role given nor the role taken away may be beyond the actor.
  if (!within(actor, roles, role.permissions) || (current && !within(actor, roles, current.permissions))) return no('You can only give or take away roles whose permissions you have yourself.');
  return yes;
}

export function transferVerdict(actor: User | undefined, target: User | undefined): Verdict {
  if (actor?.role !== 'owner') return no('Only the owner can transfer ownership.');
  if (!target || target.bot || target.inactive || target.id === actor.id) return no('Pick another member of the workspace.');
  if (target.role === 'guest') return no('Make them a member first: a guest can’t own a workspace.');
  return yes;
}

export const isBuiltInRole = (id: string): boolean => (BUILT_IN_IDS as readonly string[]).includes(id);
