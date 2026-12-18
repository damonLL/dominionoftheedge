import type { OrderResult, RoundReport } from "../engine";
import { resultFor } from "./history";
import type { MatchRecord } from "./match-logic";

function describe({ from, order }: OrderResult): string {
  if (order.type === "hold") return `${from} hold`;
  if (order.type === "move") return `${from} move ${order.to}`;
  return `${from} support ${order.target}${order.to ? ` to ${order.to}` : ""}`;
}

// #region snippet:analytics-orders
/** One point per resolved fleet. At the end, one more per faction for its whole opening. */
export function writeOrders(dataset: AnalyticsEngineDataset, m: MatchRecord, report: RoundReport, opening?: RoundReport) {
  const mode = m.tournament ? "tournament" : m.mode;
  const indexes = [m.state.mapId];
  for (const order of report.orders) {
    dataset.writeDataPoint({
      indexes, blobs: ["order", mode, order.faction, describe(order), order.outcome, order.order.type],
      doubles: [report.round, order.strength, Number(order.destroyed)],
    });
  }
  if (!opening || m.state.status !== "finished") return;
  for (const faction of m.state.factions) {
    const moves = opening.orders.filter((o) => o.faction === faction).map(describe).sort();
    if (!moves.length) continue;
    const result = resultFor(m.state, faction);
    dataset.writeDataPoint({
      indexes, blobs: ["opening", mode, faction, moves.join("; "), result],
      doubles: [Number(result === "win")],
    });
  }
}
// #endregion
