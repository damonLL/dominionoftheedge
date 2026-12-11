// The adjudicator: turns everyone's secret orders into what actually happens.
//
// Rules in one paragraph: every fleet has strength 1 plus one for each
// supporting fleet. A move succeeds if it is stronger than every other fleet
// trying to enter the same system and stronger than the fleet defending it.
// Ties bounce. A fleet that is forced out of its system is destroyed. A
// support is cut if an enemy attacks the supporting fleet, unless that attack
// comes from the system the support is aimed at.
//
// This is a simplified version of the board game Diplomacy's rules: one unit
// type, no convoys, and no retreats (forced-out fleets are destroyed).
// See docs/rules.md for the full list.

import { activeFactions, supplyCounts } from "./setup";
import { checkOrder } from "./orders";
import { jumpDistances } from "./graph";
import { assertConsistent } from "./validate";
import {
  EngineError,
  type FactionId,
  type Fleet,
  type FleetId,
  type GameEvent,
  type GameState,
  type Order,
  type OrderResult,
  type RoundResult,
  type StarMap,
  type Submissions,
  type SystemId,
} from "./types";

type MoveOrder = Extract<Order, { type: "move" }>;
type SupportOrder = Extract<Order, { type: "support" }>;

interface Entry {
  fleet: Fleet;
  /** The order the engine will carry out. Illegal orders become holds. */
  order: Order;
  invalid?: string;
  support?: { matched: boolean; cutBy?: FactionId };
}
type MoveEntry = Entry & { order: MoveOrder };
type SupportEntry = Entry & { order: SupportOrder };

const isMove = (e: Entry): e is MoveEntry => e.order.type === "move";
const isSupport = (e: Entry): e is SupportEntry => e.order.type === "support";

