// Display preferences: colour palette, contrast, motion and CRT effects.
// Saved in localStorage and applied as data attributes on <html> so CSS can react.
//
// Colour is never the only signal in this game. Every faction also has its
// own ship silhouette and mark, and every outcome has an icon or line style.
// The palettes below were chosen by simulating protanopia, deuteranopia and
// tritanopia (Machado et al. 2009) and maximising the OKLab distance between
// the four faction colours. See docs/accessibility.md.

import { useSyncExternalStore } from "react";
import type { FactionId } from "../engine";

export type PaletteId = "standard" | "redgreen" | "blueyellow";

export interface Palette {
  id: PaletteId;
  label: string;
  description: string;
  faction: Record<FactionId, string>;
  danger: string;
}

export const PALETTES: Record<PaletteId, Palette> = {
  standard: {
    id: "standard",
    label: "Standard",
    description: "Distinguishable with every common type of colour blindness. The default.",
    faction: { solar: "#fe6100", cobalt: "#66ccee", viridian: "#c8f560", ultraviolet: "#9d7bff" },
    danger: "#ff8fab",
  },
  redgreen: {
    id: "redgreen",
    label: "Red-green",
    description: "Tuned for protanopia and deuteranopia, the most common types.",
    faction: { solar: "#fe6100", cobalt: "#9ad1ff", viridian: "#c8f560", ultraviolet: "#9d7bff" },
    danger: "#ff1f8e",
  },
  blueyellow: {
    id: "blueyellow",
    label: "Blue-yellow",
    description: "Tuned for tritanopia.",
    faction: { solar: "#ffb000", cobalt: "#9ad1ff", viridian: "#009e73", ultraviolet: "#ee3377" },
    danger: "#ff3df2",
  },
};

export interface Prefs {
  palette: PaletteId;
  highContrast: boolean;
  reduceMotion: boolean;
  crt: boolean;
}

const KEY = "doe:prefs";
const listeners = new Set<() => void>();

function initial(): Prefs {
  const systemReduce = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const systemContrast = typeof matchMedia === "function" && matchMedia("(prefers-contrast: more)").matches;
  const defaults: Prefs = { palette: "standard", highContrast: systemContrast, reduceMotion: systemReduce, crt: !systemContrast };
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<Prefs> | null;
    if (saved && saved.palette && !(saved.palette in PALETTES)) delete saved.palette;
    return { ...defaults, ...saved };
  } catch {
    return defaults;
  }
}

let prefs: Prefs = initial();
apply(prefs);

export function setPrefs(update: Partial<Prefs>): void {
  prefs = { ...prefs, ...update };
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    // Private browsing can block storage; the setting still applies for this visit.
  }
  apply(prefs);
  for (const l of listeners) l();
}

export function usePrefs(): Prefs {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => prefs,
  );
}

export function usePalette(): Palette {
  return PALETTES[usePrefs().palette];
}

function apply(p: Prefs): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.dataset.palette = p.palette;
  root.dataset.contrast = p.highContrast ? "high" : "normal";
  root.dataset.motion = p.reduceMotion ? "reduce" : "full";
  root.dataset.crt = p.crt ? "on" : "off";
  const palette = PALETTES[p.palette];
  root.style.setProperty("--danger", palette.danger);
  for (const [f, color] of Object.entries(palette.faction)) root.style.setProperty(`--f-${f}`, color);
}
