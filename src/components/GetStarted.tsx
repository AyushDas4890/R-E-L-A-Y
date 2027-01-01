// The new-person path on Home (docs/specs/2026-12-teams-connections-roles.md, section 2): with no workspace yet,
// start a company workspace or join with an invite link or code; then a short checklist until it is done or
// dismissed. Nobody is sent into a workspace they weren't invited to. (An invite link opened before signing in
// is used on sign-in already, so it never waits here.)
import { useState } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Card } from '@astryxdesign/core/Card';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { TextInput } from '@astryxdesign/core/TextInput';
import { List, ListItem } from '@astryxdesign/core/List';
import { ProgressBar } from '@astryxdesign/core/ProgressBar';
import type { ClientEvent, ConnectionsState, OnboardingSteps } from '../types.ts';
import { promptDialog } from '../dialogs.ts';
import { inviteCodeFrom } from '../connect.ts';
import { Icon } from './Icon.tsx';

interface Props {
  state: ConnectionsState | null;
  hasWorkspace: boolean;
  onJoin: (code: string) => void;
  onConnections: () => void;
  send: (ev: ClientEvent) => void;
}

const STEPS: { key: keyof OnboardingSteps; label: string; hint: string }[] = [
  { key: 'workspace', label: 'Start or join a company workspace', hint: 'Your team’s private place to work' },
  { key: 'profile', label: 'Add a title or picture', hint: 'In a workspace: Preferences, then Profile' },
  { key: 'connection', label: 'Find a connection', hint: 'Send or accept a request on Connections' },
  { key: 'space', label: 'Join a space', hint: 'A teamspace, or a channel beyond the ones everyone starts in' },
  { key: 'message', label: 'Send your first message', hint: 'Say hello in any channel' },
];

/** Asks for a name and starts a workspace. */
export async function createWorkspace(send: Props['send']): Promise<void> {
  const name = await promptDialog({ title: 'Create a company workspace', message: 'A private place for your company. You’ll be its owner, and only people you invite can join.', label: 'Workspace name', placeholder: 'Acme Inc', confirmLabel: 'Create', validate: (v) => (v.trim().length > 40 ? 'Use 40 characters or fewer.' : '') });
  if (name?.trim()) send({ t: 'createWorkspace', name: name.trim() });
}

export function GetStarted({ state, hasWorkspace, onJoin, onConnections, send }: Props) {
  const [code, setCode] = useState('');
  const steps = state?.me.steps;
  const done = steps ? STEPS.filter((s) => steps[s.key]).length : 0;
  const showChecklist = !!steps && !state?.me.onboarded;

  return (
    <VStack gap={4}>
      {!hasWorkspace && (
        <Card padding={6}>
          <VStack gap={4}>
            <VStack gap={1}>
              <Heading level={2}>Get started</Heading>
              <Text type="supporting" as="p">Relay workspaces are private to each company. Start one for your team, or join the one you were invited to.</Text>
            </VStack>
            <HStack gap={3} wrap="wrap" vAlign="end">
              <Button variant="primary" label="Create a company workspace" icon={<Icon n="plus" />} onClick={() => void createWorkspace(send)} />
              <TextInput label="Invite link or code" placeholder="Paste it here" value={code} onChange={setCode} />
              <Button label="Join" isDisabled={!inviteCodeFrom(code)} onClick={() => onJoin(inviteCodeFrom(code))} />
            </HStack>
          </VStack>
        </Card>
      )}
      {showChecklist && (
        <Card padding={6}>
          <VStack gap={3}>
            <HStack gap={2} hAlign="between" vAlign="center">
              <Heading level={2}>{done === STEPS.length ? 'You’re all set' : 'Your first steps'}</Heading>
              <Button size="sm" variant="ghost" label={done === STEPS.length ? 'Done' : 'Dismiss'} onClick={() => send({ t: 'onboarded' })} />
            </HStack>
            <ProgressBar label={`${done} of ${STEPS.length} done`} value={done} max={STEPS.length} />
            <List density="compact">
              {STEPS.map((s) => (
                <ListItem key={s.key} label={s.label} description={s.hint}
                  startContent={<Icon n={steps![s.key] ? 'checkSquare' : 'square'} />}
                  onClick={s.key === 'connection' && !steps![s.key] ? onConnections : undefined} />
              ))}
            </List>
          </VStack>
        </Card>
      )}
    </VStack>
  );
}
