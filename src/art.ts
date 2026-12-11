// Art lookup. Painted images live in src/assets/art/ (produced from art/raw/
// by `npm run art`). Anything missing falls back to procedural SVG art, so
// the game always renders.

import type { SystemId } from "../engine";

const files = import.meta.glob<string>("./assets/art/*.webp", { eager: true, query: "?url", import: "default" });

export function artUrl(name: string): string | undefined {
  return files[`./assets/art/${name}.webp`];
}

export type PlanetType = "molten" | "ocean" | "jungle" | "crystal" | "ice" | "desert" | "gas" | "barren";

/** Light, mid and shadow colours for the procedural planet gradients. */
export const PLANET_PALETTE: Record<PlanetType, [string, string, string]> = {
  molten: ["#ffd27a", "#ff7a2b", "#4a1208"],
  ocean: ["#c4ebff", "#2f7fd0", "#081a40"],
  jungle: ["#dcffb4", "#3fa968", "#0b2e1e"],
  crystal: ["#f3d4ff", "#9a5cd6", "#22093a"],
  ice: ["#ffffff", "#a8d8e0", "#20404e"],
  desert: ["#ffd1a1", "#c2602b", "#331206"],
  gas: ["#fff0cf", "#e0a45c", "#3e220f"],
  barren: ["#ebe6da", "#8a8f94", "#1e2126"],
};

export const PLANET_OF: Record<SystemId, PlanetType> = {
  helios: "molten", corona: "desert", ember: "gas",
  azura: "ocean", tidewell: "gas", frostline: "ice",
  verdance: "jungle", arbor: "ocean", fernhollow: "jungle",
  umbra: "crystal", nocturne: "barren", violet: "crystal",
  kestrel: "desert", halcyon: "ice", orchard: "jungle", prism: "crystal",
  zenith: "gas", nadir: "barren", meridian: "ocean", equinox: "molten",
};

/** Small deterministic random number generator, so the starfield is the same every visit. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
