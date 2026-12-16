import { useRef, useState } from "react";
import { deletePlayer, emailChanged, useAccount } from "../account";
import { api } from "../api";
import { useTurnstile } from "../turnstile";
import { useDialog } from "../use-dialog";

/** Chapter 3: your email address for turn reports, and deleting everything the game keeps about you. */
export function AccountDialog(props: { onClose: () => void; onPrivacy: () => void }) {
  const { ref, onKeyDown } = useDialog(props.onClose);
  const account = useAccount();
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const email = account.email;

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const remove = () => run(async () => emailChanged((await api.removeEmail()).email));
  const destroy = () =>
    run(async () => {
      await deletePlayer();
      props.onClose();
    });

  if (!account.player) return null;

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-labelledby="account-title" onClick={props.onClose}>
      <div ref={ref} className="modal panel signup account-dialog" onClick={(e) => e.stopPropagation()} onKeyDown={onKeyDown}>
        <div className="eyebrow">Chapter 3 · Email Service and D1</div>
        <h2 id="account-title" className="modal__title">{account.player.callsign}</h2>

        <section className="account-dialog__section">
          <h3 className="board__h">Turn reports by email</h3>
          {!account.mail ? (
            <p className="signup__text">This server doesn't send email, so turn reports are off.</p>
          ) : email && !editing ? (
            <>
              <p className="signup__text">
                {email.confirmed ? (
                  <>
                    Turn reports for your play-by-mail matches go to <strong>{email.address}</strong>. Reply to one with your orders.
                  </>
                ) : (
                  <>
                    Waiting for you to confirm <strong>{email.address}</strong>. Open the link in the email we sent. It works for 24 hours, and
                    nothing else is sent until you use it.
                  </>
                )}
              </p>
              <div className="account-dialog__row">
                <button className="btn btn--ghost btn--small" onClick={() => setEditing(true)} disabled={busy}>
                  Use a different address
                </button>
                <button className="btn btn--ghost btn--small" onClick={remove} disabled={busy}>
                  Remove address
                </button>
              </div>
            </>
          ) : account.turnstileSiteKey ? (
            <EmailForm
              siteKey={account.turnstileSiteKey}
              onDone={() => setEditing(false)}
              onCancel={email ? () => setEditing(false) : null}
            />
          ) : (
            <p className="signup__text">Adding an address needs Turnstile, which isn't set up on this server.</p>
          )}
        </section>

        <section className="account-dialog__section">
          <h3 className="board__h">Your data</h3>
          {confirmDelete ? (
            <>
              <p className="signup__text signup__warn">
                This deletes your callsign, your sessions, your email address and your results, and takes you off the leaderboard. It can't
                be undone.
              </p>
              <div className="account-dialog__row">
                <button className="btn btn--danger btn--small" onClick={destroy} disabled={busy}>
                  Delete my player
                </button>
                <button className="btn btn--ghost btn--small" onClick={() => setConfirmDelete(false)} disabled={busy}>
                  Keep it
                </button>
              </div>
            </>
          ) : (
            <>
              <p className="signup__text">
                The privacy note lists everything the game keeps about you. You can delete all of it here.
              </p>
              <div className="account-dialog__row">
                <button className="btn btn--ghost btn--small" onClick={props.onPrivacy}>
                  Privacy note
                </button>
                <button className="btn btn--ghost btn--small" onClick={() => setConfirmDelete(true)}>
                  Delete my player…
                </button>
              </div>
            </>
          )}
        </section>

        {error && (
          <p className="setup__error" role="alert">
            {error}
          </p>
        )}
        <div className="signup__actions">
          <button className="btn btn--ghost" onClick={props.onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

/** Its own component so the Turnstile widget is drawn only while the form is showing. */
function EmailForm(props: { siteKey: string; onDone: () => void; onCancel: (() => void) | null }) {
  const input = useRef<HTMLInputElement>(null);
  const { box, token, error: widgetError, reset } = useTurnstile(props.siteKey, "email");
  const [address, setAddress] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const looksRight = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address.trim());
  const ready = looksRight && token !== null && !busy;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready || !token) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.setEmail(address.trim(), token);
      emailChanged(res.email);
      props.onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      reset();
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate>
      <p className="signup__text">
        Add an address to get a turn report after every round of a play-by-mail match, and reply to it with your orders. Only signed-in
        commanders get reports, and other players never see your address.
      </p>
      <div className="field">
        <label htmlFor="account-email" className="field__label">
          Email address
        </label>
        <input
          id="account-email"
          ref={input}
          type="email"
          value={address}
          maxLength={254}
          autoComplete="email"
          spellCheck={false}
          aria-describedby="account-email-hint"
          onChange={(e) => setAddress(e.target.value)}
        />
        <span id="account-email-hint" className="field__hint">
          We'll send a link to confirm it. Nothing else is sent until you use the link.
        </span>
      </div>
      <div className="signup__check">
        <div ref={box} className="signup__widget" />
        {widgetError && (
          <p className="setup__error" role="alert">
            {widgetError}
          </p>
        )}
      </div>
      {error && (
        <p className="setup__error" role="alert">
          {error}
        </p>
      )}
      <div className="account-dialog__row">
        {props.onCancel && (
          <button type="button" className="btn btn--ghost btn--small" onClick={props.onCancel}>
            Cancel
          </button>
        )}
        <button type="submit" className="btn btn--primary btn--small" disabled={!ready}>
          {busy ? "Sending…" : token ? "Send confirmation email" : "Waiting for Turnstile…"}
        </button>
      </div>
    </form>
  );
}
