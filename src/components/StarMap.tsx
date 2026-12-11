import { useMemo, type CSSProperties, type KeyboardEvent } from "react";
import {
  FACTIONS,
  type FactionId,
  type Fleet,
  type FleetId,
  type GameState,
  type Order,
  type OrderResult,
  type RoundReport,
  type StarMap as StarMapData,
  type StarSystem,
  type SystemId,
} from "../../engine";
import { PLANET_OF, PLANET_PALETTE, artUrl, seededRandom, type PlanetType } from "../art";
import { usePalette, type Palette } from "../prefs";
import { HULLS, MarkPath } from "./FactionMark";

export interface StarMapProps {
  map: StarMapData;
  state: GameState;
  /** The faction whose turn it is, or null when nobody is giving orders. */
  viewer: FactionId | null;
  /** Draft orders to draw while players are giving orders. */
  orders: Order[];
  /** When set, the map shows the outcome of the last round. */
  report: RoundReport | null;
  /** State before the last round, used to place destroyed fleets. */
  previous: GameState | null;
  highlights: ReadonlySet<SystemId>;
  selectedFleet: FleetId | null;
  onSystemClick: (id: SystemId) => void;
}

const FLEET_OFFSET = 36;

function radiusOf(s: StarSystem): number {
  if (s.kind === "nexus") return 24;
  if (s.kind === "waypoint") return 7;
  return s.capital ? 19 : 15;
}

