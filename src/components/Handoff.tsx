import { useEffect, useRef } from "react";
import { FACTIONS, type FactionId } from "../../engine";
import { usePalette } from "../prefs";
import { artUrl } from "../art";
import { Emblem } from "./Emblem";
import { FactionMark } from "./FactionMark";

/** Covers the board between players so nobody sees another commander's orders. */
export function Handoff(props: { faction: FactionId; commander: string; round: number; onReady: () => void }) {
  const { faction, commander, round, onReady } = props;
  const f = FACTIONS[faction];
  const color = usePalette().faction[faction];
  const portrait = artUrl(`commander-${faction}`);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    button.current?.focus();
  }, [faction]);

  return (
    <div className="overlay handoff" style={{ "--c": color } as React.CSSProperties} role="dialog" aria-modal="true" aria-labelledby="handoff-title">
      <div className="handoff__stripes" aria-hidden="true">
        <span />
        <span />
        <span />
      </div>
      <div className="handoff__card">
        <div className="eyebrow">Incoming transmission · Round {String(round).padStart(2, "0")}</div>
        {portrait ? (
          <div className="handoff__portrait">
            <img src={portrait} alt="" />
            <Emblem faction={faction} size={64} className="handoff__badge" />
          </div>
        ) : (
          <Emblem faction={faction} size={128} className="handoff__emblem" />
        )}
        <p className="handoff__pass">Pass the console to</p>
        <h2 id="handoff-title" className="handoff__name">{commander}</h2>
        <p className="handoff__faction">
          <FactionMark faction={faction} size={14} /> {f.name}
        </p>
        <p className="handoff__warn">Other commanders, look away. Orders are secret until the round resolves.</p>
        <button ref={button} className="btn btn--primary" onClick={onReady}>
          I'm {commander}. Show my fleets
        </button>
      </div>
    </div>
  );
}
