import { useCallback, useEffect, useMemo, useState } from "react";
import {
  FACTIONS,
  activeFactions,
  fleetAt,
  moveTargets,
  supportDestinations,
  supportTargets,
  type FactionId,
  type FleetId,
  type GameState,
  type Order,
  type RoundReport,
  type StarMap as StarMapData,
  type Submissions,
  type SystemId,
} from "../../engine";
import type { MatchView, ResolveCause } from "../../shared/match";
import type { Connection, MatchClient } from "../match-client";
import type { PlayMode } from "./SetupScreen";
import { usePalette } from "../prefs";
import { StarMap } from "./StarMap";
import { Hud } from "./Hud";
import { OrdersPanel } from "./OrdersPanel";
import { ReportPanel } from "./ReportPanel";
import { TracePanel } from "./TracePanel";
import { Handoff } from "./Handoff";
import { VictoryOverlay } from "./VictoryOverlay";
import { RulesModal } from "./RulesModal";
import { FactionMark } from "./FactionMark";
import { replayUrl } from "../api";
import { localTime } from "./Deadline";
import { CommsPanel } from "./CommsPanel";

export type Mode =
  | { kind: "idle" }
  | { kind: "fleet"; fleet: FleetId }
  | { kind: "supportTarget"; fleet: FleetId }
  | { kind: "supportDest"; fleet: FleetId; target: SystemId };

/**
 * handoff:   pass and play, waiting for the next commander to take the device
 * orders:    giving orders
 * waiting:   online, my orders are sealed and others are still deciding
 * resolving: the last orders were sent; waiting for the Durable Object's result
 * report:    showing what happened
 */
type Phase = "handoff" | "orders" | "waiting" | "resolving" | "report";
type Drafts = Partial<Record<FactionId, Record<FleetId, Order>>>;

const isLocked = (view: MatchView, f: FactionId) => view.seats.find((s) => s.faction === f)?.locked ?? false;
const unlockedSeats = (view: MatchView) => activeFactions(view.state).filter((f) => view.you.includes(f) && !isLocked(view, f));

function initialPhase(view: MatchView, play: PlayMode): Phase {
  if (play === "sandbox") return "orders";
  if (play === "online") return isLocked(view, view.you[0]!) ? "waiting" : "orders";
  return "handoff";
}

/** Orders already sealed on the server, so a reload shows them again. */
function draftsFrom(orders: Submissions): Drafts {
  const drafts: Drafts = {};
  for (const [f, list] of Object.entries(orders) as [FactionId, Order[]][]) {
    drafts[f] = Object.fromEntries(list.map((o) => [o.fleet, o]));
  }
  return drafts;
}

