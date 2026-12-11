// Every map in maps/ must pass the engine's checks before it's published to
// KV. `npm run maps:publish` runs this file first and stops if it fails.

import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createGame, parseMap } from "../../engine";

const files = readdirSync("maps").filter((f) => f.endsWith(".json"));

describe.each(files)("maps/%s", (file) => {
  const raw = JSON.parse(readFileSync(`maps/${file}`, "utf8")) as unknown;

  it("is a valid map", () => {
    expect(() => parseMap(raw)).not.toThrow();
  });

  it("is named after its file", () => {
    expect(`${parseMap(raw).id}.json`).toBe(file);
  });

  it("can start a four-faction game", () => {
    const game = createGame(parseMap(raw), { factions: ["solar", "cobalt", "viridian", "ultraviolet"] });
    expect(game.fleets.length).toBeGreaterThan(0);
  });
});
