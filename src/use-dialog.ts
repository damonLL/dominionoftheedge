import { useEffect, useRef } from "react";
import { useEscape } from "./use-escape";

const FOCUSABLE = "button:not([disabled]), a[href], input:not([disabled]), iframe, [tabindex]:not([tabindex='-1'])";

/**
 * Modal behaviour for a dialog: focus moves in when it opens and back to
 * whatever opened it when it closes, Tab stays inside, and Escape closes it.
 * Spread the returned props onto the dialog element.
 */
export function useDialog(onClose: () => void, initialFocus?: React.RefObject<HTMLElement | null>) {
  const ref = useRef<HTMLDivElement>(null);
  useEscape(onClose);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const first = initialFocus?.current ?? ref.current?.querySelector<HTMLElement>(FOCUSABLE);
    first?.focus({ preventScroll: true });
    return () => opener?.focus?.({ preventScroll: true });
    // Only on open and close.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== "Tab" || !ref.current) return;
    const items = ref.current.querySelectorAll<HTMLElement>(FOCUSABLE);
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last?.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first?.focus();
    }
  };

  return { ref, onKeyDown };
}
