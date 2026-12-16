import { useRef, useState } from "react";
import { signedIn } from "../account";
import { api } from "../api";
import { useTurnstile } from "../turnstile";
import { useDialog } from "../use-dialog";

// The same rule the Worker applies in worker/players.ts. Checking here only saves a round trip.
const CALLSIGN = /^[A-Za-z0-9](?:[A-Za-z0-9 _-]*[A-Za-z0-9])?$/;
const tidy = (raw: string) => raw.replace(/\s+/g, " ").trim();

function callsignProblem(raw: string): string | null {
  const c = tidy(raw);
  if (c.length > 20) return "That's longer than 20 characters.";
  if (c.length >= 3 && !CALLSIGN.test(c)) return "Use letters, digits, spaces, dashes and underscores, starting and ending with a letter or digit.";
  return null;
}

export function SignUpDialog(props: { siteKey: string; onClose: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const { ref, onKeyDown } = useDialog(props.onClose, input);
  const { box, token, error: widgetError, reset } = useTurnstile(props.siteKey, "signup");
  const [callsign, setCallsign] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);


  const problem = callsignProblem(callsign);
  const ready = tidy(callsign).length >= 3 && !problem && token !== null && !busy;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready || !token) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.signUp({ callsign: tidy(callsign), turnstile: token });
      signedIn(res.player);
      props.onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      reset();
      setBusy(false);
    }
  };

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-labelledby="signup-title" onClick={props.onClose}>
      <div ref={ref} className="modal panel signup" onClick={(e) => e.stopPropagation()} onKeyDown={onKeyDown}>
        <div className="eyebrow">Chapter 2 · D1 and Turnstile</div>
        <h2 id="signup-title" className="modal__title">Choose a callsign</h2>
        <p className="signup__text">
          Your callsign goes on the leaderboard, and every online match you finish while signed in is recorded under it.
        </p>
        <form onSubmit={submit} noValidate>
          <div className="field">
            <label htmlFor="signup-callsign" className="field__label">
              Callsign
            </label>
            <input
              id="signup-callsign"
              ref={input}
              value={callsign}
              maxLength={24}
              autoComplete="nickname"
              spellCheck={false}
              aria-invalid={problem ? true : undefined}
              aria-describedby="signup-hint"
              onChange={(e) => setCallsign(e.target.value)}
            />
            <span id="signup-hint" className={`field__hint ${problem ? "field__hint--bad" : ""}`}>
              {problem ?? "3 to 20 letters, digits, spaces, dashes or underscores."}
            </span>
          </div>

          <div className="signup__check">
            <div ref={box} className="signup__widget" />
            <p className="signup__small">
              Turnstile checks that you're a person, usually without a puzzle. The Worker then asks Turnstile whether the
              check was real before it creates anything.
            </p>
            {widgetError && (
              <p className="setup__error" role="alert">
                {widgetError}
              </p>
            )}
          </div>

          <p className="signup__small signup__warn">
            There's no password. This browser keeps you signed in for a year with a cookie. If you sign out or clear your
            cookies, you can't sign back in as this callsign.
          </p>

          {error && (
            <p className="setup__error" role="alert">
              {error}
            </p>
          )}

          <div className="signup__actions">
            <button type="button" className="btn btn--ghost" onClick={props.onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn--primary" disabled={!ready}>
              {busy ? "Checking with Turnstile…" : token ? "Sign up" : "Waiting for Turnstile…"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
