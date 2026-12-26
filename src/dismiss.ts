import { useEffect, useRef, type RefObject } from 'react';

/** While `open`, Escape or a press outside `ref` closes it. Escape stops there, so it doesn't also close the panel behind. */
export function useDismiss(ref: RefObject<HTMLElement | null>, open: boolean, close: () => void): void {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      const el = e.target as Element;
      // The button that opened it closes it itself.
      if (!ref.current?.contains(el) && !el.closest('[aria-expanded="true"]')) latest.current();
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      latest.current();
    };
    window.addEventListener('pointerdown', away);
    window.addEventListener('keydown', escape, true);
    return () => {
      window.removeEventListener('pointerdown', away);
      window.removeEventListener('keydown', escape, true);
    };
  }, [open, ref]);
}
