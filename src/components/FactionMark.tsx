// Shapes that identify each faction without relying on colour.
// Marks are drawn in a unit box (about -1..1) and scaled; ship hulls are in pixels.

import type { FactionId } from "../../engine";
import { usePalette } from "../prefs";

export const MARK_NAMES: Record<FactionId, string> = {
  solar: "triangle",
  cobalt: "diamond",
  viridian: "hexagon",
  ultraviolet: "crescent",
};

const MARKS: Record<FactionId, string> = {
  solar: "M0,-1.05 L1,0.8 L-1,0.8 Z",
  cobalt: "M0,-1.1 L0.85,0 L0,1.1 L-0.85,0 Z",
  viridian: "M0,-1 L0.87,-0.5 L0.87,0.5 L0,1 L-0.87,0.5 L-0.87,-0.5 Z",
  ultraviolet: "M0.65,-0.76 A1,1 0 1,0 0.65,0.76 A0.8,0.8 0 1,1 0.65,-0.76 Z",
};

/** Ship silhouettes, nose pointing up, roughly 24 x 25 px. */
export const HULLS: Record<FactionId, string> = {
  // Delta wing
  solar: "M0,-14 L10,9 L0,4.5 L-10,9 Z",
  // Winged diamond
  cobalt: "M0,-14 L5,-3 L12,5 L5,4 L0,11 L-5,4 L-12,5 L-5,-3 Z",
  // Rounded seed pod
  viridian: "M0,-14 C6,-8 9,-1 8,4 C7,9 3,11 0,11 C-3,11 -7,9 -8,4 C-9,-1 -6,-8 0,-14 Z",
  // Forked, twin-pronged hull
  ultraviolet: "M-9,-13 L-3,-4 L0,-9 L3,-4 L9,-13 L7,9 L0,5 L-7,9 Z",
};

/** A faction mark inside an existing SVG. */
export function MarkPath(props: { faction: FactionId; size: number; x?: number; y?: number; className?: string; fill?: string }) {
  const { faction, size, x = 0, y = 0, className, fill } = props;
  return <path d={MARKS[faction]} transform={`translate(${x} ${y}) scale(${size})`} className={className} fill={fill} />;
}

/** A standalone faction mark for HTML contexts (lists, labels, buttons). */
export function FactionMark({ faction, size = 12, className }: { faction: FactionId; size?: number; className?: string }) {
  const palette = usePalette();
  return (
    <svg viewBox="-1.3 -1.3 2.6 2.6" width={size} height={size} className={`fmark ${className ?? ""}`} aria-hidden="true">
      <path d={MARKS[faction]} fill={palette.faction[faction]} stroke="#04060c" strokeWidth="0.18" strokeLinejoin="round" />
    </svg>
  );
}