export function StarMap(props: StarMapProps) {
  const { map, state, viewer, orders, report, previous, highlights, selectedFleet, onSystemClick } = props;
  const systems = useMemo(() => new Map(map.systems.map((s) => [s.id, s])), [map]);
  const stars = useStarfield(map.width, map.height);
  const palette = usePalette();
  const colorOf = (f: FactionId) => palette.faction[f];
  const backdrop = artUrl("01-map-backdrop");

  const selected = selectedFleet ? state.fleets.find((f) => f.id === selectedFleet) : undefined;
  const fleetPos = (at: SystemId) => {
    const s = systems.get(at)!;
    return { x: s.x, y: s.y - FLEET_OFFSET };
  };

  // What to draw as arrows: draft orders during play, resolved orders during a report.
  const drawn: { order: Order; from: SystemId; faction: FactionId; result?: OrderResult }[] = report
    ? report.orders.map((r) => ({ order: r.order, from: r.from, faction: r.faction, result: r }))
    : orders.flatMap((o) => {
        const fleet = state.fleets.find((f) => f.id === o.fleet);
        return fleet ? [{ order: o, from: fleet.at, faction: fleet.faction }] : [];
      });

  const bounces = new Map<FleetId, { to: SystemId }>();
  const captures = new Set<SystemId>();
  const ghosts: Fleet[] = [];
  const builtIds = new Set<FleetId>();
  if (report) {
    for (const e of report.events) {
      if (e.type === "bounce") bounces.set(e.fleet, { to: e.to });
      if (e.type === "capture") captures.add(e.system);
      if (e.type === "build") builtIds.add(e.fleet);
      if (e.type === "destroyed") ghosts.push({ id: e.fleet, faction: e.faction, at: e.at });
    }
  }
  const prevPos = new Map(previous?.fleets.map((f) => [f.id, f.at]));

  const headingOf = (fleet: Fleet): number => {
    if (report) {
      const from = prevPos.get(fleet.id);
      const bounce = bounces.get(fleet.id);
      if (bounce) return angle(systems.get(fleet.at)!, systems.get(bounce.to)!);
      if (from && from !== fleet.at) return angle(systems.get(from)!, systems.get(fleet.at)!);
      return 0;
    }
    const o = orders.find((x) => x.fleet === fleet.id);
    if (o?.type === "move") return angle(systems.get(fleet.at)!, systems.get(o.to)!);
    return 0;
  };

  const viewerColor = viewer ? colorOf(viewer) : "#ffb547";

  return (
    <svg
      className={`starmap ${report ? "starmap--report" : ""}`}
      viewBox={`0 0 ${map.width} ${map.height}`}
      style={{ "--viewer": viewerColor } as CSSProperties}
      role="group"
      aria-label={`Star map: ${map.name}`}
    >
      <MapDefs palette={palette} />

      {/* Backdrop: painted art if available, otherwise procedural nebulae. */}
      <g className="layer-backdrop" aria-hidden="true">
        <rect width={map.width} height={map.height} fill="#04060c" />
        {backdrop ? (
          <image href={backdrop} width={map.width} height={map.height} preserveAspectRatio="xMidYMid slice" opacity="0.85" />
        ) : (
          <>
            <circle cx={map.width * 0.1} cy={map.height * 0.15} r={map.height * 0.55} fill="url(#neb-solar)" />
            <circle cx={map.width * 0.9} cy={map.height * 0.15} r={map.height * 0.55} fill="url(#neb-cobalt)" />
            <circle cx={map.width * 0.1} cy={map.height * 0.85} r={map.height * 0.55} fill="url(#neb-viridian)" />
            <circle cx={map.width * 0.9} cy={map.height * 0.85} r={map.height * 0.55} fill="url(#neb-ultraviolet)" />
            <circle cx={map.width / 2} cy={map.height / 2} r={map.height * 0.36} fill="url(#neb-core)" />
          </>
        )}
        <g className="range-rings">
          {[0.17, 0.34, 0.52, 0.72].map((k) => (
            <circle key={k} cx={map.width / 2} cy={map.height / 2} r={map.height * k} />
          ))}
          <line x1={0} y1={map.height / 2} x2={map.width} y2={map.height / 2} />
          <line x1={map.width / 2} y1={0} x2={map.width / 2} y2={map.height} />
        </g>
        <g className="stars">
          {stars.map((s, i) => (
            <circle
              key={i}
              cx={s.x}
              cy={s.y}
              r={s.r}
              opacity={s.o}
              className={s.twinkle ? "twinkle" : undefined}
              style={s.twinkle ? { animationDelay: `${s.delay}s` } : undefined}
            />
          ))}
        </g>
      </g>

      {/* Territory glow under owned worlds. */}
      <g className="layer-territory" aria-hidden="true">
        {map.systems.map((s) => {
          const owner = state.owners[s.id];
          return owner ? <circle key={s.id} cx={s.x} cy={s.y} r={70} fill={`url(#terr-${owner})`} /> : null;
        })}
      </g>

      <g className="layer-lanes" aria-hidden="true">
        {map.lanes.map(([a, b]) => {
          const sa = systems.get(a)!;
          const sb = systems.get(b)!;
          const hot =
            !!selected && ((selected.at === a && highlights.has(b)) || (selected.at === b && highlights.has(a)));
          return (
            <g key={`${a}-${b}`} className={`lane ${hot ? "lane--hot" : ""}`}>
              <line x1={sa.x} y1={sa.y} x2={sb.x} y2={sb.y} />
              {hot && <line className="lane__flow" x1={sa.x} y1={sa.y} x2={sb.x} y2={sb.y} />}
            </g>
          );
        })}
      </g>

      <g className="layer-systems">
        {map.systems.map((s) => (
          <SystemNode
            key={s.id}
            system={s}
            owner={state.owners[s.id] ?? null}
            ownerColor={state.owners[s.id] ? colorOf(state.owners[s.id]!) : undefined}
            fleet={state.fleets.find((f) => f.at === s.id)}
            targeted={highlights.has(s.id)}
            captured={captures.has(s.id)}
            interactive={highlights.has(s.id) || state.fleets.some((f) => f.at === s.id && f.faction === viewer)}
            onClick={() => onSystemClick(s.id)}
          />
        ))}
      </g>

      <g className="layer-orders" aria-hidden="true">
        {drawn.map(({ order, from, faction, result }) => (
          <OrderGlyph
            key={`${order.fleet}-${order.type}`}
            order={order}
            from={from}
            color={colorOf(faction)}
            faction={faction}
            result={result}
            systems={systems}
          />
        ))}
      </g>

      <g className="layer-fleets">
        {ghosts.map((g) => {
          const p = fleetPos(g.at);
          return (
            <g key={`ghost-${g.id}`} className="fleet fleet--ghost" style={{ transform: `translate(${p.x}px, ${p.y}px)`, color: colorOf(g.faction) }}>
              <g className="fleet__bob">
                <ShipGlyph faction={g.faction} />
              </g>
              <circle className="blast" r="10" />
              <circle className="blast blast--ring" r="10" />
            </g>
          );
        })}
        {state.fleets.map((f) => {
          const p = fleetPos(f.at);
          const bounce = bounces.get(f.id);
          let bob: CSSProperties | undefined;
          if (bounce) {
            const a = systems.get(f.at)!;
            const b = systems.get(bounce.to)!;
            bob = { "--bx": `${(b.x - a.x) * 0.38}px`, "--by": `${(b.y - a.y) * 0.38}px` } as CSSProperties;
          }
          const classes = [
            "fleet",
            f.faction === viewer ? "fleet--mine" : "",
            f.id === selectedFleet ? "fleet--selected" : "",
            builtIds.has(f.id) ? "fleet--new" : "",
          ].join(" ");
          return (
            <g key={f.id} className={classes} style={{ transform: `translate(${p.x}px, ${p.y}px)`, color: colorOf(f.faction) }}>
              {f.id === selectedFleet && <circle className="fleet__select" r="20" />}
              <g className={`fleet__bob ${bounce ? "fleet__bob--bounce" : ""}`} style={bob}>
                <g className="fleet__rot" style={{ transform: `rotate(${headingOf(f)}deg)` }}>
                  <ShipGlyph faction={f.faction} />
                </g>
              </g>
            </g>
          );
        })}
      </g>
    </svg>
  );
}

