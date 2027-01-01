# Spec: closed workspaces, connections, roles (Phase 4)

> **Changed on 2027-01-01:** people in the same workspace message each other without connecting first. A guest can write to
> people in the channels they were added to, and needs a connection for anyone else. Blocks, information barriers and the
> "DM members" permission still apply (`teammates` in `src/connect.ts`, `mayDM` in `server/connections.ts`).

Date: 2026-12-06. Status: written while the owner is away. The defaults below are built; every choice made
without the owner is listed at the end.

This reverses part of `docs/superpowers/specs/2026-11-14-relay-org-platform-design.md`:
- many private company workspaces per deployment, instead of one organisation;
- a visible workspace switcher;
- DMs gated by connections, instead of "every member can DM any other member".
That spec's goals section now says so.

## Goals

- Nobody lands in a workspace they weren't invited to. Relay HQ is no longer the fallback.
- A new person can start a company workspace, or join one with an invite, from Home.
- People find each other globally, across workspaces, by name, @handle or exact email. They send and answer
  connection requests. DMs open only between accepted connections.
- Each workspace's owner defines roles with a permission matrix. Every check runs on the server.

## 1. Closed environment (4.1)

- **`pickWorkspace`** (`server/index.ts`) keeps three ways in:
  - the workspace an invite code belongs to;
  - the workspace asked for by id;
  - the person's first workspace.
  It no longer falls back to HQ. With none of these, the socket gets `workspaces` plus `no-workspace`, and
  the client shows Home with the new-user path (section 2).
- **HQ becomes invite-only, like every other workspace.** Recommended and built; owner question 1.
  - On boot, a one-time, additive migration sets `settings.inviteOnly = true` on the HQ document and stamps
    `meta.closedAt`, so it runs once.
  - An admin who wants HQ open again can switch invite-only off. Because of the stamp, the migration won't
    undo that.
  - Fresh deployments seed HQ invite-only too.
  - Existing HQ members stay members, and the owner email and allowed-domain policies keep working.
  - Test servers start with `RELAY_OPEN_HQ=1` (refused in production), so the existing suites can keep
    joining HQ without invites. The new tests run without it.
- **Anyone signed in with a verified email may create a company workspace.** Today only HQ members may
  (`createWorkspace`). The limit of 20 owned workspaces per person stays.
- **Visibility.** Members, channels, messages and files of a workspace already reach only its members:
  - the runtime only answers sockets it admitted;
  - the snapshot is filtered by `canSee`;
  - files go out as signed `/f/<path>?e=&s=` links (`server/links.ts`).
  What remains is making the `relay-files` bucket private. That's a Supabase change, so it's owner question 5.
  The server already warns at boot while the bucket is public.

## 2. New-user path and onboarding (4.2)

- After the first sign-in, Home shows a **Get started** panel instead of the empty workspace list when the
  person has no workspace. It has three choices:
  1. **Create a company workspace.** Name it, and you become its owner (`createWorkspace`).
  2. **Join with an invite link or code.** A pasted link or code is sent as `invite` on `auth`.
  3. **Accept a pending invite.** An invite link opened before signing in is kept in the session and used on
     sign-in, which takes the person straight into that workspace. So no invite ever waits on Home, and there
     is no separate card for it (decision 13).
- **Checklist**, shown on Home until it's finished or dismissed:
  - add a profile title or picture;
  - find a connection (send or accept one request);
  - join a space (a teamspace, or a channel beyond the defaults);
  - send a first message.
  Each step is worked out from data the client already has, so nothing new is stored per step.
- **`onboarded`**: a per-person timestamp in the people document (section 3). It's set when the last step is
  done or the person dismisses the checklist (`onboarded` event). Once set, the checklist never comes back.

## 3. Connections (4.3)

### Storage

