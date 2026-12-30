import {
  FACTIONS,
  activeFactions,
  describeOrder,
  getSystem,
  type FactionId,
  type FleetId,
  type GameState,
  type Order,
  type StarMap,
} from "../../engine";
import { usePalette } from "../prefs";
import { Emblem } from "./Emblem";
import { FactionMark, HULLS, MARK_NAMES } from "./FactionMark";
import type { Mode } from "./GameScreen";

export function OrdersPanel(props: {
  map: StarMap;
  game: GameState;
  viewer: FactionId;
  commander: string;
  drafts: Record<FleetId, Order>;
  mode: Mode;
  sandbox: boolean;
  sandboxFaction: FactionId;
  onSandboxFaction: (f: FactionId) => void;
  onSelectFleet: (id: FleetId) => void;
  onHold: (id: FleetId) => void;
  onSupport: (id: FleetId) => void;
  onCancel: () => void;
  onClear: (id: FleetId) => void;
  onLock: () => void;
  busy: boolean;
  lockLabel: string;
}) {
  const { map, game, viewer, commander, drafts, mode, sandbox } = props;
  const faction = FACTIONS[viewer];
  const palette = usePalette();
  const fleets = game.fleets.filter((f) => f.faction === viewer);
  const unordered = fleets.filter((f) => !drafts[f.id]).length;
  const selectedId = mode.kind === "idle" ? null : mode.fleet;
  const selected = selectedId ? fleets.find((f) => f.id === selectedId) : undefined;

  const hint = (() => {
    switch (mode.kind) {
      case "idle":
        return fleets.length ? "Select one of your fleets on the map or in the list below." : "You have no fleets left.";
      case "fleet":
        return "Click a highlighted system to move there. Click the fleet's own system to hold. Press S to support another fleet.";
      case "supportTarget":
        return "Choose the fleet you want to support. It can be yours or another faction's.";
      case "supportDest":
        return `Choose where the fleet at ${getSystem(map, mode.target)?.name} is going. Click its own system to support it holding.`;
    }
  })();

  return (
    <div className="orders" style={{ "--c": palette.faction[viewer] } as React.CSSProperties}>
      {sandbox && (
        <div className="tabs" role="tablist" aria-label="Faction to command">
          {activeFactions(game).map((f) => (
            <button
              key={f}
              role="tab"
              aria-selected={f === props.sandboxFaction}
              className={`tab ${f === props.sandboxFaction ? "tab--on" : ""}`}
              style={{ "--c": palette.faction[f] } as React.CSSProperties}
              onClick={() => props.onSandboxFaction(f)}
            >
              <FactionMark faction={f} size={9} /> {FACTIONS[f].short}
            </button>
          ))}
        </div>
      )}

      <header className="orders__head">
        <Emblem faction={viewer} size={54} />
        <div>
          <div className="eyebrow">{sandbox ? "Sandbox command" : commander}</div>
          <h2 className="orders__faction">{faction.name}</h2>
          <div className="orders__motto">{faction.motto}</div>
        </div>
      </header>

      <p className="orders__hint" aria-live="polite">{hint}</p>

      {selected && (
        <div className="orders__tools">
          <button className="btn btn--small" onClick={() => props.onHold(selected.id)}>Hold <kbd>H</kbd></button>
          <button className="btn btn--small" onClick={() => props.onSupport(selected.id)}>Support <kbd>S</kbd></button>
          <button className="btn btn--ghost btn--small" onClick={props.onCancel}>Cancel <kbd>Esc</kbd></button>
        </div>
      )}

      <ul className="fleetlist">
        {fleets.map((f) => {
          const order = drafts[f.id];
          return (
            <li key={f.id} className={`fleetrow ${f.id === selectedId ? "fleetrow--on" : ""}`}>
              <button className="fleetrow__main" onClick={() => props.onSelectFleet(f.id)}>
                <span className="fleetrow__chip">{order ? order.type : "—"}</span>
                <span className="fleetrow__text">
                  {order ? describeOrder(map, f, order) : `${getSystem(map, f.at)?.name}: no orders`}
                </span>
              </button>
              {order && (
                <button className="fleetrow__clear" onClick={() => props.onClear(f.id)} aria-label={`Clear order for ${f.id}`}>
                  ×
                </button>
              )}
            </li>
          );
        })}
      </ul>

      <MapKey factions={game.factions} />

      <footer className="panel__action">
        {unordered > 0 && (
          <p className="orders__note">
            {unordered} {unordered === 1 ? "fleet has" : "fleets have"} no orders and will hold.
          </p>
        )}
        <button className="btn btn--primary btn--wide" onClick={props.onLock} disabled={props.busy}>
          {props.lockLabel}
        </button>
      </footer>
    </div>
  );
}

function MapKey({ factions }: { factions: FactionId[] }) {
  const palette = usePalette();
  return (
    <dl className="mapkey">
      <div className="mapkey__factions">
        <dt className="sr-only">Factions</dt>
        <dd>
          {factions.map((f) => (
            <span key={f} className="mapkey__faction" style={{ "--c": palette.faction[f] } as React.CSSProperties}>
              <svg viewBox="-14 -15 28 28" width="18" height="18" aria-hidden="true">
                <path d={HULLS[f]} fill="var(--c)" stroke="#04060c" strokeWidth="1.5" />
              </svg>
              <FactionMark faction={f} size={11} />
              <span>
                {FACTIONS[f].short} <small>({MARK_NAMES[f]})</small>
              </span>
            </span>
          ))}
        </dd>
      </div>
      <div>
        <dt>
          <svg viewBox="-12 -12 24 24" width="22" height="22" aria-hidden="true">
            <circle r="7" fill="url(#key-planet)" />
            <circle r="10" fill="none" stroke="rgba(239,228,207,.5)" strokeDasharray="1.5 2.5" />
            <defs>
              <radialGradient id="key-planet" cx="35%" cy="30%">
                <stop offset="0" stopColor="#ffd1a1" />
                <stop offset="1" stopColor="#331206" />
              </radialGradient>
            </defs>
          </svg>
        </dt>
        <dd>Supply world. Hold it to claim it; each one supports a fleet.</dd>
      </div>
      <div>
        <dt>
          <svg viewBox="-12 -12 24 24" width="22" height="22" aria-hidden="true">
            <rect x="-5" y="-5" width="10" height="10" transform="rotate(45)" fill="#0a0f1d" stroke="rgba(239,228,207,.5)" />
          </svg>
        </dt>
        <dd>Waypoint. No supply, but it controls the lanes.</dd>
      </div>
      <div>
        <dt>
          <svg viewBox="-12 -12 24 24" width="22" height="22" aria-hidden="true">
            <path d="M0,-6 L1.9,-1.9 L6,0 L1.9,1.9 L0,6 L-1.9,1.9 L-6,0 L-1.9,-1.9 Z" fill="var(--amber)" />
          </svg>
        </dt>
        <dd>Capital. New fleets appear at home worlds, capital first.</dd>
      </div>
      <div>
        <dt>
          <svg viewBox="-12 -12 24 24" width="22" height="22" aria-hidden="true">
            <path d="M0,-9 L7,7 L0,3.5 L-7,7 Z" fill="var(--c)" />
          </svg>
        </dt>
        <dd>Fleet. Strength 1, plus 1 for each support it receives. Each faction's ships have their own shape.</dd>
      </div>
    </dl>
  );
}
