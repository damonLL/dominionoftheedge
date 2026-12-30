import { FACTIONS, getSystem, type FactionId, type GameEvent, type RoundReport, type StarMap } from "../../engine";
import type { ResolveCause } from "../../shared/match";
import { usePalette } from "../prefs";
import { FactionMark } from "./FactionMark";

// Each tone has an icon as well as a colour, so the report reads the same for everyone.
const TONE_ICON: Record<string, { icon: string; label: string }> = {
  bad: { icon: "✕", label: "Loss" },
  warn: { icon: "!", label: "Setback" },
  good: { icon: "✓", label: "Gain" },
  "": { icon: "→", label: "Movement" },
};

const CAUSE_NOTE: Record<ResolveCause, string> = {
  orders: "All orders are now revealed on the map.",
  // Chapter 3
  deadline: "The deadline passed, so the round resolved with the orders that were in. Fleets without orders held.",
  email: "The last orders arrived by email. All orders are now revealed on the map.",
  // Chapter 4
  ai: "The last orders came from an AI commander. All orders are now revealed on the map.",
};

export function ReportPanel(props: { map: StarMap; report: RoundReport; cause: ResolveCause | null; finished: boolean; onNext: () => void }) {
  const { map, report, finished, onNext } = props;
  const palette = usePalette();
  const name = (id: string) => getSystem(map, id)?.name ?? id;
  const short = (f: FactionId) => FACTIONS[f].short;
  const nice = (reason: string) => reason.replace(/\b(solar|cobalt|viridian|ultraviolet)\b/g, (f) => short(f as FactionId));

  const lines: { faction: FactionId | null; text: string; tone: string }[] = [];
  const push = (e: GameEvent) => {
    switch (e.type) {
      case "destroyed":
        return lines.push({ faction: e.faction, tone: "bad", text: `${short(e.faction)} fleet at ${name(e.at)} destroyed by ${short(e.by)}.` });
      case "bounce":
        return lines.push({ faction: e.faction, tone: "warn", text: `${short(e.faction)} move ${name(e.from)} → ${name(e.to)} failed: ${nice(e.reason)}.` });
      case "move":
        return lines.push({ faction: e.faction, tone: "", text: `${short(e.faction)} fleet jumped ${name(e.from)} → ${name(e.to)}.` });
      case "capture":
        return lines.push({
          faction: e.faction,
          tone: "good",
          text: `${short(e.faction)} took ${name(e.system)}${e.previous ? ` from ${short(e.previous)}` : ""}.`,
        });
      case "build":
        return lines.push({ faction: e.faction, tone: "good", text: `${short(e.faction)} commissioned a fleet at ${name(e.at)}.` });
      case "disband":
        return lines.push({ faction: e.faction, tone: "warn", text: `${short(e.faction)} ran short of supply and disbanded the fleet at ${name(e.at)}.` });
      case "eliminated":
        return lines.push({ faction: e.faction, tone: "bad", text: `The ${FACTIONS[e.faction].name} has been eliminated.` });
      case "victory":
        return lines.push({
          faction: e.winners.length === 1 ? e.winners[0]! : null,
          tone: "good",
          text: e.winners.length === 1 ? `${FACTIONS[e.winners[0]!].name} wins: ${e.reason}.` : `Draw between ${e.winners.map(short).join(", ")}: ${e.reason}.`,
        });
    }
  };

  // Most dramatic first.
  const order: GameEvent["type"][] = ["victory", "eliminated", "destroyed", "bounce", "move", "capture", "build", "disband"];
  [...report.events].sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type)).forEach(push);

  const supportNotes = report.orders
    .filter((o) => o.outcome === "cut" || o.outcome === "unmatched" || o.outcome === "invalid")
    .map((o) => ({
      faction: o.faction,
      tone: "warn",
      text:
        o.outcome === "invalid"
          ? `${short(o.faction)} order at ${name(o.from)} was illegal (${o.note}); the fleet held.`
          : `${short(o.faction)} support from ${name(o.from)} ${o.outcome === "cut" ? "was cut" : "didn't match the order it backed"}.`,
    }));

  const all = [...lines, ...supportNotes];

  return (
    <div className="report">
      <div className="eyebrow">After-action report</div>
      <h2 className="report__title">Round {String(report.round).padStart(2, "0")}</h2>
      <p className="report__sub">{CAUSE_NOTE[props.cause ?? "orders"]}</p>
      <ul className="report__list">
        {all.length === 0 && <li className="report__line">Every fleet held position. A quiet round on the Rim.</li>}
        {all.map((l, i) => {
          const tone = TONE_ICON[l.tone] ?? TONE_ICON[""]!;
          return (
            <li
              key={i}
              className={`report__line report__line--${l.tone || "move"}`}
              style={{ "--c": l.faction ? palette.faction[l.faction] : "var(--amber)", animationDelay: `${i * 40}ms` } as React.CSSProperties}
            >
              <span className="report__icon" aria-hidden="true">{tone.icon}</span>
              <span className="sr-only">{tone.label}: </span>
              {l.faction && <FactionMark faction={l.faction} size={10} className="report__mark" />}
              <span>{l.text}</span>
            </li>
          );
        })}
      </ul>
      <footer className="panel__action">
        <button className="btn btn--primary btn--wide" onClick={onNext}>
          {finished ? "See the result" : `Begin round ${String(report.round + 1).padStart(2, "0")}`}
        </button>
      </footer>
    </div>
  );
}
