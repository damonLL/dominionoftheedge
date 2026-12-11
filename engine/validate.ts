import { FACTION_IDS } from "./factions";
import { getSystem } from "./graph";
import { EngineError, type FactionId, type GameState, type StarMap } from "./types";

/**
 * Throws if a game state could not have come from this engine.
 *
 * In Chapter 0 the browser sent the whole state with every request, and this
 * check stopped malformed states from reaching the rules. It couldn't stop a
 * player from sending a different *valid* state, which is why Chapter 1 keeps
 * the state in a Durable Object. It still runs before every round resolves.
 */
export function assertConsistent(map: StarMap, state: GameState): void {
  const fail = (msg: string): never => {
    throw new EngineError(`Invalid game state: ${msg}`);
  };

  if (state.mapId !== map.id) fail(`state is for map ${state.mapId}, not ${map.id}`);
  if (new Set(state.factions).size !== state.factions.length) fail("duplicate faction");
  for (const f of state.factions) if (!FACTION_IDS.includes(f)) fail(`unknown faction ${f}`);
  for (const f of state.eliminated) if (!state.factions.includes(f)) fail(`eliminated faction ${f} is not in the game`);

  const ids = new Set<string>();
  const occupied = new Set<string>();
  for (const fleet of state.fleets) {
    if (ids.has(fleet.id)) fail(`duplicate fleet id ${fleet.id}`);
    ids.add(fleet.id);
    if (!getSystem(map, fleet.at)) fail(`fleet ${fleet.id} is at unknown system ${fleet.at}`);
    if (occupied.has(fleet.at)) fail(`two fleets at ${fleet.at}`);
    occupied.add(fleet.at);
    if (!state.factions.includes(fleet.faction)) fail(`fleet ${fleet.id} belongs to a faction not in the game`);
  }

  const supplyIds = map.systems.filter((s) => s.supply).map((s) => s.id);
  const ownerKeys = Object.keys(state.owners);
  if (ownerKeys.length !== supplyIds.length || supplyIds.some((id) => !(id in state.owners))) {
    fail("owners must list every supply system exactly once");
  }
  for (const owner of Object.values(state.owners)) {
    if (owner !== null && !state.factions.includes(owner)) fail(`owner ${owner} is not in the game`);
  }
}

/**
 * Checks that a value is a usable map and returns it typed as one. Maps can
 * come from Workers KV (Chapter 2), so they're checked like any other input:
 * the shape, unique ids, lanes between real systems, and a capital and home
 * worlds for every faction.
 */
export function parseMap(value: unknown): StarMap {
  const fail = (msg: string): never => {
    throw new EngineError(`Invalid map: ${msg}`);
  };
  const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
  if (!isObj(value)) fail("not an object");
  const m = value as Record<string, unknown>;
  if (typeof m.id !== "string" || !/^[a-z0-9-]{1,40}$/.test(m.id)) fail("id must be lowercase letters, digits and dashes");
  if (typeof m.name !== "string" || !m.name.trim()) fail("name is missing");
  const width = m.width, height = m.height;
  if (typeof width !== "number" || typeof height !== "number" || width <= 0 || height <= 0) fail("width and height must be positive");
  if (!Array.isArray(m.systems) || m.systems.length < 4 || m.systems.length > 200) fail("needs 4 to 200 systems");
  if (!Array.isArray(m.lanes)) fail("lanes is missing");

  const ids = new Set<string>();
  for (const s of m.systems as unknown[]) {
    if (!isObj(s)) fail("every system must be an object");
    const sys = s as Record<string, unknown>;
    const id = sys.id;
    if (typeof id !== "string" || !id) fail("every system needs an id");
    if (ids.has(id as string)) fail(`duplicate system ${id}`);
    ids.add(id as string);
    if (typeof sys.name !== "string" || !sys.name) fail(`system ${id} has no name`);
    if (typeof sys.x !== "number" || typeof sys.y !== "number") fail(`system ${id} needs x and y`);
    if ((sys.x as number) < 0 || (sys.x as number) > (width as number) || (sys.y as number) < 0 || (sys.y as number) > (height as number)) {
      fail(`system ${id} is outside the map`);
    }
    if (typeof sys.supply !== "boolean") fail(`system ${id} needs supply: true or false`);
    if (!["world", "waypoint", "nexus"].includes(sys.kind as string)) fail(`system ${id} has an unknown kind`);
    if (sys.home !== undefined) {
      if (!FACTION_IDS.includes(sys.home as FactionId)) fail(`system ${id} has an unknown home faction`);
      if (!sys.supply) fail(`home system ${id} must be a supply world`);
    }
  }

  const seen = new Set<string>();
  for (const lane of m.lanes as unknown[]) {
    if (!Array.isArray(lane) || lane.length !== 2 || typeof lane[0] !== "string" || typeof lane[1] !== "string") {
      fail("every lane must be a pair of system ids");
    }
    const [a, b] = lane as [string, string];
    if (!ids.has(a) || !ids.has(b)) fail(`lane ${a}-${b} uses an unknown system`);
    if (a === b) fail(`lane ${a}-${b} goes nowhere`);
    const key = [a, b].sort().join("|");
    if (seen.has(key)) fail(`lane ${a}-${b} is listed twice`);
    seen.add(key);
  }

  const systems = m.systems as StarMap["systems"];
  for (const f of FACTION_IDS) {
    const homes = systems.filter((s) => s.home === f);
    if (homes.length === 0) fail(`no home worlds for ${f}`);
    if (homes.filter((s) => s.capital).length !== 1) fail(`${f} needs exactly one capital`);
  }
  // Every system must be reachable, or some fleets could never meet.
  const links = new Map<string, string[]>();
  for (const [a, b] of m.lanes as [string, string][]) {
    links.set(a, [...(links.get(a) ?? []), b]);
    links.set(b, [...(links.get(b) ?? []), a]);
  }
  const start = systems[0]!.id;
  const reached = new Set([start]);
  const queue = [start];
  while (queue.length) for (const next of links.get(queue.shift()!) ?? []) if (!reached.has(next)) reached.add(next), queue.push(next);
  if (reached.size !== ids.size) fail(`${ids.size - reached.size} systems can't be reached by any lane`);

  return value as StarMap;
}
