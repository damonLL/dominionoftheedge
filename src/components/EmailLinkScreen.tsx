import { useState } from "react";
import { emailChanged, loadAccount } from "../account";
import { api } from "../api";
import { SiteFooter } from "./About";

/**
 * Chapter 3: where the links in emails lead. Nothing happens until the button is
 * pressed, because some mail apps open every link in an email to scan it, and a
 * link that acted on its own would confirm or unsubscribe without anyone asking.
 */
export function EmailLinkScreen(props: { kind: "confirm" | "stop"; token: string; onDone: () => void; onPrivacy: () => void }) {
  const [state, setState] = useState<"ready" | "busy" | "done">("ready");
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const confirm = props.kind === "confirm";

  const go = async () => {
    setState("busy");
    setError(null);
    try {
      if (confirm) {
        const res = await api.confirmEmail(props.token);
        setResult(`Turn reports will go to ${res.address}. Reply to one with your orders before its deadline.`);
      } else {
        await api.unsubscribe(props.token);
        emailChanged(null);
        setResult("Your address is deleted, and the game won't email you again. You can add an address again from Account on the title screen.");
      }
      setState("done");
      void loadAccount();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setState("ready");
    }
  };

  return (
    <div className="center-screen">
      <div className="panel center-card">
        <div className="eyebrow">Chapter 3 · Email Service and D1</div>
        <h1 className="modal__title">
          {state === "done" ? (confirm ? "Address confirmed" : "No more email") : confirm ? "Confirm your email address" : "Stop emails from the game"}
        </h1>
        <p className="center-card__text">
          {result ??
            (confirm
              ? "Confirm that turn reports for your play-by-mail matches can be sent to the address this link was sent to."
              : "This deletes your email address from the game. Turn reports stop, and nothing else is sent.")}
        </p>
        {error && (
          <p className="setup__error" role="alert">
            {error}
          </p>
        )}
        <div className="account-dialog__row account-dialog__row--center">
          {state !== "done" && (
            <button className="btn btn--primary" onClick={go} disabled={state === "busy"}>
              {state === "busy" ? "One moment…" : confirm ? "Confirm address" : "Delete my address"}
            </button>
          )}
          <button className="btn btn--ghost" onClick={props.onDone}>
            {state === "done" ? "Go to the game" : "Cancel"}
          </button>
          <button className="btn btn--ghost" onClick={props.onPrivacy}>
            Privacy note
          </button>
        </div>
      </div>
      <SiteFooter />
    </div>
  );
}
