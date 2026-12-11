import { describe, expect, it } from "vitest";
import { THE_RIM, parseMap, type FactionId, type GameState } from "../../engine";
import { checkCallsign } from "../players";
import { resultFor, resultsOf } from "../history";
import { claimSeat, newMatch, viewFor, lobbyView } from "../match-logic";

const NOW = 1_700_000_000_000;
const nova = { id: "p-nova", callsign: "Nova" };
const kite = { id: "p-kite", callsign: "Kite" };
const both: FactionId[] = ["solar", "ultraviolet"];

describe("callsigns", () => {
  it("accepts letters, digits, spaces, dashes and underscores", () => {
    expect(checkCallsign("  Red   Leader_7 ")).toEqual({ ok: true, callsign: "Red Leader_7", key: "red leader_7" });
  });

  it.each(["ab", "a".repeat(21), "-nova", "nova!", "<b>hi</b>", "nova_"])("rejects %j", (raw) => {
    expect(checkCallsign(raw).ok).toBe(false);
  });
});

describe("results", () => {
  const ended = (winners: FactionId[] | null) => ({ winners }) as GameState;

  it("calls one winner a win, several a draw, and everyone else a loss", () => {
    expect(resultFor(ended(["solar"]), "solar")).toBe("win");
    expect(resultFor(ended(["solar", "cobalt"]), "cobalt")).toBe("draw");
    expect(resultFor(ended(["solar"]), "ultraviolet")).toBe("loss");
    expect(resultFor(ended([]), "solar")).toBe("loss");
  });

  it("records signed-in commanders and skips guests", () => {
    const m = newMatch(THE_RIM, { mode: "online", factions: both, commanders: {}, creatorFaction: "solar" }, "ABC234", "h1", NOW, nova);
    const joined = claimSeat(m, "ultraviolet", "", "h2", NOW, null);
    const done = { ...joined, state: { ...joined.state, status: "finished" as const, winners: ["solar" as FactionId] } };
    expect(resultsOf(done)).toEqual([{ playerId: "p-nova", faction: "solar", result: "win", worlds: 3 }]);
  });
});

describe("seats and players", () => {
  const online = () => newMatch(THE_RIM, { mode: "online", factions: both, commanders: {}, creatorFaction: "solar" }, "ABC234", "h1", NOW, nova);

  it("names a signed-in commander after their callsign and keeps the map with the match", () => {
    const m = online();
    expect(m.seats[0]).toMatchObject({ commander: "Nova", playerId: "p-nova" });
    expect(m.map).toBe(THE_RIM);
    expect(m.recorded).toBe(false);
  });

  it("doesn't let one player take two seats", () => {
    expect(() => claimSeat(online(), "ultraviolet", "", "h2", NOW, nova)).toThrow(/already command a seat/);
    expect(claimSeat(online(), "ultraviolet", "", "h2", NOW, kite).seats[1]).toMatchObject({ commander: "Kite", playerId: "p-kite" });
  });

  it("doesn't tie local matches to a player", () => {
    const m = newMatch(THE_RIM, { mode: "local", factions: both, commanders: {} }, "ABC234", "h1", NOW, nova);
    expect(m.seats.every((s) => s.playerId === null)).toBe(true);
  });

  it("shows who is signed in, never the player id", () => {
    const m = online();
    const text = JSON.stringify([viewFor(m, ["solar"], new Set()), lobbyView(m)]);
    expect(text).not.toContain("p-nova");
    expect(viewFor(m, ["solar"], new Set()).seats.map((s) => s.signedIn)).toEqual([true, false]);
  });
});

describe("map validation", () => {
  const copy = () => structuredClone(THE_RIM) as unknown as Record<string, any>;

  it("accepts The Rim", () => {
    expect(parseMap(copy()).id).toBe("the-rim");
  });

  it.each([
    ["a lane to nowhere", (m: any) => m.lanes.push(["helios", "andromeda"]), /unknown system/],
    ["a duplicate lane", (m: any) => m.lanes.push(["corona", "helios"]), /listed twice/],
    ["a duplicate system", (m: any) => m.systems.push({ ...m.systems[0] }), /duplicate system/],
    ["a system off the canvas", (m: any) => (m.systems[0].x = 5000), /outside the map/],
    ["a faction with no capital", (m: any) => m.systems.forEach((s: any) => s.home === "solar" && delete s.capital), /exactly one capital/],
    ["an unreachable system", (m: any) => m.systems.push({ id: "lost", name: "Lost", x: 1, y: 1, supply: false, kind: "waypoint" }), /can't be reached/],
  ])("rejects %s", (_name, mutate, error) => {
    const m = copy();
    mutate(m);
    expect(() => parseMap(m)).toThrow(error);
  });
});
