// The guide on top of #general for someone new (src/firstSteps.ts): the next thing to try with a button that does it,
// and the whole list one press away. Dismissing it also ends the checklist on Home.
import { useEffect, useState } from 'react';
import { Card } from '@astryxdesign/core/Card';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { ProgressBar } from '@astryxdesign/core/ProgressBar';
import { List, ListItem } from '@astryxdesign/core/List';
import { useRelayCtx } from '../ctx.ts';
import { firstSteps, type StepId } from '../firstSteps.ts';
import { currentSubscription, enablePush, pushKey, pushSupported } from '../pushClient.ts';
import { toast } from '../dialogs.ts';
import { Icon } from './Icon.tsx';

export function FirstSteps({ onStep }: { onStep: (id: Exclude<StepId, 'alerts'>) => void }) {
  const { snap, send } = useRelayCtx();
  const [alerts, setAlerts] = useState<'on' | 'off' | 'unavailable'>('unavailable');
  useEffect(() => {
    let live = true;
    void (async () => {
      if (!pushSupported() || Notification.permission === 'denied' || !(await pushKey())) return;
      const sub = await currentSubscription();
      if (live) setAlerts(sub ? 'on' : 'off');
    })();
    return () => { live = false; };
  }, []);
  const [all, setAll] = useState(false);
  const steps = firstSteps(snap, alerts);
  const done = steps.filter((s) => s.done).length;
  const next = steps.find((s) => !s.done);
  const run = (id: StepId) => {
    if (id !== 'alerts') return onStep(id);
    void enablePush(send).then((r) => {
      if (r === 'on') setAlerts('on');
      else if (r === 'denied') { setAlerts('unavailable'); toast('Your browser blocks alerts from Relay. You can allow them in its settings for this site.'); }
    });
  };
  const close = <Button size="sm" variant="ghost" label={next ? 'Dismiss' : 'Done'} onClick={() => send({ t: 'onboarded' })} />;
  return (
    <Card padding={4} className="first-steps" role="region" aria-label="First steps">
      <VStack gap={2}>
        <HStack gap={2} hAlign="between" vAlign="center">
          <Heading level={3}>{next ? `Welcome to ${snap.workspace.name}` : 'You’re all set'}</Heading>
          {close}
        </HStack>
        <ProgressBar label={`${done} of ${steps.length} done`} value={done} max={steps.length} />
        {all ? (
          <List density="compact" aria-label="Steps">
            {steps.map((s) => (
              <ListItem key={s.id} label={<Text color={s.done ? 'secondary' : 'primary'}>{s.label}</Text>} startContent={<Icon n={s.done ? 'checkSquare' : 'square'} />}
                endContent={s.done ? undefined : <Button size="sm" label={s.action} onClick={() => run(s.id)} />} />
            ))}
          </List>
        ) : next && (
          <HStack gap={3} hAlign="between" vAlign="center" wrap="wrap">
            <Text><Text color="secondary">Next: </Text>{next.label}</Text>
            <Button size="sm" variant="primary" label={next.action} onClick={() => run(next.id)} />
          </HStack>
        )}
        <HStack><Button size="sm" variant="ghost" label={all ? 'Show less' : 'Show all steps'} aria-expanded={all} onClick={() => setAll(!all)} /></HStack>
      </VStack>
    </Card>
  );
}
