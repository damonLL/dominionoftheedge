// Loads Cloudflare Turnstile only when someone opens the sign-up form, and renders
// it explicitly so React decides when the widget appears and goes away.
// https://developers.cloudflare.com/turnstile/get-started/client-side-rendering/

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
