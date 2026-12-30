import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyListPatch, assignVerdict, can, canEditWorkflow, mergeWorkflows, removeVerdict, roleDeleteVerdict, roleSaveVerdict, transferVerdict, userView } from './access.ts';
import { builtInRoles, cleanRoles, PERMISSIONS, roleAllowed, roleIdOf, type RoleDef } from '../src/roles.ts';
import type { ListItem, User, Workflow } from '../src/types.ts';

const user = (over: Partial<User>): User => ({ id: 'u', name: 'U', color: '#000', title: '', status: { emoji: '', text: '' }, email: 'u@x.io', ...over });
const wf = (id: string, over: Partial<Workflow> = {}): Workflow => ({ id, name: id, enabled: true, trigger: { type: 'join', channelId: 'general' }, reply: 'hi', ...over });
const alice = { id: 'alice', admin: false };
const bob = { id: 'bob', admin: false };
const admin = { id: 'root', admin: true };

test('userView shows email to admins and to the person only', () => {
  const u = user({ id: 'bob' });
  assert.equal(userView(u, user({ id: 'alice' })).email, undefined);
  assert.equal(userView(u, user({ id: 'bob' })).email, 'u@x.io');
  assert.equal(userView(u, user({ id: 'root', role: 'admin' })).email, 'u@x.io');
  assert.equal(userView(u, undefined).email, undefined);
  assert.equal(u.email, 'u@x.io', 'the stored user is not changed');
});

test('only the creator or an admin may edit a workflow; ownerless ones are admin-only', () => {
  assert.equal(canEditWorkflow(wf('a', { createdBy: 'alice' }), alice), true);
  assert.equal(canEditWorkflow(wf('a', { createdBy: 'alice' }), bob), false);
  assert.equal(canEditWorkflow(wf('a', { createdBy: 'alice' }), admin), true);
  assert.equal(canEditWorkflow(wf('seed'), alice), false);
});

test('a new workflow is stamped with its creator', () => {
  const { list, rejected } = mergeWorkflows([], [wf('n', { createdBy: 'mallory' })], alice);
  assert.equal(list[0].createdBy, 'alice');
  assert.equal(rejected, 0);
});

test("publishing the full list can't change or delete other people's workflows", () => {
  const prev = [wf('a', { createdBy: 'alice', reply: 'A' }), wf('b', { createdBy: 'bob', reply: 'B' })];
  const hijack = [wf('a', { reply: 'A2' }), wf('b', { reply: 'HACKED' })];
  const out = mergeWorkflows(prev, hijack, alice);
  assert.equal(out.list.find((w) => w.id === 'a')!.reply, 'A2');
  assert.equal(out.list.find((w) => w.id === 'b')!.reply, 'B');
  assert.equal(out.rejected, 1);
  assert.equal(out.list.find((w) => w.id === 'b')!.createdBy, 'bob');
  const dropped = mergeWorkflows(prev, [], alice);
  assert.deepEqual(dropped.list.map((w) => w.id), ['b']);
  assert.equal(dropped.rejected, 1);
});

test('resending other people\'s workflows unchanged is not a rejection', () => {
  const prev = [wf('b', { createdBy: 'bob' })];
  const out = mergeWorkflows(prev, [wf('b'), wf('mine')], alice);
  assert.equal(out.rejected, 0);
  assert.equal(out.list.length, 2);
});

test('an admin may edit and delete any workflow, and it is counted for the audit log', () => {
  const prev = [wf('a', { createdBy: 'alice', reply: 'A' }), wf('b', { createdBy: 'bob' })];
  const out = mergeWorkflows(prev, [wf('a', { reply: 'fixed' })], admin);
  assert.deepEqual(out.list.map((w) => [w.id, w.reply, w.createdBy]), [['a', 'fixed', 'alice']]);
  assert.equal(out.overrode, 2);
  assert.equal(out.rejected, 0);
});

test('duplicate ids in one publish count once', () => {
  assert.equal(mergeWorkflows([], [wf('x'), wf('x')], alice).list.length, 1);
});

const item = (id: string, over: Partial<ListItem> = {}): ListItem => ({ id, title: id, done: false, assignee: '', due: '', status: 'todo', ...over });
const isUser = (id: string) => id === 'alice';

test('a list patch changes one item and leaves the rest alone', () => {
  const items = [item('a'), item('b')];
  const out = applyListPatch(items, { id: 'a', patch: { status: 'done', assignee: 'alice' } }, isUser)!;
  assert.deepEqual(out[0], { id: 'a', title: 'a', done: true, assignee: 'alice', due: '', status: 'done' });
  assert.deepEqual(out[1], items[1]);
  const outDone = applyListPatch(items, { id: 'a', patch: { done: true } }, isUser)!;
  assert.equal(outDone[0].done, true);
  assert.equal(outDone[0].status, 'done');
});

