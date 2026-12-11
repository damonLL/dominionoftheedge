import type { Faction, FactionId } from "./types";

// Default colours match the "standard" palette in src/prefs.ts, chosen to stay
// distinguishable with protanopia, deuteranopia and tritanopia. The UI can
// swap palettes; anything else (emails, share images) should use these.
export const FACTIONS: Record<FactionId, Faction> = {
  solar: {
    id: "solar",
    name: "Solar Directorate",
    short: "Solar",
    color: "#fe6100",
    motto: "Light reaches everything.",
  },
  cobalt: {
    id: "cobalt",
    name: "Cobalt Republic",
    short: "Cobalt",
    color: "#66ccee",
    motto: "Order across the deep.",
  },
  viridian: {
    id: "viridian",
    name: "Viridian Collective",
    short: "Viridian",
    color: "#c8f560",
    motto: "What grows, endures.",
  },
  ultraviolet: {
    id: "ultraviolet",
    name: "Ultraviolet Syndicate",
    short: "Ultraviolet",
    color: "#9d7bff",
    motto: "Unseen. Unstoppable.",
  },
};

export const FACTION_IDS = Object.keys(FACTIONS) as FactionId[];

/** Recommended seating so smaller games stay balanced on the four-corner map. */
export const DEFAULT_SEATING: Record<2 | 3 | 4, FactionId[]> = {
  2: ["solar", "ultraviolet"],
  3: ["solar", "cobalt", "viridian"],
  4: ["solar", "cobalt", "viridian", "ultraviolet"],
};
