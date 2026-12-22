// Loads Cloudflare Turnstile only when someone opens a form that needs it (sign-up,
// and adding an email address from Chapter 3), and renders it explicitly so React
// decides when the widget appears and goes away.
// https://developers.cloudflare.com/turnstile/get-started/client-side-rendering/

import { useCallback, useEffect, useRef, useState } from "react";

export interface TurnstileOptions {
  sitekey: string;
  /** Echoed back by siteverify, so the Worker can check the token came from this form. */
  action: string;
  theme?: "auto" | "light" | "dark";
  size?: "normal" | "flexible" | "compact";
  callback: (token: string) => void;
  "expired-callback"?: () => void;
  "error-callback"?: (code: string) => boolean | void;
}

export interface Turnstile {
  render(container: HTMLElement, options: TurnstileOptions): string;
  reset(widgetId: string): void;
  remove(widgetId: string): void;
}

declare global {
  interface Window {
    turnstile?: Turnstile;
  }
}

// Load the script from Cloudflare exactly as published. Turnstile updates it often,
// so it must not be bundled, proxied or cached by the site.
const SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
let loading: Promise<Turnstile> | null = null;

export function loadTurnstile(): Promise<Turnstile> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  loading ??= new Promise<Turnstile>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT;
    script.async = true;
    script.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error("Turnstile loaded without its API")));
    script.onerror = () => {
      loading = null;
      script.remove();
      reject(new Error("Couldn't load Turnstile. A content blocker may be stopping challenges.cloudflare.com."));
    };
    document.head.appendChild(script);
  });
  return loading;
}

/** The widget for one form: where to draw it, the token once it has one, and a way to get a fresh one. */
export function useTurnstile(siteKey: string, action: "signup" | "email" | "match") {
  const box = useRef<HTMLDivElement>(null);
  const widget = useRef<{ ts: Turnstile; id: string } | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // #region snippet:client-turnstile
  // Draw the widget when the form opens and remove it when it closes. The action comes
  // back from siteverify, so the Worker can tell this form's tokens from any other's.
  useEffect(() => {
    if (!siteKey) return;
    let cancelled = false;
    loadTurnstile().then(
      (ts) => {
        if (cancelled || !box.current) return;
        const id = ts.render(box.current, {
          sitekey: siteKey,
          action,
          theme: "dark",
          size: "flexible",
          callback: (t) => {
            setToken(t);
            setError(null);
          },
          "expired-callback": () => setToken(null),
          "error-callback": (code) => {
            setToken(null);
            setError(`Turnstile couldn't run (error ${code}). Reload the page and try again.`);
            return true;
          },
        });
        widget.current = { ts, id };
      },
      (err: unknown) => !cancelled && setError(err instanceof Error ? err.message : String(err)),
    );
    return () => {
      cancelled = true;
      if (widget.current) widget.current.ts.remove(widget.current.id);
      widget.current = null;
    };
  }, [siteKey, action]);
  // #endregion

  /** A token can be redeemed once, so any failed attempt needs a fresh one. */
  const reset = useCallback(() => {
    setToken(null);
    if (widget.current) widget.current.ts.reset(widget.current.id);
  }, []);

  return { box, token, error, reset };
}