Connections are global, so they don't live in a workspace document. They go in a new document beside the
directory, the **people document**:
- `DATA_DIR/people.json`, or the `relay_state` row `people`, through the existing `Store`;
- no schema change; loaded at boot; saved 250 ms after a change and on shutdown.

```ts
interface PeopleDoc {
  profiles: Record<string, Profile>;      // by user id
  connections: Connection[];              // requests and accepted connections, one row per pair
  blocks: { by: string; who: string; at: number }[];
  migratedDMs?: number;                   // stamp of the one-time DM migration below
}
interface Profile {
  id: string;
  name: string;
  handle: string;                         // unique, lowercase, 3–30 of [a-z0-9_.]
  emailKey?: string;                      // lowercased, only for exact-match search; never sent to others
  avatarUrl?: string;
  onboarded?: number;
  seen: number;                           // last sign-in
}
interface Connection { id: string; from: string; to: string; status: 'pending' | 'accepted'; at: number; answeredAt?: number }
```

- A profile is written on every sign-in. Name and picture come from the identity, as they do for workspace
  members.
- Each person gets a free handle on their first sign-in, made from their name or email
  (`ada.lovelace`, `ada.lovelace2`, …). They can change it on the Connections page.
- Handles are unique across the deployment. Some are reserved: `relaybot`, `deleted-user`, `admin`,
  `relay`, `support`, `here`, `channel`, `everyone`.
- The handle is copied onto the person's workspace user record (`User.handle`, additive) whenever they join,
  so mentions and profiles can show it.

### Events

All are on the top-level socket, so they work on Home as well as inside a workspace.

| Client → server | What it does |
|---|---|
| `peopleSearch {q}` | Up to 20 people, by name or handle prefix, or by exact email. Excludes yourself, anyone either side has blocked, and reserved ids. Returns `{id, name, handle, avatarUrl, state}`, never an email. |
| `connect {userId}` | Sends a request. If they already asked you, it accepts instead. Refused when either side blocked the other. Limit: 50 open outgoing requests. |
| `connectAnswer {id, accept}` | Accept or decline, by the recipient only. Declining deletes the row and doesn't tell the sender. |
| `connectWithdraw {id}` | Removes your pending request. |
| `disconnect {userId}` | Removes an accepted connection. Existing DMs stay readable but can't be written to. |
| `block {userId, on}` | Blocks or unblocks. Blocking also removes any connection or request between you. |
| `setHandle {handle}` | Changes your handle. Refused when it's taken, reserved or malformed. |
| `onboarded` | Stamps `onboarded`. |

Server → client: `connections {list, incoming, outgoing, blocked, me: {handle, onboarded}}` goes to every
open tab of the person on each change, and once after sign-in.

`peopleResults {q, people}` answers a search.

### Notifications

A new request reaches every open tab of the recipient: their `connections` update shows a badge and a
toast. If they have no tab open and email is set up, they get one email ("<name> wants to connect on Relay").
An accepted request tells the sender the same way. A declined one tells nobody.

### Who may DM whom

