import type { FactionId } from "../engine";

export type Pair = { solar: number; cobalt: number };

/** Seeds are registration numbers. The two highest seeds meet only in the final. */
export function seedBracket(size: number): Pair[] {
  if (size !== 4 && size !== 8) throw new Error("A bracket needs four or eight commanders");
  return pair(size === 4 ? [1, 4, 2, 3] : [1, 8, 4, 5, 2, 7, 3, 6]);
}

function pair(seeds: number[]): Pair[] {
  return Array.from({ length: seeds.length / 2 }, (_, i) => ({ solar: seeds[2 * i]!, cobalt: seeds[2 * i + 1]! }));
}

/** A draw stays a draw on the leaderboard. Only the bracket needs a tiebreak. */
export function decide(game: Pair, winners: FactionId[] | null) {
  if (!winners || winners.some((f) => f !== "solar" && f !== "cobalt")) throw new Error("Missing or invalid duel result");
  const draw = !winners.length || (winners.includes("solar") && winners.includes("cobalt"));
  const winner = draw ? Math.min(game.solar, game.cobalt) : winners[0] === "solar" ? game.solar : game.cobalt;
  return { winner, draw };
}

/** Keep bracket order even if the last match finishes first. */
export function advance(games: Pair[], winners: number[]) {
  if (!games.length || winners.length !== games.length || games.some((g, i) => g.solar !== winners[i] && g.cobalt !== winners[i])) {
    throw new Error("Each match must send one of its own commanders");
  }
  if (new Set(winners).size !== winners.length) throw new Error("Duplicate winner");
  return winners.length === 1 ? { champion: winners[0]!, games: [] } : { champion: null, games: pair(winners) };
}
