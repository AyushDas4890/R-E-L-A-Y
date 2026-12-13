// "Subscribe": a private link that shows this calendar in Google Calendar, Outlook or Apple Calendar
// (server/ics.ts). Read-only there; changes are made in Relay. Resetting the link stops the old one at once.
import { useEffect, useState } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { TextInput } from '@astryxdesign/core/TextInput';
import { useRelayCtx } from '../../ctx.ts';
import { confirmDialog } from '../../dialogs.ts';
import { FormDialog } from '../ui/FormDialog.tsx';

export function CalendarSubscribe({ onClose }: { onClose: () => void }) {
  const { send, listen } = useRelayCtx();
  const [token, setToken] = useState('');
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    const off = listen((ev) => { if (ev.t === 'calendarLink') { setToken(ev.token); setCopied(false); } });
    send({ t: 'calendarLink' });
    return off;
  }, [listen, send]);
  const url = token ? `${location.origin}/cal/${token}.ics` : '';
  const reset = async () => {
    if (await confirmDialog({ title: 'Make a new link?', message: 'Calendars subscribed to the old link stop updating. You’ll need to add the new one.', confirmLabel: 'Make a new link', danger: true })) send({ t: 'calendarLink', reset: true });
  };
  return (
    <FormDialog title="See this calendar in another app" width={520} onClose={onClose}>
      <VStack gap={4}>
        <VStack gap={1}>
          <Text type="supporting">Copy your private link and add it as a calendar “from URL” in Google Calendar, Outlook or Apple Calendar. It shows the dated items you can open in this workspace and refreshes about every hour. Anyone with the link can read it, so keep it to yourself.</Text>
        </VStack>
        <TextInput label="Your calendar link" isReadOnly value={url || 'Making your link…'} onChange={() => undefined} />
        <HStack gap={2} hAlign="between" wrap="wrap">
          <Button label="Make a new link" variant="ghost" isDisabled={!token} onClick={() => void reset()} />
          <HStack gap={2}>
            <Button label="Close" onClick={onClose} />
            <Button variant="primary" label={copied ? 'Copied' : 'Copy link'} isDisabled={!url} onClick={() => void navigator.clipboard?.writeText(url).then(() => setCopied(true))} />
          </HStack>
        </HStack>
      </VStack>
    </FormDialog>
  );
}
