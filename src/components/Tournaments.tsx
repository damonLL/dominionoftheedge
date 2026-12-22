import { useEffect, useRef, useState } from "react";
import type { Fixture, Tournament, TournamentList } from "../../shared/tournament";
import { useAccount } from "../account";
import { api, replayUrl } from "../api";
import { artUrl } from "../art";
import { deadlineLength } from "./Deadline";
import { SignalLog } from "./SignalLog";

export function Tournaments(props: {
  id?: string;
  onSelect: (id?: string) => void;
  onPlay: (code: string, token: string) => void;
  onHome: () => void;
  onSignUp: (() => void) | null;
}) {
  const { id } = props;
  const { player } = useAccount();
  const [list, setList] = useState<TournamentList["tournaments"]>();
  const [cup, setCup] = useState<Tournament>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const signal = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (busy || log) return;
    let stopped = false;
    let timer: number;
    async function load() {
      try {
        if (id) {
          const { tournament } = await api.tournament(id);
          if (stopped) return;
          setCup(tournament);
          if (!tournament.champion && !tournament.cancelled) timer = window.setTimeout(load, tournament.games.length ? 10000 : 5000);
        } else {
          const { tournaments } = await api.tournaments();
          if (!stopped) setList(tournaments);
        }
      } catch (err) {
        if (!stopped) setError(err instanceof Error ? err.message : String(err));
      }
    }
    void load();
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [id, player?.id, refresh, busy, log]);

  async function enter(game?: Fixture) {
    if (!cup || busy) return;
    setBusy(true);
    setError("");
    try {
      if (game) {
        const faction = game.solar === cup.yourSeed ? "solar" : "cobalt";
        const { token } = await api.joinMatch(game.code, { faction, commander: "" });
        props.onPlay(game.code, token);
      } else {
        setCup((await api.tournament(cup.id, true)).tournament);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  const full = cup && cup.entrants.length === cup.size;
  const action = () => { setError(""); setRefresh((n) => n + 1); };
  return (
    <main className="cups">
      <div className="cups__sheet">
        <nav>
          <button className="btn btn--ghost btn--small" onClick={() => id ? props.onSelect() : props.onHome()}>{id ? "All tournaments" : "Title screen"}</button>
          <button className="btn btn--ghost btn--small" onClick={action}>Refresh</button>
          <button ref={signal} className="btn btn--ghost btn--small" onClick={() => setLog(true)}>Signal log</button>
        </nav>
        <header>
          <img src={artUrl("patch-05-citadel")} alt="" />
          <div><div className="eyebrow eyebrow--lit">05 / Citadel · Single elimination</div>
            <h1>{cup?.name ?? "Tournaments"}</h1>
            {cup ? <p>{cup.entrants.length} of {cup.size} seats filled · {cup.maxRounds} rounds per match · {deadlineLength(cup.deadlineMinutes)} per round</p>
              : <p>Enter with your callsign or follow a bracket as a spectator.</p>}
          </div>
        </header>
        {error && <p role="alert">{error}</p>}
        {!error && !list && !cup && <p role="status">Checking the tournament register...</p>}
        {list && <>
          {!list.length && <p>No tournaments yet. An organiser can open registration below.</p>}
          {list.map((t) => <button key={t.id} className="cups__row" onClick={() => props.onSelect(t.id)}>
            <strong>{t.name}</strong><span>{t.cancelled ? "Cancelled" : t.champion ? "Complete" : t.entered === t.size ? "In play" : `${t.entered} / ${t.size} entered`}</span>
          </button>)}
          <p><a href="/api/organiser">Organiser sign-in</a></p>
        </>}
        {cup?.cancelled && <p role="status">The organiser cancelled this tournament before play started.</p>}
        {cup && !cup.cancelled && <>
          <p>The clock starts when the field fills. Seeds follow entry order. On a draw, the lower seed number advances.</p>
          {cup.champion ? <h2 className="cups__champion">Champion: {cup.entrants[cup.champion - 1]}</h2> :
            <div className="cups__actions">
              {cup.yourSeed ? <strong>You're seed {cup.yourSeed}</strong> : !full && (player ?
                <button className="btn btn--primary" disabled={busy} onClick={() => void enter()}>Enter as {player.callsign}</button> :
                props.onSignUp && <button className="btn btn--primary" onClick={props.onSignUp}>Sign up to enter</button>)}
              <span role="status">{!full ? "Registration open" : !cup.games.length ? "Starting matches..." : "In play"}</span>
              {full && !cup.games.length && cup.yourSeed && <button className="btn btn--ghost btn--small" disabled={busy} onClick={() => void enter()}>Retry start</button>}
            </div>}
          {!cup.games.length ? <ol className="cups__field">{Array.from({ length: cup.size }, (_, i) =>
            <li key={i}><small>#{i + 1}</small> {cup.entrants[i] ?? "Open seat"}</li>)}</ol> :
            <div className="cups__stages">{["Quarterfinals", "Semifinals", "Final"].slice(-Math.log2(cup.size)).map((title, i) => {
              const games = cup.games.filter((g) => g.stage === i + 1);
              return <section key={title}><h2 className="eyebrow">{title}</h2>
                {!games.length && <p>Awaiting results</p>}
                {games.map((g) => <article key={g.code}>
                  <small>{g.code} · {g.winner ? g.draw ? "Draw / seed decides" : "Complete" : "Playing"}</small>
                  {[g.solar, g.cobalt].map((s) => <div key={s} className={s === g.winner ? "cups__winner" : ""}>
                    <small>#{s}</small> {cup.entrants[s - 1]}{cup.yourSeed === s && " (you)"}{s === g.winner && " · advanced"}
                  </div>)}
                  {!g.winner && (cup.yourSeed === g.solar || cup.yourSeed === g.cobalt) &&
                    <button className="btn btn--primary btn--small" disabled={busy} onClick={() => void enter(g)}>Play match</button>}
                  {g.winner && <a href={replayUrl(g.code)} download>Download replay</a>}
                </article>)}
              </section>;
            })}</div>}
        </>}
      </div>
      {log && <SignalLog initial={null} origin={() => signal.current?.getBoundingClientRect() ?? null} onClose={() => setLog(false)} />}
    </main>
  );
}
