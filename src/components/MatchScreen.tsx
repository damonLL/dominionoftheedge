import { useEffect, useState } from "react";
import { SiteFooter } from "./About";
import { FACTIONS, type StarMap } from "../../engine";
import type { MatchView } from "../../shared/match";
import type { SavedSeat } from "../api";
import { MatchClient, useMatch } from "../match-client";
import { usePalette } from "../prefs";
import { Emblem } from "./Emblem";
import { FactionMark } from "./FactionMark";
import { GameScreen } from "./GameScreen";
import { deadlineLength } from "./Deadline";

type MatchProps = {
  map: StarMap;
  code: string;
  seat: SavedSeat;
  onDisplay: () => void;
  onManual: (chapter: number) => void;
  onLeaderboard: () => void;
  onQuit: () => void;
};

/**
 * Owns the WebSocket for one match. The client is created inside the effect,
 * so every mount gets its own connection and every unmount closes it.
 */
export function MatchScreen(props: MatchProps) {
  const [client, setClient] = useState<MatchClient | null>(null);
  useEffect(() => {
    const c = new MatchClient(props.code, props.seat.token);
    setClient(c);
    return () => c.close();
  }, [props.code, props.seat.token]);

  if (!client) return <Connecting code={props.code} connection="connecting" error={null} onQuit={props.onQuit} />;
  return <ConnectedMatch {...props} client={client} />;
}

function Connecting(props: { code: string; connection: string; error: string | null; onQuit: () => void }) {
  return (
    <div className="center-screen">
      <div className="panel center-card">
        <div className="eyebrow">Match {props.code}</div>
        <h1 className="modal__title">{props.connection === "closed" ? "Couldn't connect" : "Opening a channel to the match…"}</h1>
        <p className="center-card__text">{props.error ?? "Connecting a WebSocket to this match's Durable Object."}</p>
        <button className="btn btn--ghost" onClick={props.onQuit}>Back to the title screen</button>
      </div>
      <SiteFooter />
    </div>
  );
}

/** Shows the lobby until every seat is taken, then the game. */
function ConnectedMatch(props: MatchProps & { client: MatchClient }) {
  const { client } = props;
  const { view, connection, error, map } = useMatch(client);

  if (!view) return <Connecting code={props.code} connection={connection} error={error} onQuit={props.onQuit} />;
  if (view.status === "lobby") return <Lobby view={view} connection={connection} onQuit={props.onQuit} onManual={() => props.onManual(1)} />;

  return (
    <GameScreen
      key={client.code}
      // The match's own copy of the map, from the welcome message. App's copy is only a fallback.
      map={map ?? props.map}
      client={client}
      view={view}
      connection={connection}
      error={error}
      play={props.seat.play}
      onDisplay={props.onDisplay}
      onManual={props.onManual}
      onLeaderboard={props.onLeaderboard}
      onQuit={props.onQuit}
    />
  );
}

function Lobby(props: { view: MatchView; connection: string; onQuit: () => void; onManual: () => void }) {
  const { view } = props;
  const palette = usePalette();
  const [copied, setCopied] = useState(false);
  const link = `${location.origin}/match/${view.code}`;
  const open = view.seats.filter((s) => !s.claimed).length;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="center-screen">
      <div className="panel lobby">
        <div className="eyebrow eyebrow--lit">Online match · waiting for commanders</div>
        <h1 className="lobby__code" aria-label={`Join code ${view.code.split("").join(" ")}`}>{view.code}</h1>
        <p className="lobby__text">
          Send this link to the other {open === 1 ? "commander" : `${open} commanders`}. The match starts as soon as every seat is taken.
          {view.expiresAt && ` This lobby closes on ${new Date(view.expiresAt).toLocaleString()} if seats are still open.`}
        </p>
        {view.deadline && (
          <p className="lobby__text">
            Each round lasts {deadlineLength(view.deadline.minutes)}, starting when the last seat is taken. Signed-in commanders with an
            email address get a turn report every round.
          </p>
        )}
        <div className="lobby__share">
          <input className="lobby__link" value={link} readOnly onFocus={(e) => e.currentTarget.select()} aria-label="Join link" />
          <button className="btn btn--primary" onClick={copy}>{copied ? "✓ Copied" : "Copy link"}</button>
        </div>

        <ul className="lobby__seats">
          {view.seats.map((s) => (
            <li key={s.faction} className={`lseat ${s.claimed ? "lseat--taken" : ""}`} style={{ "--c": palette.faction[s.faction] } as React.CSSProperties}>
              <Emblem faction={s.faction} size={40} />
              <span className="lseat__who">
                <span className="lseat__faction">
                  <FactionMark faction={s.faction} size={10} /> {FACTIONS[s.faction].name}
                  {view.you.includes(s.faction) && <span className="lseat__you"> (you)</span>}
                </span>
                <span className="lseat__name">
                  {s.claimed ? s.commander : "Open seat"}
                  {s.ranked && <span className="signed-badge" title="Signed in: this seat's result goes on the leaderboard">Ranked</span>}
                  {s.ai && <span className="ai-badge" title="An AI commander holds this seat">AI</span>}
                </span>
              </span>
              <span className="lseat__state">
                {s.ai ? (
                  "Ready"
                ) : (
                  <>
                    <span aria-hidden="true">{s.claimed ? (s.connected ? "●" : "○") : "…"}</span>{" "}
                    {s.claimed ? (s.connected ? "Connected" : "Away") : "Waiting"}
                  </>
                )}
              </span>
            </li>
          ))}
        </ul>

        <p className="lobby__tip">
          {view.seats.some((s) => s.ai)
            ? "AI commanders hold some seats, so this match isn't ranked. Each one is an Agent that starts planning when the match does."
            : "Ranked seats belong to signed-in players, and their results go on the leaderboard."}{" "}
          Testing on your own? Open the link in a private window and take the other seat. Two browsers, two WebSockets, one Durable
          Object.
        </p>
        <footer className="lobby__foot">
          <button className="btn btn--ghost" onClick={props.onQuit}>Leave</button>
          <button className="btn btn--ghost" onClick={props.onManual}>How this works</button>
          <span className="lobby__conn" aria-live="polite">{props.connection === "open" ? "● Live" : "○ Reconnecting…"}</span>
        </footer>
      </div>
      <SiteFooter />
    </div>
  );
}