export function resolveRound(map: StarMap, state: GameState, submissions: Submissions): RoundResult {
  if (state.status !== "active") throw new EngineError("This game has already finished");
  assertConsistent(map, state);

  const fleetsById = new Map(state.fleets.map((f) => [f.id, f]));
  const occupantOf = new Map(state.fleets.map((f) => [f.at, f]));

  // 1. One order per fleet. Orders for another faction's fleets are ignored.
  const given = new Map<FleetId, Order>();
  for (const faction of activeFactions(state)) {
    for (const order of submissions[faction] ?? []) {
      const fleet = fleetsById.get(order.fleet);
      if (fleet && fleet.faction === faction) given.set(fleet.id, order);
    }
  }

  // 2. Illegal orders become holds. Fleets without orders hold.
  const entries = new Map<FleetId, Entry>();
  for (const fleet of state.fleets) {
    const order: Order = given.get(fleet.id) ?? { type: "hold", fleet: fleet.id };
    const problem = checkOrder(map, state, fleet, order);
    entries.set(
      fleet.id,
      problem ? { fleet, order: { type: "hold", fleet: fleet.id }, invalid: problem } : { fleet, order },
    );
  }
  const all = [...entries.values()];
  const movers = all.filter(isMove);
  const entryAt = (system: SystemId): Entry | undefined => {
    const fleet = occupantOf.get(system);
    return fleet ? entries.get(fleet.id) : undefined;
  };

  // 3. Supports. A support only counts if the supported fleet does what the
  //    support says (matched), and it stops counting if the supporter is attacked (cut).
  for (const s of all.filter(isSupport)) {
    const target = entryAt(s.order.target)!; // checkOrder guarantees a fleet is there
    const matched =
      s.order.to === undefined
        ? target.order.type !== "move"
        : target.order.type === "move" && target.order.to === s.order.to;
    const aimedAt = s.order.to ?? s.order.target;
    const cutter = matched
      ? movers.find(
          (m) => m.order.to === s.fleet.at && m.fleet.faction !== s.fleet.faction && m.fleet.at !== aimedAt,
        )
      : undefined;
    s.support = { matched, cutBy: cutter?.fleet.faction };
  }
  const liveSupports = all.filter(isSupport).filter((s) => s.support?.matched && !s.support.cutBy);

  // 4. Strengths.
  const moveSupporters = (m: MoveEntry) =>
    liveSupports.filter((s) => s.order.target === m.fleet.at && s.order.to === m.order.to);
  const strength = (m: MoveEntry) => 1 + moveSupporters(m).length;
  // You can't help someone destroy your own fleet: a defender's own supports don't count against it.
  const attackAgainst = (m: MoveEntry, defender: FactionId) =>
    1 + moveSupporters(m).filter((s) => s.fleet.faction !== defender).length;
  const holdStrength = (e: Entry) =>
    1 + liveSupports.filter((s) => s.order.to === undefined && s.order.target === e.fleet.at).length;
  const headOnOpponent = (m: MoveEntry): MoveEntry | undefined => {
    const other = entryAt(m.order.to);
    return other && isMove(other) && other.order.to === m.fleet.at ? other : undefined;
  };

  // 5. Resolve moves. Start by assuming every move succeeds, then repeatedly
  //    mark moves that are blocked as failed until nothing changes. A failed
  //    fleet stays put and defends its system, which can block others in turn.
  //    Failures only ever accumulate, so the loop always ends.
  const failed = new Map<FleetId, string>();

  // A fleet that loses a head-on clash is destroyed, so it can't block a third party.
  const lostHeadOn = (o: MoveEntry): boolean => {
    const p = headOnOpponent(o);
    return (
      !!p &&
      !failed.has(p.fleet.id) &&
      p.fleet.faction !== o.fleet.faction &&
      attackAgainst(p, o.fleet.faction) > strength(o)
    );
  };

  const blocker = (m: MoveEntry): string | null => {
    const s = strength(m);
    for (const o of movers) {
      if (o === m || o.order.to !== m.order.to || lostHeadOn(o)) continue;
      const os = strength(o);
      if (os >= s) return `standoff with ${o.fleet.faction} (${s} vs ${os})`;
    }
    const defender = entryAt(m.order.to);
    if (!defender) return null;
    const sameSide = defender.fleet.faction === m.fleet.faction;

    if (isMove(defender)) {
      if (defender.order.to === m.fleet.at) {
        if (sameSide) return "friendly fleets can't swap places";
        const a = attackAgainst(m, defender.fleet.faction);
        const d = strength(defender);
        return a > d ? null : `head-on clash (${a} vs ${d})`;
      }
      if (!failed.has(defender.fleet.id)) return null; // it's leaving
      if (sameSide) return "blocked by a friendly fleet that couldn't leave";
      const a = attackAgainst(m, defender.fleet.faction);
      return a > 1 ? null : `defender held (${a} vs 1)`;
    }

    if (sameSide) return "can't attack a friendly fleet";
    const a = attackAgainst(m, defender.fleet.faction);
    const d = holdStrength(defender);
    return a > d ? null : `defender held (${a} vs ${d})`;
  };

  for (let changed = true; changed; ) {
    changed = false;
    for (const m of movers) {
      if (failed.has(m.fleet.id)) continue;
      const reason = blocker(m);
      if (reason) {
        failed.set(m.fleet.id, reason);
        changed = true;
      }
    }
  }
  const succeeded = new Set(movers.filter((m) => !failed.has(m.fleet.id)).map((m) => m.fleet.id));

  // 6. Any fleet still in a system that a successful move entered is destroyed.
  const destroyedBy = new Map<FleetId, FactionId>();
  for (const m of movers) {
    if (!succeeded.has(m.fleet.id)) continue;
    const occupant = occupantOf.get(m.order.to);
    if (occupant && !succeeded.has(occupant.id)) destroyedBy.set(occupant.id, m.fleet.faction);
  }

  const events: GameEvent[] = [];
  const results: OrderResult[] = all.map((e) => {
    const base = {
      fleet: e.fleet.id,
      faction: e.fleet.faction,
      from: e.fleet.at,
      order: e.order,
      destroyed: destroyedBy.has(e.fleet.id),
    };
    if (isMove(e)) {
      const reason = failed.get(e.fleet.id);
      return { ...base, outcome: reason ? "bounced" : "moved", strength: strength(e), note: reason };
    }
    if (isSupport(e)) {
      const { matched, cutBy } = e.support!;
      if (!matched) {
        return { ...base, outcome: "unmatched", strength: holdStrength(e), note: "the supported fleet did something else" };
      }
      if (cutBy) {
        return { ...base, outcome: "cut", strength: holdStrength(e), note: `cut by a ${cutBy} attack` };
      }
      return { ...base, outcome: "supported", strength: holdStrength(e) };
    }
    return e.invalid
      ? { ...base, outcome: "invalid", strength: holdStrength(e), note: e.invalid }
      : { ...base, outcome: "held", strength: holdStrength(e) };
  });

  for (const m of movers) {
    const reason = failed.get(m.fleet.id);
    events.push(
      reason
        ? { type: "bounce", fleet: m.fleet.id, faction: m.fleet.faction, from: m.fleet.at, to: m.order.to, reason }
        : { type: "move", fleet: m.fleet.id, faction: m.fleet.faction, from: m.fleet.at, to: m.order.to },
    );
  }
  for (const [id, by] of destroyedBy) {
    const fleet = fleetsById.get(id)!;
    events.push({ type: "destroyed", fleet: id, faction: fleet.faction, at: fleet.at, by });
  }

  // 7. Apply movement.
  let fleets: Fleet[] = state.fleets
    .filter((f) => !destroyedBy.has(f.id))
    .map((f) => {
      const e = entries.get(f.id)!;
      return isMove(e) && succeeded.has(f.id) ? { ...f, at: e.order.to } : { ...f };
    });

  // 8. Capture: a fleet sitting on a supply world claims it.
  const owners = { ...state.owners };
  for (const f of fleets) {
    if (f.at in owners && owners[f.at] !== f.faction) {
      events.push({ type: "capture", system: f.at, faction: f.faction, previous: owners[f.at] ?? null });
      owners[f.at] = f.faction;
    }
  }

  // 9. Reinforcements: each faction may have one fleet per supply world it owns.
  //    Extra supply builds fleets at free home worlds; a shortfall disbands fleets.
  let nextFleetSeq = state.nextFleetSeq;
  const counts = supplyCounts({ ...state, owners });
  for (const faction of activeFactions(state)) {
    const mine = fleets.filter((f) => f.faction === faction);
    const supply = counts[faction];
    if (supply > mine.length) {
      const freeHomes = map.systems
        .filter((s) => s.home === faction && owners[s.id] === faction && !fleets.some((f) => f.at === s.id))
        .sort((a, b) => Number(!!b.capital) - Number(!!a.capital));
      for (const home of freeHomes.slice(0, supply - mine.length)) {
        const fleet = { id: `${faction}-${nextFleetSeq++}`, faction, at: home.id };
        fleets.push(fleet);
        events.push({ type: "build", fleet: fleet.id, faction, at: home.id });
      }
    } else if (mine.length > supply) {
      const capital = map.systems.find((s) => s.home === faction && s.capital);
      const dist = capital ? jumpDistances(map, capital.id) : new Map<SystemId, number>();
      const disband = [...mine]
        .sort(
          (a, b) =>
            Number(owners[a.at] === faction) - Number(owners[b.at] === faction) ||
            (dist.get(b.at) ?? 99) - (dist.get(a.at) ?? 99) ||
            a.id.localeCompare(b.id),
        )
        .slice(0, mine.length - supply);
      const gone = new Set(disband.map((f) => f.id));
      fleets = fleets.filter((f) => !gone.has(f.id));
      for (const f of disband) events.push({ type: "disband", fleet: f.id, faction, at: f.at });
    }
  }

  // 10. Elimination and victory.
  const eliminated = [...state.eliminated];
  for (const faction of activeFactions(state)) {
    if (counts[faction] === 0 && !fleets.some((f) => f.faction === faction)) {
      eliminated.push(faction);
      events.push({ type: "eliminated", faction });
    }
  }
  const remaining = state.factions.filter((f) => !eliminated.includes(f));
  const totalSupply = Object.keys(owners).length;
  const top = Math.max(0, ...remaining.map((f) => counts[f]));
  const leaders = remaining.filter((f) => counts[f] === top);

  let winners: FactionId[] | null = null;
  let reason = "";
  if (top >= state.victoryThreshold) {
    winners = leaders;
    reason = `controls ${top} of ${totalSupply} supply worlds`;
  } else if (remaining.length <= 1) {
    winners = remaining;
    reason = remaining.length === 1 ? "last faction standing" : "no faction survived";
  } else if (state.round >= state.maxRounds) {
    winners = leaders;
    reason = `held the most supply worlds (${top}) when the round limit was reached`;
  }
  if (winners) events.push({ type: "victory", winners, reason });

  const finished = winners !== null;
  return {
    state: {
      ...state,
      round: finished ? state.round : state.round + 1,
      fleets,
      owners,
      eliminated,
      status: finished ? "finished" : "active",
      winners,
      nextFleetSeq,
    },
    report: { round: state.round, orders: results, events },
  };
}
