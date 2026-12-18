import { expect, it } from "vitest";
import { THE_RIM } from "../../engine";
import { writeOrders } from "../analytics";
import { factionsFor, lockOrders, newDuel, openDuel, resolveAtDeadline, statusOf } from "../match-logic";

const duel = () => newDuel({
  map: THE_RIM, id: "cup", stage: 1, slot: 1, code: "ABC234",
  rules: { size: 4, maxRounds: 2, deadlineMinutes: 5, origin: "https://game.example" },
  solar: { id: "player-a", callsign: "Nova", seed: 1 },
  cobalt: { id: "player-b", callsign: "Kite", seed: 4 },
}, 100);

it("starts both clocks without a visit and reserves seats by player ID", () => {
  const game = duel();
  expect(statusOf(game)).toBe("playing");
  expect(game.tokens).toEqual([]);
  expect(() => openDuel(game, "solar", undefined, "hash")).toThrow();
  expect(() => openDuel(game, "cobalt", "player-a", "hash")).toThrow();
  const joined = openDuel(game, "solar", "player-a", "old");
  const back = openDuel(joined, "solar", "player-a", "new");
  expect(factionsFor(back, "old")).toEqual([]);
  expect(factionsFor(back, "new")).toEqual(["solar"]);
  expect(back.deadline?.at).toBe(300100);
  const second = resolveAtDeadline(THE_RIM, back, 300100)!.match;
  expect(resolveAtDeadline(THE_RIM, second, 600100)!.match.state.status).toBe("finished");
});

it("counts each resolved order and each complete opening once, without player or match data", () => {
  const hold = (game: ReturnType<typeof duel>) => lockOrders(THE_RIM, game, ["solar", "cobalt"], { solar: [], cobalt: [] }, 101).match;
  const first = hold(duel());
  const last = hold(first);
  const points: AnalyticsEngineDataPoint[] = [];
  const dataset = { writeDataPoint: (p?: AnalyticsEngineDataPoint) => { if (p) points.push(p); } };
  writeOrders(dataset, first, first.last!.report);
  writeOrders(dataset, last, last.last!.report, first.last!.report);
  expect(points.filter((p) => p.blobs?.[0] === "order")).toHaveLength(first.last!.report.orders.length + last.last!.report.orders.length);
  const openings = points.filter((p) => p.blobs?.[0] === "opening");
  expect(openings).toHaveLength(2);
  expect(openings[0]?.blobs).toEqual(["opening", "tournament", "solar", expect.stringContaining("helios hold"), "draw"]);
  expect(openings[0]?.doubles).toEqual([0]);
  expect(JSON.stringify(points)).not.toMatch(/player-|Nova|Kite|ABC234/);
});
