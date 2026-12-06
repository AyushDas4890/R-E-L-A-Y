// Connections: find people by name, @handle or a whole email, send and answer requests, remove or block.
// Connections are global (across workspaces), so this page lives on Home. DMs open only between connections;
// the server enforces that (server/connections.ts) and this page is where people make them.
// Built on Astryx: VStack sections of Lists, one row per person (dense data = rows).
import { useEffect, useState } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { TextInput } from '@astryxdesign/core/TextInput';
import { List, ListItem } from '@astryxdesign/core/List';
import { Avatar } from '@astryxdesign/core/Avatar';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import type { ClientEvent, ConnectionsState, PersonHit } from '../types.ts';
import { confirmDialog } from '../dialogs.ts';

interface Props {
  state: ConnectionsState | null;
  found: { q: string; people: PersonHit[] } | null;
  send: (ev: ClientEvent) => void;
}

const person = (p: PersonHit) => ({ label: p.name, description: p.handle ? `@${p.handle}` : undefined, startContent: <Avatar name={p.name} src={p.avatarUrl} size="md" tooltip={false} /> });

export function Connections({ state, found, send }: Props) {
  const [q, setQ] = useState('');
  const [handle, setHandle] = useState(state?.me.handle ?? '');
  useEffect(() => { setHandle(state?.me.handle ?? ''); }, [state?.me.handle]);
  // Searching as you type, a moment after the last key so a fast typist sends one search.
  useEffect(() => {
    const query = q.trim();
    if (!query) return;
    const t = setTimeout(() => send({ t: 'peopleSearch', q: query }), 250);
    return () => clearTimeout(t);
  }, [q, send]);

  if (!state) return <EmptyState headingLevel={2} title="Loading connections…" />;
  const results = found && found.q === q.trim() ? found.people : [];
  const actionFor = (p: PersonHit) => {
    const incoming = state.incoming.find((r) => r.person.id === p.id);
    if (p.state === 'connected') return <Text type="supporting">Connected</Text>;
    if (p.state === 'outgoing') return <Text type="supporting">Requested</Text>;
    if (incoming) return <Button size="sm" variant="primary" label="Accept" onClick={() => send({ t: 'connectAnswer', id: incoming.id, accept: true })} />;
    return <Button size="sm" label="Connect" onClick={() => send({ t: 'connect', userId: p.id })} />;
  };
  const remove = async (p: PersonHit) => {
    if (await confirmDialog({ title: `Remove ${p.name}?`, message: 'You won’t be able to message each other until one of you connects again. Your old messages stay.', confirmLabel: 'Remove', danger: true })) send({ t: 'disconnect', userId: p.id });
  };
  const block = async (p: PersonHit) => {
    if (await confirmDialog({ title: `Block ${p.name}?`, message: 'You’ll stop being connected, they won’t find you in search, and neither of you can send the other a request. They aren’t told.', confirmLabel: 'Block', danger: true })) send({ t: 'block', userId: p.id, on: true });
  };
  const handleChanged = handle.trim().replace(/^@/, '').toLowerCase() !== state.me.handle;

  return (
    <VStack gap={6} paddingBlock={6} maxWidth={760}>
      <VStack gap={1}>
        <Heading level={1}>Connections</Heading>
        <Text type="supporting" as="p">Direct messages open between people who are connected. Find someone by name, @handle or their whole email address.</Text>
      </VStack>

      <VStack gap={2}>
        <Heading level={2}>Your handle</Heading>
        <HStack gap={2} vAlign="end" wrap="wrap">
          <TextInput label="Handle" description="3 to 30 letters, numbers, dots or underscores. People can find you by it." value={handle} onChange={setHandle} />
          <Button label="Save handle" isDisabled={!handleChanged || !handle.trim()} onClick={() => send({ t: 'setHandle', handle })} />
        </HStack>
      </VStack>

      <VStack gap={2}>
        <Heading level={2}>Find people</Heading>
        <TextInput label="Search people" isLabelHidden placeholder="Name, @handle or email" value={q} onChange={setQ} />
        {q.trim() && (results.length
          ? <List hasDividers>{results.map((p) => <ListItem key={p.id} {...person(p)} endContent={actionFor(p)} />)}</List>
          : <Text type="supporting">{found?.q === q.trim() ? 'Nobody found. A whole email address finds someone exactly; part of one finds nobody.' : 'Searching…'}</Text>)}
      </VStack>

      {state.incoming.length > 0 && (
        <VStack gap={2}>
          <Heading level={2}>Requests for you</Heading>
          <List hasDividers>
            {state.incoming.map((r) => (
              <ListItem key={r.id} {...person(r.person)} endContent={
                <HStack gap={1}>
                  <Button size="sm" variant="primary" label="Accept" onClick={() => send({ t: 'connectAnswer', id: r.id, accept: true })} />
                  <Button size="sm" variant="ghost" label="Decline" onClick={() => send({ t: 'connectAnswer', id: r.id, accept: false })} />
                </HStack>
              } />
            ))}
          </List>
        </VStack>
      )}

      {state.outgoing.length > 0 && (
        <VStack gap={2}>
          <Heading level={2}>Waiting for an answer</Heading>
          <List hasDividers>
            {state.outgoing.map((r) => <ListItem key={r.id} {...person(r.person)} endContent={<Button size="sm" variant="ghost" label="Withdraw" onClick={() => send({ t: 'connectWithdraw', id: r.id })} />} />)}
          </List>
        </VStack>
      )}

      <VStack gap={2}>
        <Heading level={2}>Your connections</Heading>
        {state.connected.length
          ? (
            <List hasDividers>
              {state.connected.map((p) => (
                <ListItem key={p.id} {...person(p)} endContent={
                  <HStack gap={1}>
                    <Button size="sm" variant="ghost" label="Remove" onClick={() => void remove(p)} />
                    <Button size="sm" variant="ghost" label="Block" onClick={() => void block(p)} />
                  </HStack>
                } />
              ))}
            </List>
          )
          : <EmptyState isCompact headingLevel={3} title="No connections yet" description="Search above and send a request. Once they accept, you can message each other in any workspace you share." />}
      </VStack>

      {state.blocked.length > 0 && (
        <VStack gap={2}>
          <Heading level={2}>Blocked</Heading>
          <List hasDividers>
            {state.blocked.map((p) => <ListItem key={p.id} {...person(p)} endContent={<Button size="sm" variant="ghost" label="Unblock" onClick={() => send({ t: 'block', userId: p.id, on: false })} />} />)}
          </List>
        </VStack>
      )}
    </VStack>
  );
}
