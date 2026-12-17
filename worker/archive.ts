// Chapter 3: replays of finished matches, stored in R2.
//
// While a match is played, its Durable Object keeps each round's report under
// its own storage key. When the match ends, the object puts them together into
// one JSON file and writes it to R2, which is built for files like this: written
// once, then downloaded by anyone with the link, with no egress fees.

import type { GameState, RoundReport, StarMap } from "../engine";
import type { Replay } from "../shared/match";
import type { MatchRecord } from "./match-logic";
import type { Tracer } from "./trace";

export const replayKey = (code: string) => `replays/${code}.json`;

/** Nothing secret goes in: no seat tokens, reply addresses or player IDs, only what every commander saw. */
export function buildReplay(m: MatchRecord, map: StarMap, initial: GameState | null, rounds: RoundReport[], finishedAt: number): Replay {
  const sorted = [...rounds].sort((a, b) => a.round - b.round);
  return {
    format: "dominion-of-the-edge/replay",
    version: 1,
    code: m.code,
    mode: m.mode,
    createdAt: m.createdAt,
    finishedAt,
    deadlineMinutes: m.deadline?.minutes ?? null,
    map,
    seats: m.seats.map((s) => ({ faction: s.faction, commander: s.commander, ...(s.ai ? { ai: true } : {}) })),
    initial,
    // Matches started before Chapter 3 didn't keep every round, only the last one.
    rounds: sorted.length ? sorted : m.last ? [m.last.report] : [],
    final: m.state,
  };
}

// #region snippet:r2-put
export async function storeReplay(env: Env, replay: Replay, trace: Tracer): Promise<void> {
  const body = JSON.stringify(replay);
  await trace.timeAsync(
    "R2",
    `Archived the replay as ${replayKey(replay.code)}`,
    () =>
      env.ARCHIVE.put(replayKey(replay.code), body, {
        httpMetadata: { contentType: "application/json", contentDisposition: `attachment; filename="dominion-${replay.code}.json"` },
        customMetadata: { rounds: String(replay.rounds.length), winners: (replay.final.winners ?? []).join(",") },
      }),
    () => `${(body.length / 1024).toFixed(1)} KB, ${replay.rounds.length} rounds`,
  );
}
// #endregion
