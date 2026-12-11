// Core types for the game engine.
//
// The engine is plain TypeScript with no dependencies and no I/O. The same
// code runs in the browser (to preview legal moves) and on Cloudflare (to
// decide what actually happens). Given the same state and orders it always
// produces the same result, which makes replays and testing straightforward.

export type FactionId = "solar" | "cobalt" | "viridian" | "ultraviolet";
export type SystemId = string;
export type FleetId = string;

export interface Faction {
  id: FactionId;
  name: string;
  short: string;
  color: string;
  motto: string;
}

export interface StarSystem {
  id: SystemId;
  name: string;
  /** Position on the map canvas (map.width x map.height). */
  x: number;
  y: number;
  /** Supply systems can be captured and each one supports one fleet. */
  supply: boolean;
  /** Faction that starts here. Unused home systems start neutral. */
  home?: FactionId;
  capital?: boolean;
  kind: "world" | "waypoint" | "nexus";
}

export interface StarMap {
  id: string;
  name: string;
  width: number;
  height: number;
  systems: StarSystem[];
  /** Undirected hyperlanes between systems. */
  lanes: [SystemId, SystemId][];
}

export interface Fleet {
  id: FleetId;
  faction: FactionId;
  at: SystemId;
}

export type Order =
  | { type: "hold"; fleet: FleetId }
  | { type: "move"; fleet: FleetId; to: SystemId }
  /**
   * Support the fleet at `target`.
   * With `to`: support its move into `to`. Without `to`: support it holding.
   */
  | { type: "support"; fleet: FleetId; target: SystemId; to?: SystemId };

/** Orders grouped by the faction that submitted them. */
export type Submissions = Partial<Record<FactionId, Order[]>>;

export interface GameState {
  version: 1;
  mapId: string;
  /** The round about to be played, starting at 1. */
  round: number;
  maxRounds: number;
  victoryThreshold: number;
  /** Factions in this game, in seating order. */
  factions: FactionId[];
  eliminated: FactionId[];
  fleets: Fleet[];
  /** Owner of every supply system (null = neutral). */
  owners: Record<SystemId, FactionId | null>;
  status: "active" | "finished";
  /** Set when the game ends. More than one faction means a draw. */
  winners: FactionId[] | null;
  nextFleetSeq: number;
}

export type OrderOutcome =
  | "held"
  | "moved"
  | "bounced"
  | "supported"
  | "cut"
  | "unmatched"
  | "invalid";

export interface OrderResult {
  fleet: FleetId;
  faction: FactionId;
  from: SystemId;
  /** The order as the engine understood it (invalid orders become holds). */
  order: Order;
  outcome: OrderOutcome;
  /** Attack strength for moves, defence strength for holds and supports. */
  strength: number;
  destroyed: boolean;
  note?: string;
}

export type GameEvent =
  | { type: "move"; fleet: FleetId; faction: FactionId; from: SystemId; to: SystemId }
  | {
      type: "bounce";
      fleet: FleetId;
      faction: FactionId;
      from: SystemId;
      to: SystemId;
      reason: string;
    }
  | { type: "destroyed"; fleet: FleetId; faction: FactionId; at: SystemId; by: FactionId }
  | { type: "capture"; system: SystemId; faction: FactionId; previous: FactionId | null }
  | { type: "build"; fleet: FleetId; faction: FactionId; at: SystemId }
  | { type: "disband"; fleet: FleetId; faction: FactionId; at: SystemId }
  | { type: "eliminated"; faction: FactionId }
  | { type: "victory"; winners: FactionId[]; reason: string };

export interface RoundReport {
  round: number;
  orders: OrderResult[];
  events: GameEvent[];
}

export interface RoundResult {
  state: GameState;
  report: RoundReport;
}

export class EngineError extends Error {
  override name = "EngineError";
}