/** Each faction flies a different silhouette and carries its mark, so fleets never rely on colour alone. */
function ShipGlyph({ faction }: { faction: FactionId }) {
  return (
    <>
      <circle className="ship__engine" cy="9" r="6" />
      <path className="ship__hull" d={HULLS[faction]} />
      <MarkPath faction={faction} size={3.4} y={-1} className="ship__deck" />
    </>
  );
}

function SystemNode(props: {
  system: StarSystem;
  owner: FactionId | null;
  ownerColor: string | undefined;
  fleet: Fleet | undefined;
  targeted: boolean;
  captured: boolean;
  interactive: boolean;
  onClick: () => void;
}) {
  const { system: s, owner, ownerColor, fleet, targeted, captured, interactive, onClick } = props;
  const r = radiusOf(s);
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onClick();
    }
  };
  const held = s.supply ? (owner ? `held by ${FACTIONS[owner].name}` : "neutral supply world") : "waypoint, no supply";
  const status = fleet ? `${held}, ${FACTIONS[fleet.faction].short} fleet here` : held;

  return (
    <g
      className={`sys sys--${s.kind} ${targeted ? "is-target" : ""} ${captured ? "sys--captured" : ""} ${owner ? "sys--owned" : ""}`}
      transform={`translate(${s.x} ${s.y})`}
      style={{ "--owner": ownerColor ?? "rgba(239,228,207,.5)" } as CSSProperties}
      onClick={onClick}
      onKeyDown={interactive ? onKey : undefined}
      tabIndex={interactive ? 0 : undefined}
      role={interactive ? "button" : undefined}
      aria-label={`${s.name}, ${status}`}
    >
      <title>{`${s.name} · ${status}`}</title>
      <circle className="sys__hit" r={Math.max(r + 16, 30)} />
      {targeted && <circle className="sys__target" r={r + 13} />}
      {s.kind === "world" && <Planet system={s} r={r} />}
      {s.kind === "waypoint" && (
        <g className="buoy">
          <rect x={-6} y={-6} width={12} height={12} transform="rotate(45)" />
          <circle r={2} />
        </g>
      )}
      {s.kind === "nexus" && <Nexus r={r} />}
      {captured && <circle className="sys__flash" r={r + 6} />}
      {owner && s.kind !== "waypoint" && (
        <g className="sys__badge" transform={`translate(${-r - 9} ${-r + 3})`}>
          <circle r="7.5" />
          <MarkPath faction={owner} size={4.6} />
        </g>
      )}
      {s.capital && <path className="sys__capital" d="M0,-5 L1.6,-1.6 L5,0 L1.6,1.6 L0,5 L-1.6,1.6 L-5,0 L-1.6,-1.6 Z" transform={`translate(${r + 9} ${-r + 3})`} />}
      <text className={`sys__label ${s.supply ? "" : "sys__label--minor"}`} y={r + (s.kind === "waypoint" ? 18 : 24)}>
        {s.name}
      </text>
    </g>
  );
}