The rule, built as the default in `mayDM` in `server/connections.ts`. A DM may be opened or written to only
when all of these hold:
1. it's yourself or Relay Bot; or
2. you and they are accepted connections, and neither has blocked the other; and
3. your role in this workspace has **DM members**; and
4. no information barrier stands between you (today's rule).

It's enforced in three places:
- `openDM`;
- `send` into a DM;
- people search, which never shows someone who blocked you or whom you blocked.

The workspace member list still shows colleagues. Their DM button reads "Connect" until you're connected.

Owner question 2: should colleagues in the same company workspace need a connection, or should **DM
members** be enough for them? The built default asks for a connection. Changing it means one extra clause in
`mayDM`, "or both are active members of this workspace".

Group DMs don't exist in Relay today, so there's nothing to gate.

### Migration

So that nobody loses a conversation they were having:
- On first boot with the people document, every pair of people who already share a DM with at least one
  message, in any workspace, becomes an accepted connection.
- Every existing workspace member gets a profile and a handle.
- `migratedDMs` stamps the migration so it runs once.

## 4. Roles and permissions (4.4)

### Permissions

| Key | Label | What it gates (server) |
|---|---|---|
| `manageWorkspace` | Manage workspace | rename, settings, legal holds, flags, export, user groups, channel posting policy and channel/space role restrictions |
| `manageRoles` | Manage roles | create, edit and delete roles; assign roles |
| `inviteMembers` | Invite members | create and revoke invites, restore removed members |
| `removeMembers` | Remove members | remove members (only the owner removes admins, as today) |
| `manageChannels` | Create channels and spaces | create channels and teamspaces |
| `deleteMessages` | Delete others' messages | delete any message |
| `managePipelines` | Manage pipelines | create and edit pipelines (Phase 5) |
| `moderateHuddles` | Moderate huddles | mute or disconnect others in a huddle |
| `uploadFiles` | Upload files | files on messages and in pages |
| `viewAnalytics` | View analytics | workspace analytics |
| `dmMembers` | DM members | open and write DMs (with the connection rule) |

"Archive channels" isn't built: Relay has no channel archiving, and adding it would be a new feature.

### Model (additive, filled by `normalize()`)

```ts
interface RoleDef { id: string; name: string; color: string; permissions: Permission[]; builtIn?: boolean }
DB.roles: RoleDef[]          // the four built-in ones always present, plus up to 30 custom
User.customRole?: string     // a custom role id, or absent for the built-in one named by User.role
Channel.roles?: string[]     // when non-empty, only these role ids (and the owner) may see and join it
Teamspace.roles?: string[]   // the same, for spaces
```

- **Built-in roles** keep their ids: `owner`, `admin`, `member`, `guest`.
  - Owner holds every permission and can't be edited.
  - Admin, member and guest can be edited. Their defaults:
    - admin: everything except Manage roles;
    - member: Create channels and spaces, Upload files, DM members;
    - guest: Upload files, DM members.
  - These defaults match today's behaviour. For example, members create channels and only admins see
    analytics.
- **A person's role** is `customRole` when set, otherwise `User.role`.
  - `User.role` stays the base tier. It still decides guest visibility, the admin console's member tools that
    have no permission key (emails, workflow ownership, page admin rights), and ownership.
  - Assigning a custom role leaves the base tier as it is. Guests stay guests unless an owner makes them
    members.
- **`can(db, userId, perm)`** in `server/access.ts` is the one check:
  - an owner can do everything;
  - an inactive person or a bot can do nothing;
  - everyone else gets the permissions of their effective role.

### Rules (server)

- Create, edit or delete a role needs Manage roles.
  - Someone who isn't the owner may only grant permissions they hold themselves. This prevents escalation.
  - Deleting a role moves its holders back to their base role.
- Assign a role needs Manage roles. You can't change your own role, can't change the owner, and (if you
  aren't the owner) can't assign a role holding permissions you lack.
- Built-in base changes (admin, member, guest) follow the same rule. Setting `owner` through `role` is
  refused.
- **Transfer ownership** (`transferOwnership {userId}`):
  - only the owner can do it, and the target must be an active, non-guest, non-bot member;
  - the target becomes owner and the old owner becomes admin;
  - it asks for confirmation in the UI.
  This is the only way ownership moves.
- **Channel and space role restrictions** need Manage workspace.
  - A restricted channel is hidden from, and can't be joined by, anyone whose role isn't listed (the owner
    always passes).
  - Members who lose access drop out of the member list on the next snapshot.
  - Pages in a restricted space become unreadable to people outside its roles, except the pages' own
    creators.
- **Audit log:** every one of these writes an entry: `role.create`, `role.update`, `role.delete`,
  `role.assign`, `owner.transfer`, `channel.roles`, `space.roles`.

### Client

- Admin console, **Roles** tab:
  - a list of roles with colour chips;
  - a permission matrix (rows: permissions, columns: roles; checkboxes; owner's column locked);
  - create, rename, recolour and delete.
- Members tab:
  - a role picker with the built-in and custom roles;
  - Transfer ownership, owner only, with a confirm dialog.
- Channel details and Teamspace settings: "Who can see this" (everyone, or chosen roles).
- The client gets `roles` and `myPermissions` in the snapshot and hides what the server would refuse. That
  includes the upload button, admin entries, DM buttons and creation buttons.

## 5. Events summary (additive to `src/types.ts`)

- Client:
  - `peopleSearch`, `connect`, `connectAnswer`, `connectWithdraw`, `disconnect`, `block`, `setHandle`,
    `onboarded`;
  - `roleSave {role}`, `roleDelete {id}`, `assignRole {userId, roleId}`, `transferOwnership {userId}`,
    `channelRoles {channelId, roles}`.
- The teamspace `update` op gains `roles`.
- Server: `connections`, `peopleResults`, `roles {roles}`.
- Snapshot additions: `roles`, `myPermissions`.

## 6. Tests (node:test)

- `server/connections.test.ts`:
  - request, accept, decline, withdraw, remove, block;
  - a cross request accepts;
  - the request limit;
  - `mayDM` for every case above.
- `server/handles.test.ts`: normalise, suggest unique, reserved, malformed.
- `server/access.test.ts`:
  - the permission matrix for each built-in role and a custom one;
  - owner is always allowed; inactive is never;
  - the escalation rules for edit and assign;
  - transfer verdicts.
- `server/people.test.ts` (end-to-end):
  - B can't DM A until A accepts;
  - search finds by handle, by exact email only, and never shows blocked people;
  - a custom role without Upload files can't attach a file;
  - transfer ownership;
  - a restricted channel is invisible to other roles;
  - no auto-join to HQ;
  - a new person creates a workspace and owns it;
  - the role events land in the audit log.

## Decisions taken without the owner

1. **HQ becomes invite-only** (one-time migration). Existing members stay, and an admin can reopen it.
   (Owner question 1.)
2. **Colleagues need a connection to DM** (the prompt's default). (Owner question 2.)
3. **Existing DM pairs that hold messages become connections**, so no live conversation goes read-only
   overnight.
4. **Connections live in a new `people` document** beside the directory, through the existing Store. This
   needs no schema change.
5. **Handles are assigned automatically** on first sign-in and can be changed. Email search is exact-match
   only, so addresses can't be fished for.
6. **Declining a connection request is silent** to the sender.
7. **Roles extend the existing base roles** (`User.role` stays; `customRole` and `DB.roles` are added).
   This avoids rewriting every role check in pages and the client at once.
8. **Built-in owner is locked to every permission**; admin, member and guest are editable.
9. **"Archive channels" is not built**; Relay has no channel archiving.
10. **Anyone with a verified email can create a company workspace**, not only HQ members. Without this, the
    new-user path can't work once HQ is closed.
11. **`RELAY_OPEN_HQ=1`** (dev and tests only, refused in production) keeps HQ open for the old suites.
12. **A closed HQ with no owner can be claimed only through `RELAY_OWNER_EMAIL`.** Before, the first person to
    arrive in an ownerless HQ became its owner; once HQ is closed, that would hand it to a stranger.
13. **No "pending invite" card on Home.** The invite from a link is used at sign-in (see section 2), so the card
    would never have anything to show.

## Owner questions

1. Close HQ to newcomers (built), or keep it open as a public lobby?
2. Should colleagues in the same company workspace need a connection to DM, or does the role's **DM members**
   permission cover them?
3. Should a declined request tell the sender? (Built: no.)
4. Should guests be able to send connection requests to people outside their workspace? (Built: yes; they
   need **DM members** to DM.)
5. Make the `relay-files` Supabase bucket private. This is a Supabase change, so it's a hard limit for me.