export function GameScreen(props: {
  map: StarMapData;
  client: MatchClient;
  view: MatchView;
  connection: Connection;
  error: string | null;
  play: PlayMode;
  onDisplay: () => void;
  onManual: (chapter: number) => void;
  onLeaderboard: () => void;
  onQuit: () => void;
}) {
  const { map, client, view, play, onDisplay, onManual, onQuit } = props;
  const sandbox = play === "sandbox";
  const online = play === "online";
  // The real game lives in the Durable Object. This is the latest copy it sent us.
  const game: GameState = view.state;
  const [resolution, setResolution] = useState<{ report: RoundReport; previous: GameState } | null>(null);
  const [cause, setCause] = useState<ResolveCause | null>(null);
  const [phase, setPhase] = useState<Phase>(() => initialPhase(view, play));
  const [seatFaction, setSeatFaction] = useState<FactionId | null>(() => unlockedSeats(view)[0] ?? null);
  const [sandboxFaction, setSandboxFaction] = useState<FactionId>(view.state.factions[0]!);
  const [drafts, setDrafts] = useState<Drafts>(() => draftsFrom(view.yourOrders));
  const [mode, setMode] = useState<Mode>({ kind: "idle" });
  // On narrow screens the panel overlays the map, so start with it closed there.
  const [showTrace, setShowTrace] = useState(() => window.innerWidth > 1280);
  const [showRules, setShowRules] = useState(false);
  const [showVictory, setShowVictory] = useState(view.status === "finished");
  const [dismissed, setDismissed] = useState<string | null>(null);
  const report = phase === "report" ? resolution?.report ?? null : null;
  const previous = phase === "report" ? resolution?.previous ?? null : null;

  // The Durable Object tells every seat at the same moment when a round resolves.
  useEffect(
    () =>
      client.onResolved((v, why) => {
        setResolution(v.last);
        setCause(why);
        setDrafts({});
        setMode({ kind: "idle" });
        setPhase("report");
        if (v.state.status === "finished") window.setTimeout(() => setShowVictory(true), 2600);
      }),
    [client],
  );

  // If the server refused our orders, go back to editing them.
  useEffect(() => {
    if (props.error) setPhase((p) => (p === "resolving" || p === "waiting" ? "orders" : p));
  }, [props.error]);

  const viewer: FactionId | null =
    phase === "orders" || phase === "waiting"
      ? sandbox
        ? sandboxFaction
        : online
          ? view.you[0] ?? null
          : seatFaction
      : null;
  const myDrafts = viewer ? drafts[viewer] ?? {} : {};

  const visibleOrders: Order[] = sandbox
    ? Object.values(drafts).flatMap((d) => Object.values(d ?? {}))
    : Object.values(myDrafts);

  const fleetById = (id: FleetId) => game.fleets.find((f) => f.id === id);

  const highlights = useMemo(() => {
    const set = new Set<SystemId>();
    if (phase !== "orders") return set;
    if (mode.kind === "fleet") {
      const f = fleetById(mode.fleet);
      if (f) moveTargets(map, f).forEach((s) => set.add(s));
    } else if (mode.kind === "supportTarget") {
      const f = fleetById(mode.fleet);
      if (f) supportTargets(map, game, f).forEach((s) => set.add(s));
    } else if (mode.kind === "supportDest") {
      const f = fleetById(mode.fleet);
      if (f) supportDestinations(map, f, mode.target).forEach((s) => set.add(s));
    }
    return set;
  }, [mode, game, map, phase]);

  const setOrder = useCallback(
    (order: Order) => {
      if (!viewer) return;
      setDrafts((d) => ({ ...d, [viewer]: { ...(d[viewer] ?? {}), [order.fleet]: order } }));
      setMode({ kind: "idle" });
    },
    [viewer],
  );

  const clearOrder = (fleet: FleetId) => {
    if (!viewer) return;
    setDrafts((d) => {
      const mine = { ...(d[viewer] ?? {}) };
      delete mine[fleet];
      return { ...d, [viewer]: mine };
    });
  };

  const onSystemClick = (sys: SystemId) => {
    if (phase !== "orders" || !viewer) return;
    const here = fleetAt(game, sys);
    const mineHere = here && here.faction === viewer ? here : undefined;

    switch (mode.kind) {
      case "idle":
        if (mineHere) setMode({ kind: "fleet", fleet: mineHere.id });
        return;
      case "fleet": {
        const f = fleetById(mode.fleet)!;
        if (sys === f.at) return setOrder({ type: "hold", fleet: f.id });
        if (highlights.has(sys)) return setOrder({ type: "move", fleet: f.id, to: sys });
        return setMode(mineHere ? { kind: "fleet", fleet: mineHere.id } : { kind: "idle" });
      }
      case "supportTarget":
        if (highlights.has(sys)) return setMode({ kind: "supportDest", fleet: mode.fleet, target: sys });
        return setMode({ kind: "fleet", fleet: mode.fleet });
      case "supportDest":
        if (highlights.has(sys)) {
          return setOrder({
            type: "support",
            fleet: mode.fleet,
            target: mode.target,
            to: sys === mode.target ? undefined : sys,
          });
        }
        return setMode({ kind: "supportTarget", fleet: mode.fleet });
    }
  };

  // Keyboard shortcuts: Esc cancels, H holds, S starts a support order.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
      // Keep the same object when already idle, so Escape doesn't re-render the screen under an open dialog.
      if (e.key === "Escape") setMode((m) => (m.kind === "idle" ? m : { kind: "idle" }));
      if (mode.kind === "fleet" && (e.key === "h" || e.key === "H")) setOrder({ type: "hold", fleet: mode.fleet });
      if (mode.kind === "fleet" && (e.key === "s" || e.key === "S")) setMode({ kind: "supportTarget", fleet: mode.fleet });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mode, setOrder]);

  const ordersFor = (f: FactionId) => Object.values(drafts[f] ?? {});

  const lockOrders = () => {
    setMode({ kind: "idle" });
    setDismissed(props.error);
    if (sandbox) {
      // One device, every faction: seal them all at once.
      client.lock(Object.fromEntries(activeFactions(game).map((f) => [f, ordersFor(f)])));
      return setPhase("resolving");
    }
    if (!viewer) return;
    client.lock({ [viewer]: ordersFor(viewer) });
    if (online) return setPhase("waiting");
    // Pass and play: hand the device to the next commander, or wait for the result.
    const remaining = unlockedSeats(view).filter((f) => f !== viewer);
    if (remaining.length === 0) return setPhase("resolving");
    setSeatFaction(remaining[0]!);
    setPhase("handoff");
  };

  const changeOrders = () => {
    if (viewer) client.unlock(viewer);
    setPhase("orders");
  };

  const nextRound = () => {
    setResolution(null);
    if (game.status === "finished") return setShowVictory(true);
    if (play === "hotseat") {
      setSeatFaction(unlockedSeats(view)[0] ?? null);
      return setPhase("handoff");
    }
    setPhase("orders");
  };

  const commanderOf = (f: FactionId) => view.seats.find((s) => s.faction === f)?.commander || "Commander";
  // Chapter 4: AI commanders, and the comms channel they read.
  const aiPresent = view.seats.some((s) => s.ai || s.standIn);
  const aiThinking = view.seats.some((s) => (s.ai || s.standIn) && !s.locked && !game.eliminated.includes(s.faction));
  const showComms = !sandbox && (online || aiPresent);
  const speaker: FactionId | null = online ? (view.you.find((f) => !game.eliminated.includes(f)) ?? null) : phase === "orders" ? viewer : null;
  const standingIn = online && viewer ? Boolean(view.seats.find((s) => s.faction === viewer)?.standIn) : false;
  const handoffFaction = seatFaction;
  const error = props.error && props.error !== dismissed ? props.error : null;
  const busy = phase === "resolving";
  const lockLabel = sandbox
    ? "Resolve round"
    : online
      ? "Seal orders"
      : unlockedSeats(view).filter((f) => f !== viewer).length === 0
        ? "Lock orders and resolve"
        : "Lock orders and pass";

  return (
    <div className={`game ${showTrace ? "" : "game--no-trace"}`}>
      <Hud
        game={game}
        viewer={viewer}
        showTrace={showTrace}
        onToggleTrace={() => setShowTrace((v) => !v)}
        onRules={() => setShowRules(true)}
        onDisplay={onDisplay}
        onManual={() => onManual(1)}
        onQuit={onQuit}
        seats={online || aiPresent ? view.seats : null}
        online={online}
        matchCode={online ? view.code : null}
        deadline={online ? view.deadline : null}
      />

      <aside className={`game__left panel ${showComms ? "game__left--comms" : ""}`}>
        {phase === "report" && report ? (
          <ReportPanel map={map} report={report} cause={cause} finished={game.status === "finished"} onNext={nextRound} />
        ) : (phase === "waiting" || (online && phase === "orders" && viewer && game.eliminated.includes(viewer))) && viewer ? (
          <WaitingPanel view={view} viewer={viewer} out={game.eliminated.includes(viewer)} standIn={standingIn} onChange={changeOrders} />
        ) : (
          <OrdersPanel
            map={map}
            game={game}
            viewer={viewer ?? handoffFaction ?? game.factions[0]!}
            commander={viewer ? commanderOf(viewer) : ""}
            drafts={myDrafts}
            mode={mode}
            sandbox={sandbox}
            sandboxFaction={sandboxFaction}
            onSandboxFaction={(f) => {
              setSandboxFaction(f);
              setMode({ kind: "idle" });
            }}
            onSelectFleet={(id) => setMode({ kind: "fleet", fleet: id })}
            onHold={(id) => setOrder({ type: "hold", fleet: id })}
            onSupport={(id) => setMode({ kind: "supportTarget", fleet: id })}
            onCancel={() => setMode({ kind: "idle" })}
            onClear={clearOrder}
            onLock={lockOrders}
            busy={busy || props.connection !== "open"}
            lockLabel={lockLabel}
          />
        )}
        {showComms && (
          <CommsPanel
            code={view.code}
            messages={view.comms}
            speaker={game.status === "active" ? speaker : null}
            aiPresent={aiPresent}
            disabled={props.connection !== "open"}
            onSay={(f, text) => client.say(f, text)}
          />
        )}
      </aside>

      <main className="game__map holotable">
        <div className="holotable__frame">
          <StarMap
            map={map}
            state={game}
            viewer={viewer}
            orders={phase === "report" ? [] : visibleOrders}
            report={phase === "report" ? report : null}
            previous={previous}
            highlights={highlights}
            selectedFleet={mode.kind === "idle" ? null : mode.fleet}
            onSystemClick={onSystemClick}
          />
          <Ticks />
        </div>
        {phase === "resolving" && (
          <div className="transmit">
            <div className="transmit__bars">
              <span />
              <span />
              <span />
            </div>
            <p>{aiThinking ? "Waiting for the AI commanders' orders…" : "Sealing orders in the match's Durable Object…"}</p>
          </div>
        )}
        {error && (
          <div className="toast" role="alert">
            <strong>The match refused that.</strong> {error}
            <button className="btn btn--ghost btn--small" onClick={() => setDismissed(error)}>Dismiss</button>
          </div>
        )}
        {standingIn && phase === "orders" && (
          <div className="toast toast--info" role="status">
            <strong>An AI commander is standing in for you.</strong> You missed two deadlines, so it gives your orders. Seal yours to take your seat back.
          </div>
        )}
        {props.connection !== "open" && (
          <div className="toast toast--info" role="status">
            <strong>Connection lost.</strong> Reconnecting to the match… Your seat is safe in the Durable Object.
          </div>
        )}
      </main>

      {showTrace && (
        <aside className="game__right panel">
          <TracePanel onChapter={onManual} />
        </aside>
      )}

      {phase === "handoff" && handoffFaction && (
        <Handoff
          faction={handoffFaction}
          commander={commanderOf(handoffFaction)}
          round={game.round}
          onReady={() => setPhase("orders")}
        />
      )}
      {showVictory && game.winners && (
        <VictoryOverlay
          tournamentId={view.tournamentId}
          game={game}
          ranked={online ? view.seats.filter((s) => s.ranked).length : null}
          aiSeats={view.seats.filter((s) => s.ai).length}
          replay={view.replay ? replayUrl(view.code) : null}
          onLeaderboard={props.onLeaderboard}
          onNewGame={onQuit}
          onClose={() => setShowVictory(false)}
        />
      )}
      {showRules && <RulesModal onClose={() => setShowRules(false)} />}
    </div>
  );
}

