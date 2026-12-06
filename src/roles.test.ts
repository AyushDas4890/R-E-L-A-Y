import { test } from 'node:test';
import assert from 'node:assert/strict';
import { builtInRoles, cleanRoles, hexOf, permissionsOf, roleAllowed, tokenColorOf } from './roles.ts';
import type { User } from './types.ts';

test('built-in roles have token colours, and unknown colours show grey', () => {
  assert.deepEqual(builtInRoles().map((r) => tokenColorOf(r.color)), ['pink', 'purple', 'blue', 'gray']);
  assert.equal(tokenColorOf('#8A8F98'), 'gray');
  assert.equal(tokenColorOf('#123456'), 'gray');
  assert.equal(tokenColorOf(hexOf('teal')), 'teal');
});

test('a custom role decides what its holder may do; the owner keeps everything', () => {
  const roles = cleanRoles([{ id: 'viewer', name: 'Viewer', color: '#3b9cff', permissions: ['dmMembers', 'nonsense'] }]);
  const bea = { id: 'bea', name: 'Bea', role: 'member', customRole: 'viewer' } as User;
  assert.deepEqual([...permissionsOf(bea, roles)], ['dmMembers']);
  assert.ok(permissionsOf({ ...bea, role: 'owner' } as User, roles).has('manageRoles'));
  assert.equal(roleAllowed(['admin'], bea, roles), false);
  assert.equal(roleAllowed(['viewer'], bea, roles), true);
  assert.equal(roleAllowed([], bea, roles), true);
});
