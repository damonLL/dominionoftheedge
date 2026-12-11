import { useEffect, useRef } from "react";

/**
 * Calls `onEscape` when Escape is pressed. The listener is added once and
 * always calls the latest callback. Re-subscribing on every render would be
 * fragile: if another Escape handler updates state first, React can remove
 * this listener partway through the same key press, and the browser then
 * skips it.
 */
export function useEscape(onEscape: () => void): void {
  const latest = useRef(onEscape);
  latest.current = onEscape;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") latest.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
