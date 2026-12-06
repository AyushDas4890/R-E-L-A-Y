// Admin console → Roles: the permission matrix (one row per permission, one column per role), plus creating,
// renaming, recolouring and deleting custom roles. The server decides every change (server/access.ts); this only
// disables what it would refuse: the owner column, your own role, and permissions you don't hold yourself.
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Token } from '@astryxdesign/core/Token';
import { Selector } from '@astryxdesign/core/Selector';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { CheckboxList, CheckboxListItem } from '@astryxdesign/core/CheckboxList';
import { List, ListItem } from '@astryxdesign/core/List';
import { Table, proportional, pixel, type TableColumn } from '@astryxdesign/core/Table';
import { useRelayCtx } from '../ctx.ts';
import { confirmDialog, promptDialog } from '../dialogs.ts';
import { hexOf, MAX_CUSTOM_ROLES, PERMISSIONS, ROLE_COLORS, roleIdOf, tokenColorOf, type Permission, type RoleDef } from '../roles.ts';

interface Row extends Record<string, unknown> { key: Permission; label: string; hint: string }
const ROWS: Row[] = PERMISSIONS.map((p) => ({ key: p.key, label: p.label, hint: p.hint }));
const holdersLabel = (n: number) => (n === 1 ? '1 person' : `${n} people`);
const COLOR_OPTIONS = ROLE_COLORS.map((c) => ({ value: c.token, label: c.token[0].toUpperCase() + c.token.slice(1) }));

export function RoleToken({ role }: { role: RoleDef | undefined }) {
  return <Token size="sm" label={role?.name ?? 'Member'} color={tokenColorOf(role?.color ?? '')} />;
}

export function RolesTab() {
  const { snap, send } = useRelayCtx();
  const mine = new Set(snap.myPermissions);
  const iAmOwner = snap.users[snap.me]?.role === 'owner';
  const myRole = roleIdOf(snap.users[snap.me], snap.roles);
  const mayManage = mine.has('manageRoles');
  // A role is out of reach when it is the owner's, the editor's own, or holds something the editor doesn't.
  const editable = (r: RoleDef) => mayManage && r.id !== 'owner' && (iAmOwner || r.id !== myRole);
  const save = (r: RoleDef, patch: Partial<Pick<RoleDef, 'name' | 'color' | 'permissions'>>) => send({ t: 'roleSave', role: { id: r.id, name: r.name, color: r.color, permissions: r.permissions, ...patch } });
  const custom = snap.roles.filter((r) => !r.builtIn);

  const create = async () => {
    const name = await promptDialog({ title: 'New role', message: 'It starts with no permissions; tick what it may do in the table.', label: 'Role name', placeholder: 'Contractor', confirmLabel: 'Create', validate: (v) => (v.trim().length > 40 ? 'Use 40 characters or fewer.' : snap.roles.some((r) => r.name.toLowerCase() === v.trim().toLowerCase()) ? 'A role with that name exists.' : '') });
    if (name?.trim()) send({ t: 'roleSave', role: { id: 'new', name: name.trim(), color: ROLE_COLORS[custom.length % ROLE_COLORS.length].hex, permissions: [] } });
  };
  const rename = async (r: RoleDef) => {
    const name = await promptDialog({ title: `Rename ${r.name}`, label: 'Role name', defaultValue: r.name, confirmLabel: 'Rename', validate: (v) => (v.trim().length > 40 ? 'Use 40 characters or fewer.' : '') });
    if (name?.trim() && name.trim() !== r.name) save(r, { name: name.trim() });
  };
  const remove = async (r: RoleDef) => {
    const holders = Object.values(snap.users).filter((u) => u.customRole === r.id).length;
    if (await confirmDialog({ title: `Delete ${r.name}?`, message: holders ? `${holders} ${holders === 1 ? 'person goes' : 'people go'} back to their base role (member or guest). Channels and spaces limited to this role stop naming it.` : 'Nobody has this role.', confirmLabel: 'Delete', danger: true })) send({ t: 'roleDelete', id: r.id });
  };

  const columns: TableColumn<Row>[] = [
    { key: 'label', header: 'Permission', width: proportional(2, { minWidth: 200 }), renderCell: (row) => <VStack gap={0.5}><Text weight="semibold">{row.label}</Text><Text type="supporting" size="sm">{row.hint}</Text></VStack> },
    ...snap.roles.map((r): TableColumn<Row> => ({
      key: r.id,
      header: r.name,
      width: pixel(80),
      align: 'center',
      renderCell: (row) => {
        const has = r.permissions.includes(row.key);
        // Taking away is always within reach; adding needs the editor to hold it.
        const locked = !editable(r) || (!has && !mine.has(row.key));
        return <CheckboxInput label={`${r.name}: ${row.label}`} isLabelHidden value={r.id === 'owner' || has} isDisabled={locked}
          onChange={(on) => save(r, { permissions: on ? [...r.permissions, row.key] : r.permissions.filter((p) => p !== row.key) })} />;
      },
    })),
  ];

  return (
    <VStack gap={5}>
      <HStack gap={2} hAlign="between" vAlign="center" wrap="wrap">
        <VStack gap={1}>
          <Heading level={3}>Roles</Heading>
          <Text type="supporting" as="p">The owner holds every permission. You can only give a role what you can do yourself, and nobody edits their own role.</Text>
        </VStack>
        {mayManage && <Button variant="primary" label="New role" isDisabled={custom.length >= MAX_CUSTOM_ROLES} onClick={() => void create()} />}
      </HStack>

      <List hasDividers density="compact">
        {snap.roles.map((r) => (
          <ListItem key={r.id} label={r.name} description={r.builtIn ? 'Built in' : holdersLabel(Object.values(snap.users).filter((u) => u.customRole === r.id).length)}
            startContent={<RoleToken role={r} />}
            endContent={editable(r) && (
              <HStack gap={1} vAlign="center">
                <Selector label={`Colour of ${r.name}`} isLabelHidden size="sm" options={COLOR_OPTIONS} value={tokenColorOf(r.color)} onChange={(c) => save(r, { color: hexOf(c) })} />
                <Button size="sm" variant="ghost" label="Rename" onClick={() => void rename(r)} />
                {!r.builtIn && <Button size="sm" variant="ghost" label="Delete" onClick={() => void remove(r)} />}
              </HStack>
            )} />
        ))}
      </List>

      <Table data={ROWS} columns={columns} idKey="key" density="compact" dividers="rows" />
    </VStack>
  );
}

// "Who can see this" for a channel or a space: none ticked means everyone; the owner always can.
export function RoleLimit({ value, onChange, what }: { value: string[] | undefined; onChange: (roles: string[]) => void; what: string }) {
  const { snap } = useRelayCtx();
  const choices = snap.roles.filter((r) => r.id !== 'owner');
  return (
    <CheckboxList label="Who can see this" description={`Leave all unticked for everyone. The owner always sees the ${what}.`} density="compact" value={value ?? []} onChange={onChange}>
      {choices.map((r) => <CheckboxListItem key={r.id} value={r.id} label={r.name} endContent={<RoleToken role={r} />} />)}
    </CheckboxList>
  );
}
