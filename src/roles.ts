// Company roles: a permission matrix per workspace, shared by the server (which enforces it in server/access.ts)
// and the UI (which only hides what the server would refuse). See docs/specs/2026-12-teams-connections-roles.md.
import type { Role, User } from './types.ts';

export const PERMISSIONS = [
  { key: 'manageWorkspace', label: 'Manage workspace', hint: 'Rename, settings, legal holds, reports, exports, user groups, channel access' },
  { key: 'manageRoles', label: 'Manage roles', hint: 'Create and edit roles, give people roles' },
  { key: 'inviteMembers', label: 'Invite members', hint: 'Create and revoke invites, restore removed people' },
  { key: 'removeMembers', label: 'Remove members', hint: 'Take people out of the workspace' },
  { key: 'manageChannels', label: 'Create channels and spaces', hint: 'New channels and teamspaces' },
  { key: 'deleteMessages', label: "Delete others' messages", hint: 'Remove any message' },
  { key: 'managePipelines', label: 'Manage pipelines', hint: 'Create and change pipelines and their stages' },
  { key: 'moderateHuddles', label: 'Moderate huddles', hint: 'Mute or disconnect people in a huddle' },
  { key: 'mentionAll', label: 'Call everyone', hint: 'Use @channel and @here' },
  { key: 'uploadFiles', label: 'Upload files', hint: 'Attach files to messages and pages' },
  { key: 'viewAnalytics', label: 'View analytics', hint: 'Workspace analytics' },
  { key: 'dmMembers', label: 'DM members', hint: 'Direct messages with connections' },
] as const;

export type Permission = (typeof PERMISSIONS)[number]['key'];
const ALL = PERMISSIONS.map((p) => p.key) as Permission[];
const KNOWN = new Set<string>(ALL);

export interface RoleDef {
  id: string;
  name: string;
  color: string;
  permissions: Permission[];
  // owner, admin, member, guest: always present, never deleted.
  builtIn?: boolean;
}

export const BUILT_IN_IDS: readonly Role[] = ['owner', 'admin', 'member', 'guest'];
export const MAX_CUSTOM_ROLES = 30;

// Defaults match what each base role could do before roles existed.
export function builtInRoles(): RoleDef[] {
  return [
    { id: 'owner', name: 'Owner', color: '#e0577d', permissions: [...ALL], builtIn: true },
    { id: 'admin', name: 'Admin', color: '#7c5cff', permissions: ALL.filter((p) => p !== 'manageRoles'), builtIn: true },
    { id: 'member', name: 'Member', color: '#3b9cff', permissions: ['manageChannels', 'mentionAll', 'uploadFiles', 'dmMembers'], builtIn: true },
    { id: 'guest', name: 'Guest', color: '#8a8f98', permissions: ['uploadFiles', 'dmMembers'], builtIn: true },
  ];
}

// Roles saved before a permission existed don't list it. The built-in roles but Guest get it once, and so do
// custom roles that can already create channels; after that the saved list counts, so taking it away lasts.
export const withNewPermission = (roles: RoleDef[], perm: Permission): RoleDef[] =>
  roles.map((r) => (r.id === 'guest' || (!r.builtIn && !r.permissions.includes('manageChannels')) || r.permissions.includes(perm) ? r : { ...r, permissions: [...r.permissions, perm] }));

const COLOR = /^#[0-9a-f]{6}$/i;
export const cleanPermissions = (list: unknown): Permission[] => (Array.isArray(list) ? [...new Set(list.filter((p): p is Permission => typeof p === 'string' && KNOWN.has(p)))] : []);

// Stored roles as normalize() wants them: the four built-in ones first (owner always holding everything), then
// well-formed custom ones. Anything unknown is dropped.
export function cleanRoles(stored: unknown): RoleDef[] {
  const list = Array.isArray(stored) ? stored.filter((r): r is Partial<RoleDef> => !!r && typeof r === 'object') : [];
  const byId = new Map(list.filter((r) => typeof r.id === 'string').map((r) => [r.id as string, r]));
  const builtIn = builtInRoles().map((d) => {
    const s = byId.get(d.id);
    if (!s || d.id === 'owner') return d;
    return { ...d, name: typeof s.name === 'string' && s.name.trim() ? s.name.trim().slice(0, 40) : d.name, color: typeof s.color === 'string' && COLOR.test(s.color) ? s.color : d.color, permissions: Array.isArray(s.permissions) ? cleanPermissions(s.permissions) : d.permissions };
  });
  const custom = list
    .filter((r) => typeof r.id === 'string' && /^[\w-]{1,64}$/.test(r.id) && !BUILT_IN_IDS.includes(r.id as Role) && typeof r.name === 'string' && r.name.trim())
    .slice(0, MAX_CUSTOM_ROLES)
    .map((r) => ({ id: r.id as string, name: (r.name as string).trim().slice(0, 40), color: typeof r.color === 'string' && COLOR.test(r.color) ? r.color : '#8a8f98', permissions: cleanPermissions(r.permissions) }));
  return [...builtIn, ...custom];
}

// The role that decides what this person may do: their custom role, or else their base role.
export function roleIdOf(user: User | undefined, roles: RoleDef[]): string {
  if (!user) return 'guest';
  if (user.role === 'owner') return 'owner';
  if (user.customRole && roles.some((r) => r.id === user.customRole && !r.builtIn)) return user.customRole;
  return user.role ?? 'member';
}

export function permissionsOf(user: User | undefined, roles: RoleDef[]): Set<Permission> {
  if (!user || user.inactive || user.bot) return new Set();
  if (user.role === 'owner') return new Set(ALL);
  const id = roleIdOf(user, roles);
  return new Set(roles.find((r) => r.id === id)?.permissions ?? []);
}

// Who may see a channel or space limited to some roles. The owner always may; an empty list means everyone.
export function roleAllowed(allowed: string[] | undefined, user: User | undefined, roles: RoleDef[]): boolean {
  if (!allowed?.length) return true;
  if (user?.role === 'owner') return true;
  return allowed.includes(roleIdOf(user, roles));
}

// The list without a role that is being deleted. An empty list would mean everyone, so the last one leaves admins.
export const withoutRole = (allowed: string[], gone: string): string[] => {
  const left = allowed.filter((r) => r !== gone);
  return left.length ? left : ['admin'];
};

// The colours a role can have: Astryx token colours, stored as hex so the stored value stays readable on its own.
export const ROLE_COLORS = [
  { token: 'pink', hex: '#e0577d' },
  { token: 'purple', hex: '#7c5cff' },
  { token: 'blue', hex: '#3b9cff' },
  { token: 'teal', hex: '#1fb5a8' },
  { token: 'green', hex: '#3fae5a' },
  { token: 'yellow', hex: '#e2b93b' },
  { token: 'orange', hex: '#f08a3c' },
  { token: 'red', hex: '#e5484d' },
  { token: 'gray', hex: '#8a8f98' },
] as const;
export type RoleColor = (typeof ROLE_COLORS)[number]['token'];
export const tokenColorOf = (hex: string): RoleColor => ROLE_COLORS.find((c) => c.hex === hex.toLowerCase())?.token ?? 'gray';
export const hexOf = (token: string): string => ROLE_COLORS.find((c) => c.token === token)?.hex ?? '#8a8f98';
