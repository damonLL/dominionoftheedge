// Chapter 2: match history and the leaderboard.
//
// When an online match ends, its Durable Object writes the result to D1, the
// source of truth, then publishes a fresh leaderboard to Workers KV. Reading
// the leaderboard is far more common than changing it, which is the case KV
// is built for: the title screen reads the published copy instead of running
// the GROUP BY query for every visitor.

import { supplyCounts, type FactionId, type GameState } from "../engine";
import type { Leaderboard, LeaderboardRow, MatchResult } from "../shared/api";
import { isRanked, type MatchRecord } from "./match-logic";
import { SQL } from "./sql";
import type { Tracer } from "./trace";

export const LEADERBOARD_KEY = "leaderboard";

/** More than one winner means a draw (see GameState.winners). */
export function resultFor(state: GameState, faction: FactionId): MatchResult {
  const winners = state.winners ?? [];
  if (!winners.includes(faction)) return "loss";
  return winners.length === 1 ? "win" : "draw";
}

/**
 * The signed-in commanders of a finished match and how each one did. Guests aren't recorded.
 * Chapter 4: neither are matches with AI seats, so nobody can collect wins against them.
 */
export function resultsOf(m: MatchRecord): { playerId: string; faction: FactionId; result: MatchResult; worlds: number }[] {
  if (!isRanked(m)) return [];
  const counts = supplyCounts(m.state);
  return m.seats.flatMap((s) =>
    s.playerId ? [{ playerId: s.playerId, faction: s.faction, result: resultFor(m.state, s.faction), worlds: counts[s.faction] }] : [],
  );
}

// #region snippet:record-result
/** Safe to call twice: every insert skips rows that already exist for this match code. */
export async function recordResult(env: Env, m: MatchRecord, trace: Tracer): Promise<void> {
  const rows = resultsOf(m);
  if (rows.length === 0) {
    trace.step("Durable Object", isRanked(m) ? "No signed-in commanders" : "Not recorded", isRanked(m) ? "guest matches aren't recorded" : "matches with AI seats aren't ranked");
    return;
  }
  // A batch runs as one transaction: the match and its players are stored together or not at all.
  await trace.timeAsync(
    "D1",
    "Recorded the result",
    () =>
      env.DB.batch([
        env.DB.prepare(SQL.insertMatch).bind(m.code, m.state.mapId, m.state.round, Date.now()),
        ...rows.map((r) => env.DB.prepare(SQL.insertMatchPlayer).bind(m.code, r.playerId, r.faction, r.result, r.worlds)),
      ]),
    () => `${rows.length + 1} statements in one batch`,
  );
  await publishLeaderboard(env, trace);
}

export async function publishLeaderboard(env: Env, trace: Tracer): Promise<Leaderboard> {
  const { results } = await trace.timeAsync(
    "D1",
    "Ran the leaderboard query",
    () => env.DB.prepare(SQL.leaderboard).all<LeaderboardRow>(),
    (r) => `${r.results.length} commanders`,
  );
  const board: Leaderboard = { rows: results, publishedAt: Date.now() };
  await trace.timeAsync("KV", "Published the leaderboard", () => env.CONTENT.put(LEADERBOARD_KEY, JSON.stringify(board)), () =>
    "other data centres see it within about a minute",
  );
  return board;
}
// #endregion
