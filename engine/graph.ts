import type { StarMap, StarSystem, SystemId } from "./types";

interface MapIndex {
  systems: Map<SystemId, StarSystem>;
  neighbours: Map<SystemId, Set<SystemId>>;
}

// Maps are immutable data, so the lookup index is built once per map object.
const indexCache = new WeakMap<StarMap, MapIndex>();

function indexFor(map: StarMap): MapIndex {
  const cached = indexCache.get(map);
  if (cached) return cached;

  const systems = new Map(map.systems.map((s) => [s.id, s]));
  const neighbours = new Map<SystemId, Set<SystemId>>();
  for (const s of map.systems) neighbours.set(s.id, new Set());
  for (const [a, b] of map.lanes) {
    neighbours.get(a)?.add(b);
    neighbours.get(b)?.add(a);
  }
  const index = { systems, neighbours };
  indexCache.set(map, index);
  return index;
}

export function getSystem(map: StarMap, id: SystemId): StarSystem | undefined {
  return indexFor(map).systems.get(id);
}

export function neighboursOf(map: StarMap, id: SystemId): SystemId[] {
  return [...(indexFor(map).neighbours.get(id) ?? [])];
}

export function isAdjacent(map: StarMap, a: SystemId, b: SystemId): boolean {
  return indexFor(map).neighbours.get(a)?.has(b) ?? false;
}

/** Hyperlane jumps from `from` to every reachable system (breadth-first search). */
export function jumpDistances(map: StarMap, from: SystemId): Map<SystemId, number> {
  const { neighbours } = indexFor(map);
  const dist = new Map<SystemId, number>([[from, 0]]);
  const queue: SystemId[] = [from];
  for (let i = 0; i < queue.length; i++) {
    const current = queue[i]!;
    const d = dist.get(current)!;
    for (const next of neighbours.get(current) ?? []) {
      if (!dist.has(next)) {
        dist.set(next, d + 1);
        queue.push(next);
      }
    }
  }
  return dist;
}

/** Checks a map for mistakes such as lanes pointing at unknown systems. */
export function validateMap(map: StarMap): string[] {
  const problems: string[] = [];
  const ids = new Set<SystemId>();
  for (const s of map.systems) {
    if (ids.has(s.id)) problems.push(`duplicate system id ${s.id}`);
    ids.add(s.id);
    if (s.home && !s.supply) problems.push(`home system ${s.id} must be a supply system`);
  }
  const seen = new Set<string>();
  for (const [a, b] of map.lanes) {
    if (!ids.has(a)) problems.push(`lane references unknown system ${a}`);
    if (!ids.has(b)) problems.push(`lane references unknown system ${b}`);
    if (a === b) problems.push(`lane from ${a} to itself`);
    const key = [a, b].sort().join("|");
    if (seen.has(key)) problems.push(`duplicate lane ${key}`);
    seen.add(key);
  }
  const first = map.systems[0];
  if (first && jumpDistances(map, first.id).size !== map.systems.length) {
    problems.push("map is not fully connected");
  }
  return problems;
}
