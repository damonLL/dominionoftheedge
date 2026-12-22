import { useEffect, useRef, useState } from "react";
import { signOut, useAccount } from "../account";
import { artUrl } from "../art";
import { CHAPTERS, STATUS_LABEL, serviceNames } from "../chapters";
import { usePalette } from "../prefs";
import { GitHubLink, UnofficialNotice } from "./About";

export function TitleScreen(props: {
  onStart: () => void;
  onTournaments: () => void;
  onRules: () => void;
  onDisplay: () => void;
  onManual: (chapter: number) => void;
  /** Null when sign-up is off on this server. */
  onSignUp: (() => void) | null;
  onLeaderboard: () => void;
  /** Chapter 3: email address and deleting your player. */
  onAccount: () => void;
  ready: boolean;
}) {
  const art = artUrl("00-style-anchor");
  return (
    <div className={`title ${art ? "title--art" : ""}`} style={art ? ({ "--title-art": `url(${art})` } as React.CSSProperties) : undefined}>
      {!art && <TitleScene />}
      {!art && <div className="title__veil" aria-hidden="true" />}

      <GitHubLink variant="card" />

      <section className="title__content">
        <div className="eyebrow eyebrow--lit">An unofficial field guide to the Cloudflare developer platform</div>
        <h1 className="title__logo">
          <span className="title__word">Dominion</span>
          <span className="title__of">
            <span className="title__stripes" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            of the Edge
          </span>
        </h1>
        <p className="title__pitch">
          Four factions. Secret orders. One contested nexus. Every move you make runs on Cloudflare, and the game shows
          you exactly how.
        </p>
        <div className="title__actions">
          <button className="btn btn--primary btn--large" onClick={props.onStart} disabled={!props.ready}>
            {props.ready ? "Begin campaign" : "Contacting the Worker…"}
          </button>
          <button className="btn btn--ghost btn--large" onClick={props.onTournaments}>Tournaments</button>
          <button className="btn btn--ghost btn--large" onClick={props.onRules}>Rules briefing</button>
          <button className="btn btn--ghost btn--large" onClick={props.onDisplay}>Display</button>
        </div>
        <AccountBar onSignUp={props.onSignUp} onLeaderboard={props.onLeaderboard} onAccount={props.onAccount} />
        <UnofficialNotice />
      </section>

      <nav className="title__manual" aria-labelledby="title-manual-label">
        <div id="title-manual-label" className="title__manual-label">
          Field manual <span>Pick a chapter to see what each service does</span>
        </div>
        <ol className="title__chapters">
          {CHAPTERS.map((c) => (
            <li key={c.n}>
              <button
                className={`chip chip--${c.status}`}
                onClick={() => props.onManual(c.n)}
                aria-label={`Chapter ${c.n}, ${c.title}: ${serviceNames(c)}. ${STATUS_LABEL[c.status].text}.`}
              >
                <span className="chip__n">{String(c.n).padStart(2, "0")}</span>
                <span>{c.n === 6 ? c.title : serviceNames(c)}</span>
                {c.status === "current" && <span className="chip__tag">Playable</span>}
              </button>
            </li>
          ))}
        </ol>
      </nav>
    </div>
  );
}

/** Chapter 2: who you're playing as, the leaderboard and signing up or out. */
function AccountBar(props: { onSignUp: (() => void) | null; onLeaderboard: () => void; onAccount: () => void }) {
  const account = useAccount();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const callsign = account.player?.callsign;

  // Keep keyboard focus on something sensible as the bar changes under it: the safe answer when the
  // question appears, then back to whatever button replaced it.
  const stayButton = useRef<HTMLButtonElement>(null);
  const signOutButton = useRef<HTMLButtonElement>(null);
  const signUpButton = useRef<HTMLButtonElement>(null);
  const asked = useRef(false);
  useEffect(() => {
    if (confirming) stayButton.current?.focus();
    else if (asked.current) (signOutButton.current ?? signUpButton.current)?.focus();
    asked.current = confirming;
  }, [confirming, callsign]);

  const leave = async () => {
    setError(null);
    try {
      await signOut();
      setConfirming(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  if (account.status === "loading") return <div className="account account--quiet">Checking for a session…</div>;

  return (
    <div className="account" aria-live="polite">
      {callsign && confirming ? (
        <>
          <span className="account__who">
            There's no password, so you can't sign back in as <strong>{callsign}</strong>. Sign out anyway?
          </span>
          <span className="account__actions" onKeyDown={(e) => e.key === "Escape" && setConfirming(false)}>
            <button className="btn btn--small btn--danger" onClick={leave}>Sign out</button>
            <button ref={stayButton} className="btn btn--ghost btn--small" onClick={() => setConfirming(false)}>
              Stay signed in
            </button>
          </span>
        </>
      ) : callsign ? (
        <>
          <span className="account__who">
            Signed in as <strong>{callsign}</strong>
          </span>
          <button className="btn btn--ghost btn--small" onClick={props.onLeaderboard}>Leaderboard</button>
          <button className="btn btn--ghost btn--small" onClick={props.onAccount}>Account</button>
          <button ref={signOutButton} className="btn btn--ghost btn--small" onClick={() => setConfirming(true)}>
            Sign out
          </button>
        </>
      ) : (
        <>
          <span className="account__who">
            {account.status === "offline" ? "Couldn't check for a session. Playing as a guest" : "Playing as a guest"}
          </span>
          {props.onSignUp && (
            <button ref={signUpButton} className="btn btn--small btn--lit" onClick={props.onSignUp}>
              Sign up
            </button>
          )}
          <button className="btn btn--ghost btn--small" onClick={props.onLeaderboard}>Leaderboard</button>
        </>
      )}
      {error && <span className="account__error" role="alert">{error}</span>}
    </div>
  );
}

/** Procedural title art, used when the painted key art isn't available. */
function TitleScene() {
  const { faction: c } = usePalette();
  return (
    <div className="scene" aria-hidden="true">
      <div className="scene__stars" />
      <div className="scene__bands">
        <span />
        <span />
        <span />
        <span />
      </div>
      <div className="scene__rift">
        <span className="scene__ring scene__ring--1" />
        <span className="scene__ring scene__ring--2" />
        <span className="scene__ring scene__ring--3" />
        <span className="scene__core" />
      </div>
      <div className="scene__planet" />
      <div className="scene__fleets">
        <i style={{ "--c": c.solar, "--x": "-30vw", "--y": "-10vh", "--r": "105deg" } as React.CSSProperties} />
        <i style={{ "--c": c.cobalt, "--x": "15vw", "--y": "-16vh", "--r": "235deg" } as React.CSSProperties} />
        <i style={{ "--c": c.viridian, "--x": "-22vw", "--y": "28vh", "--r": "55deg" } as React.CSSProperties} />
        <i style={{ "--c": c.ultraviolet, "--x": "16vw", "--y": "30vh", "--r": "-30deg" } as React.CSSProperties} />
      </div>
    </div>
  );
}
