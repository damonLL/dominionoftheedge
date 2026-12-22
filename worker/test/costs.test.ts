import { expect, it } from "vitest";
import { costSeries, costItems, renderCosts } from "../costs";

it("keeps missing readings distinct from zero and uses UTC boundaries across months", async () => {
  const now = Date.UTC(2027, 0, 1, 0, 2);
  const days = costSeries(now, [
    { day: "2026-12-31", collected_at: now, metrics: JSON.stringify({ requests: 1000000, cpu: 1000000, kvRead: 0, queue: 1000000, dbBytes: 1e9 }) },
  ], [{ day: "2026-12-31", neurons: 1000, turns: 10 }]);
  expect(days[0]?.day).toBe("2027-01-01");
  const rows = costItems(days[1]!);
  const cost = (name: string) => rows.find((r) => r.name === name)?.usd;
  expect(cost("Workers")).toBeCloseTo(0.32, 7);
  expect(cost("Workers AI")).toBeCloseTo(0.011, 7);
  expect(cost("D1")).toBeCloseTo(0.75 / 31, 7);
  expect(cost("Queues")).toBeCloseTo(0.40, 7);
  expect(cost("Workers KV")).toBe(0);
  expect(cost("R2")).toBeNull();
  expect(String(await renderCosts(days, true))).not.toMatch(/<script|<link|@import|url\(http|src="http/);
});
