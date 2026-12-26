// A dialog for a short form: its title and a close button stay at the top while the body scrolls, so a long
// form never runs off a small screen (Astryx dialogs stop at 75% of the window height).
import type { ReactNode } from 'react';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { Layout, LayoutContent } from '@astryxdesign/core/Layout';

export function FormDialog({ title, width = 480, onClose, children }: { title: string; width?: number; onClose: () => void; children: ReactNode }) {
  const close = (open: boolean) => { if (!open) onClose(); };
  return (
    <Dialog isOpen onOpenChange={close} width={width} maxHeight="88dvh" purpose="form" className="fd-accent" aria-label={title}>
      <Layout header={<DialogHeader title={title} onOpenChange={close} />} content={<LayoutContent>{children}</LayoutContent>} />
    </Dialog>
  );
}
