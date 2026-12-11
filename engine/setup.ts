import { FACTION_IDS } from "./factions";
import { EngineError, type FactionId, type Fleet, type GameState, type StarMap } from "./types";

export interface NewGameOptions {
  factions: FactionId[];
  maxRounds?: number;
}

export const DEFAULT_MAX_ROUNDS = 12;

/** Builds the opening position: one fleet on every home world of each faction in play. */
export function createGame(map: StarMap, options: NewGameOptions): GameState {
  const factions = [...new Set(options.factions)];
  if (factions.length < 2 || factions.length > 4) {
    throw new EngineError("A game needs 2 to 4 factions");
  }
  for (const f of factions) {
    if (!FACTION_IDS.includes(f)) throw new EngineError(`Unknown faction ${f}`);
    if (!map.systems.some((s) => s.home === f)) {
      throw new EngineError(`Map ${map.id} has no home systems for ${f}`);
    }
  }
  const maxRounds = options.maxRounds ?? DEFAULT_MAX_ROUNDS;
  if (!Number.isInteger(maxRounds) || maxRounds < 2 || maxRounds > 50) {
    throw new EngineError("maxRounds must be between 2 and 50");
  }

  const owners: GameState["owners"] = {};
  const fleets: Fleet[] = [];
  let seq = 1;

  for (const system of map.systems) {
    if (!system.supply) continue;
    const homeInPlay = system.home && factions.includes(system.home) ? system.home : null;
    owners[system.id] = homeInPlay;
    if (homeInPlay) {
      fleets.push({ id: `${homeInPlay}-${seq++}`, faction: homeInPlay, at: system.id });
    }
  }

  const totalSupply = Object.keys(owners).length;

  return {
    version: 1,
    mapId: map.id,
    round: 1,
    maxRounds,
    victoryThreshold: Math.floor(totalSupply / 2) + 1,
    factions,
    eliminated: [],
    fleets,
    owners,
    status: "active",
    winners: null,
    nextFleetSeq: seq,
  };
}

/** Number of supply systems each faction controls. */
export function supplyCounts(state: GameState): Record<FactionId, number> {
  const counts = Object.fromEntries(state.factions.map((f) => [f, 0])) as Record<FactionId, number>;
  for (const owner of Object.values(state.owners)) {
    if (owner && owner in counts) counts[owner] += 1;
  }
  return counts;
}

/** Factions still in the game. */
export function activeFactions(state: GameState): FactionId[] {
  return state.factions.filter((f) => !state.eliminated.includes(f));
}
