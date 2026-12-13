import { useState, useSyncExternalStore } from 'react';
import { dialogs } from '../dialogs.ts';
import type { QueuedDialog } from '../dialogs.ts';
import { Modal } from './Modals.tsx';

// Draws the first queued confirm/prompt as a Relay modal, plus any toasts. Mounted once at the app root.
export function DialogHost() {
  const state = useSyncExternalStore(dialogs.subscribe, dialogs.get);
  const top = state.dialogs[0];
  return (
    <div className="dialog-layer">
      {top && <DialogView key={top.id} dialog={top} />}
      {state.toasts.length > 0 && (
        <div className="toast-stack" role="status" aria-live="polite">
          {state.toasts.map((t) => (
            <div key={t.id} className={`toast ${t.tone}`}>
              <span>{t.message}</span>
              {t.action && <button type="button" className="ghost-btn" onClick={() => { dialogs.dismissToast(t.id); t.action!.onClick(); }}>{t.action.label}</button>}
              <button className="icon-btn" aria-label="Dismiss" onClick={() => dialogs.dismissToast(t.id)}>×</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function DialogView({ dialog }: { dialog: QueuedDialog }) {
  const r = dialog.request;
  const [value, setValue] = useState(r.kind === 'prompt' ? r.defaultValue ?? '' : '');
  const problem = r.kind === 'prompt' && r.validate ? r.validate(value) : '';
  const cancel = () => dialogs.answer(dialog.id, r.kind === 'confirm' ? false : null);
  const ok = () => {
    if (r.kind === 'confirm') return dialogs.answer(dialog.id, true);
    if (problem) return;
    dialogs.answer(dialog.id, value);
  };
  const danger = r.kind === 'confirm' && r.danger;
  return (
    <Modal title={r.title} onClose={cancel}>
      <form className="ask-dialog" onSubmit={(e) => { e.preventDefault(); ok(); }}>
        {r.message && <p className="ask-message">{r.message}</p>}
        {r.kind === 'prompt' && (
          <label>
            {r.label ?? ''}
            <input
              autoFocus
              value={value}
              placeholder={r.placeholder}
              onChange={(e) => setValue(e.target.value)}
              onFocus={(e) => e.currentTarget.select()}
              aria-invalid={!!problem}
            />
            {problem && <span className="ask-problem">{problem}</span>}
          </label>
        )}
        <div className="ask-actions">
          <button type="button" className="ghost-btn" onClick={cancel}>{(r.kind === 'confirm' && r.cancelLabel) || 'Cancel'}</button>
          <button type="submit" className={danger ? 'ask-ok danger' : 'ask-ok'} autoFocus={r.kind === 'confirm'} disabled={!!problem}>
            {r.confirmLabel ?? (r.kind === 'confirm' ? 'OK' : 'Save')}
          </button>
        </div>
      </form>
    </Modal>
  );
}
