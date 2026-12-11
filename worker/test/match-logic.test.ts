import { describe, expect, it } from "vitest";
import { THE_RIM, type FactionId } from "../../engine";
import {
  MatchError,
  claimSeat,
  factionsFor,
  lockOrders,
  newMatch,
  statusOf,
  unlockOrders,
  viewFor,
  waitingOn,
} from "../match-logic";

const NOW = 1_700_000_000_000;
const both: FactionId[] = ["solar", "ultraviolet"];

const local = () => newMatch(THE_RIM, { mode: "local", factions: both, commanders: {} }, "ABC234", "host", NOW);
const online = () =>
  newMatch(THE_RIM, { mode: "online", factions: both, commanders: { solar: "  Vale  " }, creatorFaction: "solar" }, "XYZ789", "solar-hash", NOW);

const fleetOf = (m: ReturnType<typeof local>, f: FactionId) => m.state.fleets.find((x) => x.faction === f)!;

describe("creating a match", () => {
  it("gives a local match's one token every seat", () => {
    const m = local();
    expect(statusOf(m)).toBe("playing");
    expect(factionsFor(m, "host")).toEqual(both);
    expect(m.seats.every((s) => s.claimed)).toBe(true);
  });

  it("seats only the creator in an online match, which waits in the lobby", () => {
    const m = online();
    expect(statusOf(m)).toBe("lobby");
    expect(factionsFor(m, "solar-hash")).toEqual(["solar"]);
    expect(m.seats.find((s) => s.faction === "solar")!.commander).toBe("Vale");
    expect(m.seats.find((s) => s.faction === "ultraviolet")!.claimed).toBe(false);
  });

  it("requires the creator's seat in an online match", () => {
    expect(() => newMatch(THE_RIM, { mode: "online", factions: both, commanders: {} }, "XYZ789", "h", NOW)).toThrow(MatchError);
  });

  it("stores token hashes, never an unknown token's factions", () => {
    expect(factionsFor(local(), "not-a-real-hash")).toEqual([]);
  });
});

describe("joining", () => {
  it("fills a seat and starts the match when the last seat is taken", () => {
    const m = claimSeat(online(), "ultraviolet", "Broker", "uv-hash", NOW);
    expect(statusOf(m)).toBe("playing");
    expect(factionsFor(m, "uv-hash")).toEqual(["ultraviolet"]);
  });

  it("refuses a seat that's taken, a faction not in the match and local matches", () => {
    expect(() => claimSeat(online(), "solar", "Thief", "h2", NOW)).toThrow(/already took/);
    expect(() => claimSeat(online(), "cobalt", "Nobody", "h2", NOW)).toThrow(/isn't in this match/);
    expect(() => claimSeat(local(), "solar", "X", "h2", NOW)).toThrow(MatchError);
  });
});

describe("sealed orders", () => {
  it("won't take orders before every seat is filled", () => {
    expect(() => lockOrders(THE_RIM, online(), ["solar"], { solar: [] }, NOW)).toThrow(/every seat/);
  });

  it("waits for every faction, then resolves once", () => {
    const m = claimSeat(online(), "ultraviolet", "Broker", "uv-hash", NOW);
    const solarFleet = fleetOf(m, "solar");
    const first = lockOrders(THE_RIM, m, ["solar"], { solar: [{ type: "hold", fleet: solarFleet.id }] }, NOW);
    expect(first.resolved).toBe(false);
    expect(waitingOn(first.match)).toEqual(["ultraviolet"]);

    const second = lockOrders(THE_RIM, first.match, ["ultraviolet"], { ultraviolet: [] }, NOW);
    expect(second.resolved).toBe(true);
    expect(second.match.state.round).toBe(2);
    expect(second.match.orders).toEqual({});
    expect(second.match.last?.previous.round).toBe(1);
  });

  it("never shows one seat's sealed orders to another", () => {
    const m = claimSeat(online(), "ultraviolet", "Broker", "uv-hash", NOW);
    const solarFleet = fleetOf(m, "solar");
    const { match } = lockOrders(THE_RIM, m, ["solar"], { solar: [{ type: "move", fleet: solarFleet.id, to: "kestrel" }] }, NOW);

    const theirs = viewFor(match, ["ultraviolet"], new Set());
    expect(theirs.yourOrders).toEqual({});
    expect(theirs.seats.find((s) => s.faction === "solar")!.locked).toBe(true);
    expect(JSON.stringify(theirs)).not.toContain("kestrel\"}");

    const mine = viewFor(match, ["solar"], new Set(["solar"]));
    expect(mine.yourOrders.solar).toHaveLength(1);
    expect(mine.seats.find((s) => s.faction === "solar")!.connected).toBe(true);
  });

  it("rejects orders for a faction the connection doesn't command", () => {
    const m = claimSeat(online(), "ultraviolet", "Broker", "uv-hash", NOW);
    expect(() => lockOrders(THE_RIM, m, ["ultraviolet"], { solar: [] }, NOW)).toThrow(/don't command/);
  });

  it("drops orders aimed at another faction's fleets", () => {
    const m = local();
    const enemy = fleetOf(m, "ultraviolet");
    const { match } = lockOrders(THE_RIM, m, both, { solar: [{ type: "hold", fleet: enemy.id }] }, NOW);
    expect(match.orders.solar).toEqual([]);
  });

  it("lets a commander unlock and change their mind before the round resolves", () => {
    const m = local();
    const { match } = lockOrders(THE_RIM, m, both, { solar: [] }, NOW);
    const unlocked = unlockOrders(match, both, "solar", NOW);
    expect(waitingOn(unlocked)).toEqual(both);
    expect(() => unlockOrders(match, ["ultraviolet"], "solar", NOW)).toThrow(/don't command/);
  });
});
