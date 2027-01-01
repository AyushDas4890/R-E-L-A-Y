// In-app replacements for window.confirm, window.prompt and window.alert. The browser's own boxes show the
// site's address ("relay.app says…") and can't be styled, so every question goes through this queue and
// DialogHost draws it as a Relay modal. One dialog shows at a time; the rest wait their turn.

export interface ConfirmRequest {
  kind: 'confirm';
  title: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}

export interface PromptRequest {
  kind: 'prompt';
  title: string;
  message?: string;
  label?: string;
  defaultValue?: string;
  placeholder?: string;
  confirmLabel?: string;
  /** Text under the field explaining why the value can't be used, or '' when it can. */
  validate?: (value: string) => string;
}

export type DialogRequest = ConfirmRequest | PromptRequest;

export interface QueuedDialog {
  id: number;
  request: DialogRequest;
  resolve: (value: boolean | string | null) => void;
}

// A button on a toast, like "Open" on a pipeline update. Pressing it also dismisses the toast.
export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface Toast {
  id: number;
  message: string;
  tone: 'info' | 'error';
  action?: ToastAction;
}

export interface DialogState {
  dialogs: QueuedDialog[];
  toasts: Toast[];
}

/** A small store with no React in it, so the queue rules can be tested on their own. */
export function createDialogStore(timer: (fn: () => void, ms: number) => unknown = (fn, ms) => setTimeout(fn, ms)) {
  let state: DialogState = { dialogs: [], toasts: [] };
  let nextId = 1;
  const listeners = new Set<() => void>();
  const set = (next: DialogState) => {
    state = next;
    for (const l of listeners) l();
  };

  const open = (request: DialogRequest) => new Promise<boolean | string | null>((resolve) => {
    set({ ...state, dialogs: [...state.dialogs, { id: nextId++, request, resolve }] });
  });

  return {
    get: () => state,
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    },
    confirm: (r: Omit<ConfirmRequest, 'kind'>) => open({ ...r, kind: 'confirm' }) as Promise<boolean>,
    prompt: (r: Omit<PromptRequest, 'kind'>) => open({ ...r, kind: 'prompt' }) as Promise<string | null>,
    /** Answers the dialog on screen. Confirm gets true/false; prompt gets the text, or null when cancelled. */
    answer(id: number, value: boolean | string | null) {
      const d = state.dialogs.find((x) => x.id === id);
      if (!d) return;
      set({ ...state, dialogs: state.dialogs.filter((x) => x.id !== id) });
      d.resolve(d.request.kind === 'confirm' ? value === true : typeof value === 'string' ? value : null);
    },
    toast(message: string, tone: Toast['tone'] = 'info', ms = 5000, action?: ToastAction) {
      const id = nextId++;
      set({ ...state, toasts: [...state.toasts.slice(-2), { id, message, tone, ...(action ? { action } : {}) }] });
      timer(() => set({ ...state, toasts: state.toasts.filter((t) => t.id !== id) }), ms);
    },
    dismissToast(id: number) {
      set({ ...state, toasts: state.toasts.filter((t) => t.id !== id) });
    },
  };
}

// How long "Undo" is offered after deleting something. Shorter than the server keeps it (UNDO_MS).
export const UNDO_SHOWN_MS = 10_000;

export const dialogs = createDialogStore();
export const confirmDialog = dialogs.confirm;
export const promptDialog = dialogs.prompt;
export const toast = dialogs.toast;
