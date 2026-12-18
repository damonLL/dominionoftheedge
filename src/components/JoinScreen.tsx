import { useEffect, useRef, useState } from "react";
import { SiteFooter } from "./About";
import { FACTIONS, type FactionId } from "../../engine";
import type { LobbyView } from "../../shared/match";
import { api } from "../api";
import { usePalette } from "../prefs";
import { Emblem } from "./Emblem";
import { FactionMark } from "./FactionMark";
import { deadlineLength } from "./Deadline";

/** Shown when someone opens a /match/CODE link without a seat in this browser. */
export function JoinScreen(props: { code: string; callsign: string | null; onJoined: (token: string) => void; onBack: () => void }) {
  const palette = usePalette();
  const [lobby, setLobby] = useState<LobbyView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pick, setPick] = useState<FactionId | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const loaded = useRef(false);

  useEffect(() => {
    if (loaded.current) return;
    loaded.current = true;
    api.getLobby(props.code).then(
      (res) => {
        setLobby(res.lobby);
        setPick(res.lobby.seats.find((s) => !s.claimed)?.faction ?? null);
      },
      (err: unknown) => setError(err instanceof Error ? err.message : String(err)),
    );
  }, [props.code]);

  const join = async () => {
    if (!pick) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.joinMatch(props.code, { faction: pick, commander: name });
      props.onJoined(res.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  const open = lobby?.seats.filter((s) => !s.claimed) ?? [];

  return (
    <div className="center-screen">
      <div className="panel lobby">
        <div className="eyebrow eyebrow--lit">Incoming transmission</div>
        <h1 className="lobby__code">{props.code}</h1>
        {!lobby && !error && <p className="lobby__text">Looking up the match…</p>}
        {lobby?.tournamentId && <p className="lobby__text">This match has reserved seats. <a href={`/tournaments/${lobby.tournamentId}`}>Open the bracket to play.</a></p>}
        {lobby && !lobby.tournamentId && open.length === 0 && (
          <p className="lobby__text">
            Every seat in this match is taken. If one of them is yours, open the link in the browser you joined from.
          </p>
        )}
        {lobby && open.length > 0 && (
          <>
            <p className="lobby__text">You've been invited to an online match. Pick an open seat and choose your name.</p>
            {lobby.seats.some((s) => s.ai) && (
              <p className="lobby__text">AI commanders hold some of the seats. Matches with AI commanders aren't ranked.</p>
            )}
            {lobby.deadlineMinutes && (
              <p className="lobby__text">
                Played by mail: each round lasts {deadlineLength(lobby.deadlineMinutes)}. Sign up and add an email address to get a turn
                report every round and reply with your orders.
              </p>
            )}
            <ul className="lobby__seats" role="radiogroup" aria-label="Seats">
              {lobby.seats.map((s) => (
                <li key={s.faction}>
                  <button
                    role="radio"
                    aria-checked={pick === s.faction}
                    disabled={s.claimed}
                    className={`lseat lseat--pick ${pick === s.faction ? "lseat--on" : ""} ${s.claimed ? "lseat--taken" : ""}`}
                    style={{ "--c": palette.faction[s.faction] } as React.CSSProperties}
                    onClick={() => setPick(s.faction)}
                  >
                    <Emblem faction={s.faction} size={40} />
                    <span className="lseat__who">
                      <span className="lseat__faction">
                        <FactionMark faction={s.faction} size={10} /> {FACTIONS[s.faction].name}
                      </span>
                      <span className="lseat__name">
                        {s.claimed ? s.commander : FACTIONS[s.faction].motto}
                        {s.ranked && <span className="signed-badge">Ranked</span>}
                        {s.ai && <span className="ai-badge">AI</span>}
                      </span>
                    </span>
                    <span className="lseat__state">{s.ai ? "AI commander" : s.claimed ? "Taken" : pick === s.faction ? "✓ Yours" : "Open"}</span>
                  </button>
                </li>
              ))}
            </ul>
            <label className="lobby__name">
              <span>Your commander name</span>
              <input
                value={name}
                maxLength={24}
                placeholder={props.callsign ? `Leave blank to use your callsign, ${props.callsign}` : "Leave blank for the faction's default"}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <p className="setup__account">
              {props.callsign && lobby.seats.some((s) => s.ai) ? (
                <>
                  Signed in as <strong>{props.callsign}</strong>.
                </>
              ) : props.callsign ? (
                <>
                  Signed in as <strong>{props.callsign}</strong>, so your result will go on the leaderboard.
                </>
              ) : (
                "You're joining as a guest, so this match won't be recorded for you."
              )}
            </p>
          </>
        )}
        {error && <p className="setup__error" role="alert">{error}</p>}
        <footer className="lobby__foot">
          <button className="btn btn--ghost" onClick={props.onBack}>Back</button>
          {open.length > 0 && (
            <button className="btn btn--primary" onClick={join} disabled={!pick || busy}>
              {busy ? "Taking the seat…" : pick ? `Join as ${FACTIONS[pick].short}` : "Pick a seat"}
            </button>
          )}
        </footer>
      </div>
      <SiteFooter />
    </div>
  );
}