test('a list patch can add an item, but only with a title', () => {
  assert.equal(applyListPatch([], { id: 'n', patch: { status: 'doing' } }, isUser), null);
  const out = applyListPatch([], { id: 'n', patch: { title: '  ship it  ' } }, isUser)!;
  assert.equal(out[0].title, 'ship it');
});

test('a list patch ignores unknown assignees, bad ids and unknown items to remove', () => {
  assert.equal(applyListPatch([item('a')], { id: 'a', patch: { assignee: 'ghost' } }, isUser)![0].assignee, '');
  assert.equal(applyListPatch([], { id: 5, patch: { title: 'x' } }, isUser), null);
  assert.equal(applyListPatch([item('a')], { id: 'zzz', remove: true }, isUser), null);
  assert.deepEqual(applyListPatch([item('a'), item('b')], { id: 'a', remove: true }, isUser)!.map((i) => i.id), ['b']);
});

test('a list stops growing at 500 items', () => {
  const full = Array.from({ length: 500 }, (_, i) => item(`i${i}`));
  assert.equal(applyListPatch(full, { id: 'extra', patch: { title: 'x' } }, isUser), null);
  assert.notEqual(applyListPatch(full, { id: 'i1', patch: { title: 'y' } }, isUser), null);
});

test('who may remove whom', () => {
  const owner = user({ id: 'o', role: 'owner' });
  const adm = user({ id: 'a', role: 'admin' });
  const member = user({ id: 'm', role: 'member' });
  const guest = user({ id: 'g', role: 'guest' });
  assert.equal(removeVerdict(adm, member), 'ok');
  assert.equal(removeVerdict(adm, guest), 'ok');
  assert.equal(removeVerdict(adm, user({ id: 'a2', role: 'admin' })), 'owner-only');
  assert.equal(removeVerdict(adm, owner), 'owner-only');
  assert.equal(removeVerdict(owner, adm), 'ok');
  assert.equal(removeVerdict(member, guest), 'no');
  assert.equal(removeVerdict(owner, owner), 'no');
  assert.equal(removeVerdict(owner, user({ id: 'b', bot: true })), 'no');
  assert.equal(removeVerdict(owner, user({ id: 'x', inactive: true })), 'no');
  assert.equal(removeVerdict(owner, undefined), 'no');
});

// ---- Company roles


const roles: RoleDef[] = [...builtInRoles(), { id: 'reviewer', name: 'Reviewer', color: '#123456', permissions: ['dmMembers', 'viewAnalytics'] }];
const owner = user({ id: 'o', role: 'owner' });
const adm = user({ id: 'a', role: 'admin' });
const mem = user({ id: 'm', role: 'member' });
const gst = user({ id: 'g', role: 'guest' });
const rev = user({ id: 'r', role: 'member', customRole: 'reviewer' });

test('each built-in role has its matrix, and a custom role replaces its holder’s base one', () => {
  const allowed = (u: User) => PERMISSIONS.filter((p) => can(u, roles, p.key)).map((p) => p.key);
  assert.equal(allowed(owner).length, PERMISSIONS.length);
  assert.deepEqual(allowed(adm), PERMISSIONS.map((p) => p.key).filter((k) => k !== 'manageRoles'));
  assert.deepEqual(allowed(mem), ['manageChannels', 'mentionAll', 'uploadFiles', 'dmMembers']);
  assert.deepEqual(allowed(gst), ['uploadFiles', 'dmMembers']);
  assert.deepEqual(allowed(rev), ['viewAnalytics', 'dmMembers']);
  // Gone, a bot, or a custom role that was deleted: nothing, nothing, and back to the base role.
  assert.deepEqual(allowed(user({ id: 'x', role: 'admin', inactive: true })), []);
  assert.deepEqual(allowed(user({ id: 'b', bot: true, role: 'owner' })), []);
  assert.deepEqual(allowed(user({ id: 'y', role: 'member', customRole: 'gone' })), ['manageChannels', 'mentionAll', 'uploadFiles', 'dmMembers']);
  // The owner keeps everything even if a stored owner role says otherwise.
  const tampered = cleanRoles([{ id: 'owner', name: 'Owner', permissions: [] }]);
  assert.equal(can(owner, tampered, 'manageRoles'), true);
  assert.equal(tampered.find((r) => r.id === 'owner')!.permissions.length, PERMISSIONS.length);
});

