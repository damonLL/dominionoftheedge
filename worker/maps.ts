// Chapter 2: maps live in Workers KV, under keys like "map:the-rim".
//
// `npm run maps:publish` checks maps/the-rim.json and uploads it, so changing a map is one KV
// write and no deploy. The Worker reads the published copy, checks it like
// any other input, and falls back to the copy bundled into the Worker when KV
// has nothing (a fresh account, or local dev before you've published).

import { MAPS, parseMap, type StarMap } from "../engine";
import type { Tracer } from "./trace";

export const DEFAULT_MAP = "the-rim";
export const mapKey = (id: string) => `map:${id}`;

// #region snippet:kv-map
export async function loadMap(env: Env, id: string, trace: Tracer): Promise<StarMap> {
  const raw = await trace.timeAsync(
    "KV",
    `Read ${mapKey(id)}`,
    // cacheTtl keeps a copy in this data centre for 60 seconds, so most reads never leave it.
    () => env.CONTENT.get(mapKey(id), { type: "json", cacheTtl: 60 }),
    (v) => (v ? "found the published map" : "not published yet"),
  );
  if (raw) {
    try {
      return parseMap(raw);
    } catch (err) {
      trace.step("Worker", "The published map failed validation", err instanceof Error ? err.message : String(err));
    }
  }
  const bundled = MAPS[id];
  if (!bundled) throw new Error(`No map ${id} in KV or in the bundle`);
  trace.step("Worker", "Used the map bundled into the Worker", "maps/the-rim.json at deploy time");
  return bundled;
}
// #endregion
