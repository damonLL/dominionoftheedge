import type { StarMap } from "./types";
import { parseMap } from "./validate";
import theRim from "../maps/the-rim.json";

// "The Rim": the default map. Four factions start in the corners, each with
// three home worlds and fleets. Neutral supply worlds sit between them, and
// The Edge, a contested nexus, sits in the middle.
//
// The layout is mirrored left/right and top/bottom so every seat is equal.
// Canvas: 1280 x 1000. Each faction's capital is listed first in its corner.
//
// Chapter 2: the map data lives in maps/the-rim.json. The Worker reads the
// published copy from Workers KV, so a map can change without a deploy; this
// bundled copy is the fallback when KV has nothing (see worker/maps.ts).

export const THE_RIM: StarMap = parseMap(theRim);

export const MAPS: Record<string, StarMap> = {
  [THE_RIM.id]: THE_RIM,
};
