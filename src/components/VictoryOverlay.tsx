import { FACTIONS, supplyCounts, type GameState } from "../../engine";
import { artUrl } from "../art";
import { usePalette } from "../prefs";
import { Emblem } from "./Emblem";
import { FactionMark } from "./FactionMark";
import { SiteFooter } from "./About";

export function VictoryOverlay(props: {
  tournamentId?: string;
  game: GameState;
  /** Online matches only: how many seats were held by signed-in players. */
  ranked: number | null;
  /** Chapter 4: seats AI commanders held from the start, which make a match unranked. */
  aiSeats: number;
  /** Chapter 3: where to download this match's replay from R2, once it's archived. */
  replay: string | null;
  onLeaderboard: () => void;
  onNewGame: () => void;
  onClose: () => void;
}) {
  const { game, ranked, onNewGame, onClose } = props;
  const winners = game.winners ?? [];
  const solo = winners.length === 1 ? winners[0]! : null;
  const counts = supplyCounts(game);
  const palette = usePalette();
  const art = artUrl(solo ? `victory-${solo}` : "draw");
  const color = solo ? palette.faction[solo] : "var(--amber)";

  return (
    <div
      className="overlay victory"
      style={{ "--c": color, backgroundImage: art ? `url(${art})` : undefined } as React.CSSProperties}
      role="dialog"
      aria-modal="true"
      aria-labelledby="victory-title"
    >
      <div className="victory__card">
        <div className="eyebrow">Campaign complete · {game.round} rounds</div>
        {solo && <Emblem faction={solo} size={140} />}
        <h2 id="victory-title" className="victory__title">{solo ? "Victory" : winners.length ? "Draw" : "No survivors"}</h2>
        <p className="victory__who">
          {solo ? `The ${FACTIONS[solo].name} controls the Edge.` : winners.map((w) => FACTIONS[w].short).join(" · ")}
        </p>
        <ul className="victory__table">
          {[...game.factions]
            .sort((a, b) => counts[b] - counts[a])
            .map((f) => (
              <li key={f} style={{ "--c": palette.faction[f] } as React.CSSProperties}>
                <span>
                  <FactionMark faction={f} size={11} /> {FACTIONS[f].name}
                  {winners.includes(f) && " ★"}
                </span>
                <span>{counts[f]} worlds</span>
              </li>
            ))}
        </ul>
        <div className="victory__actions">
          <button className="btn btn--primary" onClick={onNewGame}>{props.tournamentId ? "Back to bracket" : "New campaign"}</button>
          <button className="btn btn--ghost" onClick={onClose}>Review the map</button>
          {ranked !== null && <button className="btn btn--ghost" onClick={props.onLeaderboard}>Leaderboard</button>}
          {props.replay && (
            <a className="btn btn--ghost" href={props.replay} download>
              Download replay
            </a>
          )}
        </div>
        {ranked !== null && (
          <p className="victory__record">
            {props.aiSeats > 0
              ? "AI commanders played in this match, so it wasn't ranked: nobody can climb the leaderboard by beating them."
              : ranked > 0
                ? `The match's Durable Object recorded this result in D1 for ${ranked === 1 ? "the signed-in commander" : `${ranked} signed-in commanders`} and published the new leaderboard to Workers KV.`
                : "Nobody in this match was signed in, so it wasn't recorded."}
          </p>
        )}
        {props.replay && (
          <p className="victory__record">The match's Durable Object archived a replay of every round to R2. Anyone with this match code can download it.</p>
        )}
        <p className="victory__credit">Every round was adjudicated by a Cloudflare Worker.</p>
        <SiteFooter />
      </div>
    </div>
  );
}
