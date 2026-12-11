import { describe, expect, it } from "vitest";
import {
  THE_RIM,
  assertConsistent,
  createGame,
  resolveRound,
  validateMap,
  type FactionId,
  type GameState,
  type Order,
  type RoundResult,
  type StarMap,
  type SystemId,
} from "../index";

// A tiny 3x3 test map. Lanes join horizontal and vertical neighbours.
//
//   a — b — c        a, g: Solar homes (a is the capital)
//   |   |   |        c, i: Cobalt homes (c is the capital)
//   d — e — f        e:    neutral supply world
//   |   |   |        everything else: waypoints
//   g — h — i
const LAB: StarMap = {
  id: "lab",
  name: "Lab",
  width: 300,
  height: 300,
  systems: [
    { id: "a", name: "A", x: 0, y: 0, supply: true, home: "solar", capital: true, kind: "world" },
    { id: "b", name: "B", x: 100, y: 0, supply: false, kind: "waypoint" },
    { id: "c", name: "C", x: 200, y: 0, supply: true, home: "cobalt", capital: true, kind: "world" },
    { id: "d", name: "D", x: 0, y: 100, supply: false, kind: "waypoint" },
    { id: "e", name: "E", x: 100, y: 100, supply: true, kind: "world" },
    { id: "f", name: "F", x: 200, y: 100, supply: false, kind: "waypoint" },
    { id: "g", name: "G", x: 0, y: 200, supply: true, home: "solar", kind: "world" },
    { id: "h", name: "H", x: 100, y: 200, supply: false, kind: "waypoint" },
    { id: "i", name: "I", x: 200, y: 200, supply: true, home: "cobalt", kind: "world" },
  ],
  lanes: [
    ["a", "b"], ["b", "c"], ["d", "e"], ["e", "f"], ["g", "h"], ["h", "i"],
    ["a", "d"], ["d", "g"], ["b", "e"], ["e", "h"], ["c", "f"], ["f", "i"],
  ],
};

type Placement = [id: string, faction: FactionId, at: SystemId];

function makeState(fleets: Placement[], overrides: Partial<GameState> = {}): GameState {
  return {
    version: 1,
    mapId: "lab",
    round: 1,
    maxRounds: 20,
    victoryThreshold: 99, // high, so most tests don't end the game
    factions: ["solar", "cobalt"],
    eliminated: [],
    fleets: fleets.map(([id, faction, at]) => ({ id, faction, at })),
    owners: { a: "solar", g: "solar", c: "cobalt", i: "cobalt", e: null },
    status: "active",
    winners: null,
    nextFleetSeq: 100,
    ...overrides,
  };
}

const move = (fleet: string, to: SystemId): Order => ({ type: "move", fleet, to });
const hold = (fleet: string): Order => ({ type: "hold", fleet });
const support = (fleet: string, target: SystemId, to?: SystemId): Order => ({ type: "support", fleet, target, to });

function play(state: GameState, solar: Order[] = [], cobalt: Order[] = []): RoundResult {
  return resolveRound(LAB, state, { solar, cobalt });
}

const outcome = (r: RoundResult, fleet: string) => r.report.orders.find((o) => o.fleet === fleet)?.outcome;
const where = (r: RoundResult, fleet: string) => r.state.fleets.find((f) => f.id === fleet)?.at;
const destroyed = (r: RoundResult, fleet: string) => r.report.orders.find((o) => o.fleet === fleet)?.destroyed;

