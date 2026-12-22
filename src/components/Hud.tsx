import { FACTIONS, supplyCounts, type FactionId, type GameState } from "../../engine";
import type { Deadline, SeatView } from "../../shared/match";
import { usePalette } from "../prefs";
import { Emblem } from "./Emblem";
import { FactionMark } from "./FactionMark";
import { CHAPTERS } from "../chapters";
import { DeadlineClock } from "./Deadline";

const CURRENT = CHAPTERS.find((c) => c.status === "current") ?? CHAPTERS[0]!;

export function Hud(props: {
  game: GameState;
  viewer: FactionId | null;
  showTrace: boolean;
  onToggleTrace: () => void;
  onRules: () => void;
  onDisplay: () => void;
  onManual: () => void;
  onQuit: () => void;
  /** Who is connected, who has sealed orders, and (Chapter 4) which seats AI commanders hold. */
  seats: SeatView[] | null;
  /** Online matches show everyone's presence; local ones only the AI commanders'. */
  online: boolean;
  matchCode: string | null;
  /** Chapter 3: the round deadline, if this match has one. */
  deadline: Deadline | null;
}) {
  const { game, viewer, showTrace, onToggleTrace, onRules, onDisplay, onManual, onQuit } = props;
  const seatOf = (f: FactionId) => props.seats?.find((s) => s.faction === f);
  const presence = (f: FactionId) => {
    const s = seatOf(f);
    if (!s) return null;
    // Chapter 4: an AI commander is never "online"; it's thinking until its orders are in.
    if (s.ai || s.standIn) return s.locked ? { icon: "✓", text: "sealed" } : { icon: "…", text: "thinking" };
    if (!props.online) return null;
    return s.locked ? { icon: "✓", text: "sealed" } : s.connected ? { icon: "●", text: "online" } : { icon: "○", text: "away" };
  };
  const ranked = (f: FactionId) => Boolean(seatOf(f)?.ranked);
  const aiBadge = (f: FactionId) => {
    const seat = seatOf(f);
    if (!seat?.ai && !seat?.standIn) return null;
    const source = seat.lastPlanner === "rules" ? "Rules" : seat.lastPlanner === "ai" ? "Workers AI" : "AI";
    return seat.standIn ? `${source} stand-in` : source;
  };
  const counts = supplyCounts(game);
  const palette = usePalette();

  return (
    <header className="hud">
      <div className="hud__brand">
        <span className="hud__logo" aria-hidden="true" />
        <div>
          <div className="hud__title">
            Dominion of the Edge <span className="notice__tag hud__tag">Unofficial</span>
          </div>
          <div className="hud__sub">
            Chapter {CURRENT.n} · {CURRENT.title}
            {props.matchCode && <span className="hud__code">· Match {props.matchCode}</span>}
          </div>
        </div>
      </div>

      <div className="hud__round">
        <span className="hud__label">Round</span>
        <span className="hud__value">{String(game.round).padStart(2, "0")}</span>
        <span className="hud__of">/ {String(game.maxRounds).padStart(2, "0")}</span>
        {game.status === "active" && <DeadlineClock deadline={props.deadline} />}
      </div>

      <ol className="standings" aria-label="Supply worlds held by each faction">
        {game.factions.map((f) => {
          const out = game.eliminated.includes(f);
          const p = out ? null : presence(f);
          return (
            <li
              key={f}
              className={`standing ${f === viewer ? "standing--active" : ""} ${out ? "standing--out" : ""}`}
              style={{ "--c": palette.faction[f] } as React.CSSProperties}
              aria-label={`${FACTIONS[f].name}: ${counts[f]} of ${game.victoryThreshold} worlds${out ? ", eliminated" : ""}${f === viewer ? ", giving orders" : ""}${aiBadge(f) ? `, ${aiBadge(f)} commander` : ""}${p ? `, ${p.text}` : ""}${ranked(f) ? ", ranked" : ""}`}
            >
              <Emblem faction={f} size={26} />
              <div className="standing__body">
                <div className="standing__name">
                  <span>
                    <FactionMark faction={f} size={10} /> {FACTIONS[f].short}
                    {p && (
                      <span className={`standing__presence standing__presence--${p.text}`} aria-hidden="true" title={p.text}>
                        {p.icon}
                      </span>
                    )}
                    {ranked(f) && (
                      <span className="signed-badge standing__rec" aria-hidden="true" title="Signed in: this seat's result goes on the leaderboard">
                        Ranked
                      </span>
                    )}
                    {aiBadge(f) && (
                      <span
                        className="ai-badge standing__rec"
                        aria-hidden="true"
                        title={seatOf(f)?.lastPlanner ? `Latest orders: ${aiBadge(f)}` : "An AI commander is planning"}
                      >
                        {aiBadge(f)}
                      </span>
                    )}
                  </span>
                  <span className="standing__count">
                    {counts[f]}
                    <small>/{game.victoryThreshold}</small>
                  </span>
                </div>
                <div className="pips" aria-hidden="true">
                  {Array.from({ length: game.victoryThreshold }, (_, i) => (
                    <span key={i} className={i < counts[f] ? "pip pip--on" : "pip"} />
                  ))}
                </div>
              </div>
            </li>
          );
        })}
      </ol>

      <nav className="hud__actions">
        <button className="btn btn--ghost btn--small" onClick={onRules}>Rules</button>
        <button className="btn btn--ghost btn--small" onClick={onManual}>Manual</button>
        <button className="btn btn--ghost btn--small" onClick={onDisplay}>Display</button>
        <button className={`btn btn--small ${showTrace ? "btn--lit" : "btn--ghost"}`} onClick={onToggleTrace} aria-pressed={showTrace}>
          Under the hood
        </button>
        <button className="btn btn--ghost btn--small" onClick={onQuit}>Exit</button>
      </nav>
    </header>
  );
}
