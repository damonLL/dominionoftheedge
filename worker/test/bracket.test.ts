import { describe, expect, it } from "vitest";
import { advance, decide, seedBracket } from "../bracket";

describe("single elimination", () => {
  it("keeps both halves apart even after an upset", () => {
    const first = seedBracket(8);
    expect(first.flatMap((g) => [g.solar, g.cobalt])).toEqual([1, 8, 4, 5, 2, 7, 3, 6]);
    const semis = advance(first, [8, 4, 2, 3]);
    expect(semis.games).toEqual([{ solar: 8, cobalt: 4 }, { solar: 2, cobalt: 3 }]);
    const final = advance(semis.games, [8, 2]);
    expect(final.champion).toBeNull();
    expect(decide(final.games[0]!, ["cobalt", "solar"])).toEqual({ draw: true, winner: 2 });
    expect(advance(final.games, [2])).toEqual({ games: [], champion: 2 });
  });

  it("advances the actual winner ahead of the higher seed", () => {
    const [a, b] = seedBracket(4);
    expect(decide(a!, ["cobalt"])).toEqual({ winner: 4, draw: false });
    expect(decide(b!, ["solar"]).winner).toBe(2);
  });

  it("rejects partial, misplaced and foreign results", () => {
    expect(() => seedBracket(5)).toThrow();
    const games = seedBracket(4);
    expect(() => advance(games, [1])).toThrow();
    expect(() => advance(games, [2, 1])).toThrow();
    expect(() => decide(games[0]!, null)).toThrow();
    expect(() => decide(games[0]!, ["viridian"])).toThrow();
  });
});