describe("movement", () => {
  it("moves a fleet into an empty system and captures it", () => {
    const r = play(makeState([["s1", "solar", "b"]]), [move("s1", "e")]);
    expect(outcome(r, "s1")).toBe("moved");
    expect(where(r, "s1")).toBe("e");
    expect(r.state.owners.e).toBe("solar");
  });

  it("bounces two equal attacks on the same system (standoff)", () => {
    const r = play(makeState([["s1", "solar", "d"], ["c1", "cobalt", "f"]]), [move("s1", "e")], [move("c1", "e")]);
    expect(outcome(r, "s1")).toBe("bounced");
    expect(outcome(r, "c1")).toBe("bounced");
    expect(r.state.owners.e).toBeNull();
  });

  it("lets the strongest of several attackers through", () => {
    const r = play(
      makeState([["s1", "solar", "d"], ["s2", "solar", "b"], ["c1", "cobalt", "f"], ["c2", "cobalt", "h"]]),
      [move("s1", "e"), support("s2", "d", "e")],
      [move("c1", "e"), move("c2", "e")],
    );
    expect(where(r, "s1")).toBe("e");
    expect(outcome(r, "c1")).toBe("bounced");
    expect(outcome(r, "c2")).toBe("bounced");
  });

  it("treats an illegal order as a hold", () => {
    const r = play(makeState([["s1", "solar", "a"]]), [move("s1", "i")]);
    expect(outcome(r, "s1")).toBe("invalid");
    expect(where(r, "s1")).toBe("a");
  });

  it("ignores orders given to another faction's fleets", () => {
    const r = play(makeState([["c1", "cobalt", "e"]]), [move("c1", "d")]);
    expect(where(r, "c1")).toBe("e");
  });

  it("follows a fleet that leaves successfully", () => {
    const r = play(
      makeState([["s1", "solar", "d"], ["c1", "cobalt", "e"], ["c2", "cobalt", "f"]]),
      [move("s1", "e")],
      [move("c1", "f"), move("c2", "i")],
    );
    expect(where(r, "s1")).toBe("e");
    expect(where(r, "c1")).toBe("f");
    expect(where(r, "c2")).toBe("i");
  });

  it("blocks a fleet whose target can't be vacated", () => {
    const r = play(
      makeState([["s1", "solar", "d"], ["c1", "cobalt", "e"], ["c2", "cobalt", "f"]]),
      [move("s1", "e")],
      [move("c1", "f"), hold("c2")],
    );
    expect(outcome(r, "c1")).toBe("bounced");
    expect(outcome(r, "s1")).toBe("bounced");
    expect(where(r, "c1")).toBe("e");
  });

  it("lets a ring of fleets rotate", () => {
    // Solar owns enough worlds to keep all four fleets after the reinforcement step.
    const state = makeState(
      [["s1", "solar", "a"], ["s2", "solar", "b"], ["s3", "solar", "e"], ["s4", "solar", "d"]],
      { owners: { a: "solar", g: "solar", c: "solar", i: "solar", e: null } },
    );
    const r = play(state, [move("s1", "b"), move("s2", "e"), move("s3", "d"), move("s4", "a")]);
    expect([where(r, "s1"), where(r, "s2"), where(r, "s3"), where(r, "s4")]).toEqual(["b", "e", "d", "a"]);
  });

  it("stops friendly fleets from swapping places", () => {
    const r = play(makeState([["s1", "solar", "d"], ["s2", "solar", "e"]]), [move("s1", "e"), move("s2", "d")]);
    expect(outcome(r, "s1")).toBe("bounced");
    expect(outcome(r, "s2")).toBe("bounced");
  });
});