function Planet({ system, r }: { system: StarSystem; r: number }) {
  const type: PlanetType = PLANET_OF[system.id] ?? "barren";
  const painted = artUrl(`planet-${type}`);
  return (
    <g className="planet">
      <circle className="planet__orbit" r={r + 7} />
      {painted ? (
        <image href={painted} x={-r * 1.14} y={-r * 1.14} width={r * 2.28} height={r * 2.28} clipPath="url(#clip-disc)" />
      ) : (
        <>
          <circle r={r} fill={`url(#pg-${type})`} />
          {type === "gas" && <circle r={r} fill="url(#bands)" />}
          <circle r={r} fill="url(#pshade)" />
        </>
      )}
      <circle className="planet__atmo" r={r + 1.5} />
    </g>
  );
}

function Nexus({ r }: { r: number }) {
  const painted = artUrl("nexus-edge");
  return (
    <g className="nexus">
      <circle className="nexus__halo" r={r * 2.6} fill="url(#nexus-glow)" />
      {painted ? (
        <image href={painted} x={-r * 1.6} y={-r * 1.6} width={r * 3.2} height={r * 3.2} className="nexus__art" />
      ) : (
        <>
          <circle className="nexus__ring nexus__ring--a" r={r + 10} />
          <circle className="nexus__ring nexus__ring--b" r={r + 18} />
          <circle r={r} fill="url(#nexus-core)" />
          <circle r={r * 0.42} fill="#04060c" />
        </>
      )}
      <circle className="planet__atmo" r={r + 2} />
    </g>
  );
}

function OrderGlyph(props: {
  order: Order;
  from: SystemId;
  color: string;
  faction: FactionId;
  result?: OrderResult;
  systems: Map<SystemId, StarSystem>;
}) {
  const { order, from, color, faction, result, systems } = props;
  const a = systems.get(from)!;
  const start = { x: a.x, y: a.y - FLEET_OFFSET };
  const outcome = result ? `order--${result.outcome}` : "order--draft";
  const style = { "--c": color } as CSSProperties;

  if (order.type === "hold") {
    return (
      <g className={`order order--hold ${outcome}`} style={style} transform={`translate(${start.x} ${start.y})`}>
        <polygon points={hexagon(19)} />
      </g>
    );
  }
  if (order.type === "move") {
    const b = systems.get(order.to)!;
    const c = curve(start, b, 14, radiusOf(b) + 8);
    return (
      <g className={`order order--move ${outcome}`} style={style}>
        <path d={c.d} className="order__shadow" />
        <path d={c.d} markerEnd={`url(#arrow-${result?.outcome === "bounced" ? "fail" : faction})`} />
        {result?.outcome === "bounced" && <Cross at={c.mid} />}
        {result && <StrengthTag at={c.mid} value={result.strength} />}
      </g>
    );
  }
  // Support: aim at the middle of the supported move, or at the supported fleet.
  const target = systems.get(order.target)!;
  let aim: { x: number; y: number };
  let ring: React.ReactNode = null;
  if (order.to !== undefined) {
    const dest = systems.get(order.to)!;
    aim = curve({ x: target.x, y: target.y - FLEET_OFFSET }, dest, 14, radiusOf(dest) + 8).mid;
  } else {
    aim = { x: target.x, y: target.y - FLEET_OFFSET };
    ring = <circle className="order__shield" cx={aim.x} cy={aim.y} r={22} />;
  }
  const c = curve(start, aim, 14, order.to !== undefined ? 6 : 24, 0.18);
  return (
    <g className={`order order--support ${outcome}`} style={style}>
      <path d={c.d} />
      <circle className="order__node" cx={aim.x} cy={aim.y} r={4} />
      {ring}
      {(result?.outcome === "cut" || result?.outcome === "unmatched") && <Cross at={c.mid} />}
    </g>
  );
}

function Cross({ at }: { at: { x: number; y: number } }) {
  return (
    <g className="order__cross" transform={`translate(${at.x} ${at.y})`}>
      <circle r="9" />
      <path d="M-4,-4 L4,4 M4,-4 L-4,4" />
    </g>
  );
}

function StrengthTag({ at, value }: { at: { x: number; y: number }; value: number }) {
  if (value <= 1) return null;
  return (
    <g className="order__strength" transform={`translate(${at.x + 12} ${at.y - 12})`}>
      <rect x="-10" y="-8" width="20" height="16" rx="2" />
      <text y="4">{value}</text>
    </g>
  );
}

