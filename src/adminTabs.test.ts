import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ADMIN_TABS, seesAdminTab } from './adminTabs.ts';

test('the sidebar offers Manage members and Permissions only to people who can open those tabs', () => {
  assert.equal(seesAdminTab([], 'members'), false);
  assert.equal(seesAdminTab([], 'roles'), false);
  assert.equal(seesAdminTab(['inviteMembers'], 'members'), false);
  assert.equal(seesAdminTab(['removeMembers'], 'members'), true);
  assert.equal(seesAdminTab(['removeMembers'], 'roles'), false);
  assert.equal(seesAdminTab(['manageRoles'], 'roles'), true);
  assert.equal(seesAdminTab(['manageWorkspace'], 'members'), true);
  assert.equal(seesAdminTab(['viewAnalytics'], 'analytics'), true);
});

test('every admin tab needs at least one permission', () => {
  for (const t of ADMIN_TABS) assert.ok(t.needs.length > 0, t.id);
  assert.equal(new Set(ADMIN_TABS.map((t) => t.id)).size, ADMIN_TABS.length);
});