describe("support and combat", () => {
  it("destroys a defender beaten by a supported attack", () => {
    const r = play(
      makeState([["s1", "solar", "b"], ["s2", "solar", "d"], ["c1", "cobalt", "e"]]),
      [move("s1", "e"), support("s2", "b", "e")],
    );
    expect(outcome(r, "s1")).toBe("moved");
    expect(destroyed(r, "c1")).toBe(true);
    expect(r.state.fleets.some((f) => f.id === "c1")).toBe(false);
  });

  it("holds against an equal attack", () => {
    const r = play(makeState([["s1", "solar", "b"], ["c1", "cobalt", "e"]]), [move("s1", "e")]);
    expect(outcome(r, "s1")).toBe("bounced");
    expect(destroyed(r, "c1")).toBe(false);
  });

  it("uses hold support to beat a supported attack", () => {
    const r = play(
      makeState([["s1", "solar", "b"], ["s2", "solar", "d"], ["c1", "cobalt", "e"], ["c2", "cobalt", "f"]]),
      [move("s1", "e"), support("s2", "b", "e")],
      [hold("c1"), support("c2", "e")],
    );
    expect(outcome(r, "s1")).toBe("bounced");
    expect(outcome(r, "c2")).toBe("supported");
  });

  it("cuts support when the supporter is attacked", () => {
    const r = play(
      makeState([["s1", "solar", "b"], ["s2", "solar", "d"], ["c1", "cobalt", "e"], ["c2", "cobalt", "g"]]),
      [move("s1", "e"), support("s2", "b", "e")],
      [hold("c1"), move("c2", "d")],
    );
    expect(outcome(r, "s2")).toBe("cut");
    expect(outcome(r, "s1")).toBe("bounced");
    expect(destroyed(r, "c1")).toBe(false);
  });

  it("does not cut support with an attack from the system being attacked", () => {
    const r = play(
      makeState([["s1", "solar", "b"], ["s2", "solar", "d"], ["c1", "cobalt", "e"]]),
      [move("s1", "e"), support("s2", "b", "e")],
      [move("c1", "d")],
    );
    expect(outcome(r, "s2")).toBe("supported");
    expect(where(r, "s1")).toBe("e");
    expect(destroyed(r, "c1")).toBe(true);
  });

  it("marks support for an order that wasn't given as unmatched", () => {
    const r = play(makeState([["s1", "solar", "b"], ["s2", "solar", "d"]]), [hold("s1"), support("s2", "b", "e")]);
    expect(outcome(r, "s2")).toBe("unmatched");
  });

  it("bounces an even head-on clash", () => {
    const r = play(makeState([["s1", "solar", "d"], ["c1", "cobalt", "e"]]), [move("s1", "e")], [move("c1", "d")]);
    expect(outcome(r, "s1")).toBe("bounced");
    expect(outcome(r, "c1")).toBe("bounced");
  });

  it("wins a supported head-on clash and destroys the loser", () => {
    const r = play(
      makeState([["s1", "solar", "d"], ["s2", "solar", "b"], ["c1", "cobalt", "e"]]),
      [move("s1", "e"), support("s2", "d", "e")],
      [move("c1", "d")],
    );
    expect(where(r, "s1")).toBe("e");
    expect(destroyed(r, "c1")).toBe(true);
  });

  it("lets a third fleet into the system a head-on loser was aiming for", () => {
    const r = play(
      makeState([["s1", "solar", "d"], ["s2", "solar", "b"], ["s3", "solar", "g"], ["c1", "cobalt", "e"]]),
      [move("s1", "e"), support("s2", "d", "e"), move("s3", "d")],
      [move("c1", "d")],
    );
    expect(where(r, "s1")).toBe("e");
    expect(where(r, "s3")).toBe("d");
    expect(destroyed(r, "c1")).toBe(true);
  });

  it("won't let a faction's support destroy its own fleet", () => {
    const r = play(
      makeState([["s1", "solar", "e"], ["s2", "solar", "f"], ["c1", "cobalt", "b"]]),
      [hold("s1"), support("s2", "b", "e")],
      [move("c1", "e")],
    );
    expect(outcome(r, "c1")).toBe("bounced");
    expect(destroyed(r, "s1")).toBe(false);
  });

  it("won't let a fleet attack its own side", () => {
    const r = play(makeState([["s1", "solar", "d"], ["s2", "solar", "e"]]), [move("s1", "e"), hold("s2")]);
    expect(outcome(r, "s1")).toBe("bounced");
  });
});