/** Online: my orders are sealed in the Durable Object; show who we're waiting for. */
function WaitingPanel(props: { view: MatchView; viewer: FactionId; out: boolean; standIn: boolean; onChange: () => void }) {
  const palette = usePalette();
  const active = activeFactions(props.view.state);
  const seats = props.view.seats.filter((s) => active.includes(s.faction));
  return (
    <div className="waiting" style={{ "--c": palette.faction[props.viewer] } as React.CSSProperties}>
      <div className="eyebrow">
        Round {String(props.view.state.round).padStart(2, "0")} · {props.out ? "eliminated" : "orders sealed"}
      </div>
      <h2 className="waiting__title">{props.out ? "Your fleets are gone" : "Waiting for the other commanders"}</h2>
      <p className="waiting__text">
        {props.out
          ? "You hold no worlds and no fleets, so you have no orders to give. Your socket stays open and the Durable Object keeps sending you each round, so you can watch the rest of the match."
          : "Your orders are stored in the match's Durable Object. Nobody else can see them until every commander has sealed theirs, and then the round resolves for everyone at once."}
      </p>
      {props.standIn && !props.out && (
        <p className="waiting__text">
          You missed two deadlines, so an AI commander is standing in for you, and these are its orders. Change them to take your seat back.
        </p>
      )}
      {props.view.deadline?.at && (
        <p className="waiting__text">
          If anyone hasn't sealed by {localTime(props.view.deadline.at)}, the match's alarm resolves the round without them, and their fleets hold.
        </p>
      )}
      <ul className="waiting__seats">
        {seats.map((s) => (
          <li key={s.faction} style={{ "--c": palette.faction[s.faction] } as React.CSSProperties}>
            <span className="waiting__who">
              <FactionMark faction={s.faction} size={10} />
              <span>
                {FACTIONS[s.faction].short}
                {(s.ai || s.standIn) && <span className="ai-badge standing__rec">{s.ai ? "AI" : "AI stand-in"}</span>}
              </span>
              <small>{s.commander}</small>
            </span>
            <span className={`waiting__state ${s.locked ? "waiting__state--done" : ""}`}>
              <span aria-hidden="true">{s.locked ? "✓" : s.connected || s.ai || s.standIn ? "…" : "○"}</span>{" "}
              {s.locked ? "Sealed" : s.ai || s.standIn ? "AI thinking" : s.connected ? "Deciding" : "Away"}
            </span>
          </li>
        ))}
      </ul>
      {!props.out && (
        <button className="btn btn--ghost btn--wide" onClick={props.onChange}>Change my orders</button>
      )}
    </div>
  );
}

/** Coordinate ticks around the map frame, for the console look. */
function Ticks() {
  return (
    <div className="ticks" aria-hidden="true">
      <div className="ticks__row ticks__row--top">
        {Array.from({ length: 13 }, (_, i) => (
          <span key={i}>{String(i * 10).padStart(3, "0")}</span>
        ))}
      </div>
      <div className="ticks__col ticks__col--left">
        {Array.from({ length: 11 }, (_, i) => (
          <span key={i}>{String.fromCharCode(65 + i)}</span>
        ))}
      </div>
    </div>
  );
}
