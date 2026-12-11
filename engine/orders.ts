import { getSystem, isAdjacent, neighboursOf } from "./graph";
import type { Fleet, GameState, Order, StarMap, SystemId } from "./types";

export function fleetAt(state: GameState, system: SystemId): Fleet | undefined {
  return state.fleets.find((f) => f.at === system);
}

/**
 * Returns why an order is illegal, or null if it is legal.
 * Illegal orders are not rejected: the fleet simply holds, as in the board game.
 */
export function checkOrder(map: StarMap, state: GameState, fleet: Fleet, order: Order): string | null {
  const here = fleet.at;
  switch (order.type) {
    case "hold":
      return null;
    case "move":
      if (!getSystem(map, order.to)) return `unknown system ${order.to}`;
      if (!isAdjacent(map, here, order.to)) return `no hyperlane from ${name(map, here)} to ${name(map, order.to)}`;
      return null;
    case "support": {
      if (!getSystem(map, order.target)) return `unknown system ${order.target}`;
      if (order.target === here) return "a fleet can't support itself";
      if (!fleetAt(state, order.target)) return `there is no fleet at ${name(map, order.target)} to support`;
      if (order.to === undefined) {
        if (!isAdjacent(map, here, order.target)) return `${name(map, order.target)} is out of support range`;
        return null;
      }
      if (!getSystem(map, order.to)) return `unknown system ${order.to}`;
      if (order.to === here) return "a fleet can't support an attack on its own system";
      if (!isAdjacent(map, here, order.to)) return `${name(map, order.to)} is out of support range`;
      if (!isAdjacent(map, order.target, order.to)) {
        return `the fleet at ${name(map, order.target)} can't reach ${name(map, order.to)}`;
      }
      return null;
    }
  }
}

/** Systems this fleet can move to. */
export function moveTargets(map: StarMap, fleet: Fleet): SystemId[] {
  return neighboursOf(map, fleet.at);
}

/** Systems holding a fleet that this fleet could support, either holding or moving. */
export function supportTargets(map: StarMap, state: GameState, fleet: Fleet): SystemId[] {
  return state.fleets
    .filter((other) => other.id !== fleet.id)
    .filter((other) => supportDestinations(map, fleet, other.at).length > 0)
    .map((other) => other.at);
}

/**
 * Where this fleet can support the fleet at `target`.
 * Includes `target` itself, which means "support it holding".
 */
export function supportDestinations(map: StarMap, fleet: Fleet, target: SystemId): SystemId[] {
  const result: SystemId[] = [];
  if (isAdjacent(map, fleet.at, target)) result.push(target);
  for (const q of neighboursOf(map, target)) {
    if (q !== fleet.at && isAdjacent(map, fleet.at, q)) result.push(q);
  }
  return result;
}

export function describeOrder(map: StarMap, fleet: Fleet, order: Order): string {
  const from = name(map, fleet.at);
  switch (order.type) {
    case "hold":
      return `${from} holds`;
    case "move":
      return `${from} → ${name(map, order.to)}`;
    case "support":
      return order.to === undefined
        ? `${from} supports ${name(map, order.target)} holding`
        : `${from} supports ${name(map, order.target)} → ${name(map, order.to)}`;
  }
}

function name(map: StarMap, id: SystemId): string {
  return getSystem(map, id)?.name ?? id;
}