function MapDefs({ palette }: { palette: Palette }) {
  return (
    <defs>
      {Object.entries(PLANET_PALETTE).map(([type, [light, mid, dark]]) => (
        <radialGradient key={type} id={`pg-${type}`} cx="35%" cy="30%" r="80%">
          <stop offset="0%" stopColor={light} />
          <stop offset="45%" stopColor={mid} />
          <stop offset="100%" stopColor={dark} />
        </radialGradient>
      ))}
      <radialGradient id="pshade" cx="28%" cy="24%" r="95%">
        <stop offset="45%" stopColor="#000" stopOpacity="0" />
        <stop offset="100%" stopColor="#000" stopOpacity="0.75" />
      </radialGradient>
      <pattern id="bands" patternUnits="objectBoundingBox" width="1" height="0.2">
        <rect width="40" height="2" y="0" fill="#3e220f" opacity="0.35" />
      </pattern>
      <clipPath id="clip-disc" clipPathUnits="objectBoundingBox">
        <circle cx="0.5" cy="0.5" r="0.44" />
      </clipPath>
      {Object.values(FACTIONS).map((faction) => ({ id: faction.id, color: palette.faction[faction.id] })).map((f) => (
        <g key={f.id}>
          <radialGradient id={`neb-${f.id}`}>
            <stop offset="0%" stopColor={f.color} stopOpacity="0.16" />
            <stop offset="60%" stopColor={f.color} stopOpacity="0.05" />
            <stop offset="100%" stopColor={f.color} stopOpacity="0" />
          </radialGradient>
          <radialGradient id={`terr-${f.id}`}>
            <stop offset="0%" stopColor={f.color} stopOpacity="0.28" />
            <stop offset="100%" stopColor={f.color} stopOpacity="0" />
          </radialGradient>
          <marker id={`arrow-${f.id}`} viewBox="0 0 10 10" refX="7" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0,0 L10,5 L0,10 L3,5 Z" fill={f.color} />
          </marker>
        </g>
      ))}
      <marker id="arrow-fail" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
        <path d="M0,0 L10,5 L0,10 L3,5 Z" fill={palette.danger} />
      </marker>
      <radialGradient id="neb-core">
        <stop offset="0%" stopColor="#ffb547" stopOpacity="0.14" />
        <stop offset="100%" stopColor="#ffb547" stopOpacity="0" />
      </radialGradient>
      <radialGradient id="nexus-core" cx="50%" cy="50%" r="50%">
        <stop offset="40%" stopColor="#04060c" />
        <stop offset="62%" stopColor="#ff8a2b" />
        <stop offset="82%" stopColor="#ffd27a" />
        <stop offset="100%" stopColor="#ff8a2b" stopOpacity="0.4" />
      </radialGradient>
      <radialGradient id="nexus-glow">
        <stop offset="0%" stopColor="#ff8a2b" stopOpacity="0.4" />
        <stop offset="100%" stopColor="#ff8a2b" stopOpacity="0" />
      </radialGradient>
    </defs>
  );
}

function useStarfield(width: number, height: number) {
  return useMemo(() => {
    const rand = seededRandom(1977);
    return Array.from({ length: 260 }, () => ({
      x: rand() * width,
      y: rand() * height,
      r: 0.4 + rand() * rand() * 1.6,
      o: 0.25 + rand() * 0.65,
      twinkle: rand() < 0.14,
      delay: rand() * 6,
    }));
  }, [width, height]);
}

function angle(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI + 90;
}

function hexagon(r: number): string {
  return Array.from({ length: 6 }, (_, i) => {
    const t = (Math.PI / 3) * i + Math.PI / 6;
    return `${(Math.cos(t) * r).toFixed(1)},${(Math.sin(t) * r).toFixed(1)}`;
  }).join(" ");
}

/** A gently curved path from a to b, trimmed at both ends. */
function curve(a: { x: number; y: number }, b: { x: number; y: number }, padStart: number, padEnd: number, bend = 0.1) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const s = { x: a.x + ux * padStart, y: a.y + uy * padStart };
  const e = { x: b.x - ux * padEnd, y: b.y - uy * padEnd };
  const off = len * bend;
  const c = { x: (s.x + e.x) / 2 - uy * off, y: (s.y + e.y) / 2 + ux * off };
  const mid = { x: 0.25 * s.x + 0.5 * c.x + 0.25 * e.x, y: 0.25 * s.y + 0.5 * c.y + 0.25 * e.y };
  return { d: `M${s.x.toFixed(1)},${s.y.toFixed(1)} Q${c.x.toFixed(1)},${c.y.toFixed(1)} ${e.x.toFixed(1)},${e.y.toFixed(1)}`, mid };
}