test('stored roles are cleaned: built-ins always there, junk dropped, unknown permissions removed', () => {
  const list = cleanRoles([{ id: 'member', name: 'Staff', color: '#00ff00', permissions: ['uploadFiles', 'fly'] }, { id: 'x y', name: 'Bad id' }, { id: 'ok', name: ' Lead ', permissions: ['managePipelines'] }, { id: 'admin', builtIn: false, name: '' }]);
  assert.deepEqual(list.map((r) => r.id), ['owner', 'admin', 'member', 'guest', 'ok']);
  assert.equal(list.find((r) => r.id === 'member')!.name, 'Staff');
  assert.deepEqual(list.find((r) => r.id === 'member')!.permissions, ['uploadFiles']);
  assert.equal(list.find((r) => r.id === 'admin')!.name, 'Admin');
  assert.equal(list.find((r) => r.id === 'ok')!.name, 'Lead');
  assert.equal(cleanRoles(undefined).length, 4);
});

test('nobody can give out permissions they do not hold', () => {
  const manager = user({ id: 'mgr', role: 'member', customRole: 'mgr' });
  const withMgr: RoleDef[] = [...roles, { id: 'mgr', name: 'Manager', color: '#000000', permissions: ['manageRoles', 'dmMembers'] }];
  assert.equal(roleSaveVerdict(mem, withMgr, { id: 'new', permissions: [] }).ok, false, 'needs Manage roles');
  assert.equal(roleSaveVerdict(manager, withMgr, { id: 'new', permissions: ['dmMembers'] }).ok, true);
  assert.equal(roleSaveVerdict(manager, withMgr, { id: 'new', permissions: ['dmMembers', 'manageWorkspace'] }).ok, false);
  assert.equal(roleSaveVerdict(manager, withMgr, { id: 'mgr', permissions: ['manageRoles', 'dmMembers', 'uploadFiles'] }).ok, false, 'not their own role');
  assert.equal(roleSaveVerdict(owner, withMgr, { id: 'owner', permissions: [] }).ok, false, 'owner role is locked');
  assert.equal(roleSaveVerdict(owner, withMgr, { id: 'new', permissions: ['manageWorkspace'] }).ok, true);
  // Taking away is fine even when the actor lacks it.
  assert.equal(roleSaveVerdict(manager, withMgr, { id: 'reviewer', permissions: ['dmMembers'] }).ok, true);
  assert.equal(roleDeleteVerdict(manager, withMgr, 'reviewer').ok, false, 'holds analytics the manager lacks');
  assert.equal(roleDeleteVerdict(owner, withMgr, 'member').ok, false, 'built-in');
  assert.equal(roleDeleteVerdict(owner, withMgr, 'reviewer').ok, true);
  assert.equal(assignVerdict(manager, mem, withMgr, 'admin').ok, false, 'admin holds more than the manager');
  assert.equal(assignVerdict(manager, gst, withMgr, 'member').ok, false, 'member holds Create channels');
  assert.equal(assignVerdict(owner, mem, withMgr, 'reviewer').ok, true);
  assert.equal(assignVerdict(owner, mem, withMgr, 'owner').ok, false, 'ownership moves by transfer only');
  assert.equal(assignVerdict(owner, owner, withMgr, 'admin').ok, false, 'not yourself');
  const mgr2 = user({ id: 'mgr2', role: 'member', customRole: 'mgr' });
  assert.equal(assignVerdict(mgr2, rev, withMgr, 'mgr').ok, false, 'taking away analytics they lack');
  assert.equal(assignVerdict(adm, mem, roles, 'guest').ok, false, 'admin lacks Manage roles by default');
});

test('ownership moves only from the owner to an active non-guest member', () => {
  assert.equal(transferVerdict(owner, mem).ok, true);
  assert.equal(transferVerdict(adm, mem).ok, false);
  assert.equal(transferVerdict(owner, gst).ok, false);
  assert.equal(transferVerdict(owner, owner).ok, false);
  assert.equal(transferVerdict(owner, user({ id: 'z', inactive: true })).ok, false);
});

test('a role-limited channel lets in only those roles and the owner', () => {
  assert.equal(roleIdOf(rev, roles), 'reviewer');
  assert.equal(roleAllowed(undefined, gst, roles), true);
  assert.equal(roleAllowed(['reviewer'], rev, roles), true);
  assert.equal(roleAllowed(['reviewer'], mem, roles), false);
  assert.equal(roleAllowed(['reviewer'], owner, roles), true);
  assert.equal(roleAllowed(['admin'], adm, roles), true);
});
