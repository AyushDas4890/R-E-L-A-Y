// The admin console's tabs and who sees each, without React, so the sidebar menu can offer only the tabs a
// person can open and node:test can check it.
import type { Permission } from './roles.ts';

export type AdminTab = 'analytics' | 'members' | 'roles' | 'invites' | 'groups' | 'policies' | 'flags' | 'audit' | 'import';

// Each tab shows to whoever holds one of these permissions; the server refuses the rest anyway.
export const ADMIN_TABS: { id: AdminTab; label: string; needs: Permission[] }[] = [
  { id: 'analytics', label: 'Analytics', needs: ['viewAnalytics'] },
  { id: 'members', label: 'Members', needs: ['manageRoles', 'removeMembers', 'manageWorkspace'] },
  { id: 'roles', label: 'Roles', needs: ['manageRoles', 'manageWorkspace'] },
  { id: 'invites', label: 'Invites', needs: ['inviteMembers'] },
  { id: 'groups', label: 'User groups', needs: ['manageWorkspace'] },
  { id: 'policies', label: 'Policies', needs: ['manageWorkspace'] },
  { id: 'flags', label: 'Flagged', needs: ['manageWorkspace'] },
  { id: 'audit', label: 'Audit log', needs: ['manageWorkspace', 'manageRoles'] },
  { id: 'import', label: 'Import', needs: ['manageWorkspace'] },
];

/** Whether someone with these permissions sees a tab of the admin console. */
export const seesAdminTab = (perms: readonly Permission[], tab: AdminTab): boolean =>
  ADMIN_TABS.some((t) => t.id === tab && t.needs.some((p) => perms.includes(p)));