describe("reinforcements, elimination and victory", () => {
  it("builds fleets on free home worlds, capital first", () => {
    const r = play(makeState([["s1", "solar", "b"], ["c1", "cobalt", "c"]]), [move("s1", "e")]);
    const builds = r.report.events.filter((e) => e.type === "build" && e.faction === "solar");
    expect(builds.map((b) => (b.type === "build" ? b.at : null))).toEqual(["a", "g"]);
    expect(r.state.fleets.filter((f) => f.faction === "solar")).toHaveLength(3);
  });

  it("disbands fleets beyond supply, starting away from owned worlds", () => {
    const state = makeState([["s1", "solar", "a"], ["s2", "solar", "h"]], {
      owners: { a: "solar", g: "cobalt", c: "cobalt", i: "cobalt", e: null },
    });
    const r = play(state);
    expect(r.report.events).toContainEqual({ type: "disband", fleet: "s2", faction: "solar", at: "h" });
    expect(where(r, "s1")).toBe("a");
  });

  it("eliminates a faction with no fleets and no worlds", () => {
    const state = makeState([["s1", "solar", "b"], ["s2", "solar", "d"], ["c1", "cobalt", "e"]], {
      owners: { a: "solar", g: "solar", c: "solar", i: "solar", e: "cobalt" },
    });
    const r = play(state, [move("s1", "e"), support("s2", "b", "e")]);
    expect(r.state.eliminated).toEqual(["cobalt"]);
    expect(r.state.status).toBe("finished");
    expect(r.state.winners).toEqual(["solar"]);
  });

  it("ends the game when a faction reaches the victory threshold", () => {
    const r = play(makeState([["s1", "solar", "b"], ["c1", "cobalt", "c"]], { victoryThreshold: 3 }), [move("s1", "e")]);
    expect(r.state.status).toBe("finished");
    expect(r.state.winners).toEqual(["solar"]);
    expect(r.state.round).toBe(1);
  });

  it("awards the game to the supply leader at the round limit, or a draw if tied", () => {
    const leader = play(makeState([["s1", "solar", "b"], ["c1", "cobalt", "c"]], { round: 5, maxRounds: 5 }), [move("s1", "e")]);
    expect(leader.state.winners).toEqual(["solar"]);

    const tied = play(makeState([["s1", "solar", "a"], ["c1", "cobalt", "c"]], { round: 5, maxRounds: 5 }));
    expect(tied.state.winners).toEqual(["solar", "cobalt"]);
  });

  it("advances the round and refuses to play a finished game", () => {
    const r = play(makeState([["s1", "solar", "a"], ["c1", "cobalt", "c"]]));
    expect(r.state.round).toBe(2);
    expect(() => play({ ...r.state, status: "finished" })).toThrow(/finished/);
  });
});

describe("state checks", () => {
  it("rejects two fleets in one system", () => {
    expect(() => assertConsistent(LAB, makeState([["s1", "solar", "a"], ["c1", "cobalt", "a"]]))).toThrow(/two fleets/);
  });

  it("rejects a state for another map", () => {
    expect(() => assertConsistent(THE_RIM, makeState([]))).toThrow(/map/);
  });

  it("does not modify the input state", () => {
    const state = makeState([["s1", "solar", "b"]]);
    const before = structuredClone(state);
    play(state, [move("s1", "e")]);
    expect(state).toEqual(before);
  });
});

describe("The Rim map", () => {
  it("is a valid, fully connected map", () => {
    expect(validateMap(THE_RIM)).toEqual([]);
  });

  it("is mirror-symmetric so every seat is fair", () => {
    const byPos = new Map(THE_RIM.systems.map((s) => [`${s.x},${s.y}`, s]));
    for (const s of THE_RIM.systems) {
      const mirror = byPos.get(`${THE_RIM.width - s.x},${s.y}`);
      expect(mirror, `${s.id} has no horizontal mirror`).toBeDefined();
      expect(mirror!.supply).toBe(s.supply);
    }
  });

  it.each([2, 3, 4] as const)("sets up a %i-player game", (players) => {
    const factions = (["solar", "cobalt", "viridian", "ultraviolet"] as FactionId[]).slice(0, players);
    const state = createGame(THE_RIM, { factions });
    expect(state.fleets).toHaveLength(players * 3);
    expect(state.victoryThreshold).toBe(11);
    expect(() => assertConsistent(THE_RIM, state)).not.toThrow();
  });

  it("plays a full round of holds without changing the board", () => {
    const state = createGame(THE_RIM, { factions: ["solar", "ultraviolet"] });
    const r = resolveRound(THE_RIM, state, {});
    expect(r.state.fleets).toEqual(state.fleets);
    expect(r.state.round).toBe(2);
  });
});
