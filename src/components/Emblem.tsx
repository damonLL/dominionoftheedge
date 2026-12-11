import type { FactionId } from "../../engine";
import { artUrl } from "../art";
import { usePalette } from "../prefs";

const CREAM = "#efe4cf";

/** Faction insignia. Uses painted art at large sizes when available, crisp SVG otherwise. */
export function Emblem({ faction, size = 40, className }: { faction: FactionId; size?: number; className?: string }) {
  const palette = usePalette();
  const color = palette.faction[faction];
  // Painted emblems use the standard colours, so the other palettes use the SVG version to stay consistent.
  const painted = size >= 96 && palette.id === "standard" ? artUrl(`emblem-${faction}`) : undefined;
  if (painted) {
    return <img src={painted} width={size} height={size} alt="" className={`emblem emblem--art ${className ?? ""}`} />;
  }
  return (
    <svg viewBox="-50 -50 100 100" width={size} height={size} className={`emblem ${className ?? ""}`} aria-hidden="true">
      <circle r="46" fill="#0b1122" stroke={color} strokeWidth="3" />
      <circle r="40" fill="none" stroke={color} strokeOpacity=".35" strokeWidth="1" strokeDasharray="2 4" />
      {GLYPHS[faction](color)}
    </svg>
  );
}

const GLYPHS: Record<FactionId, (color: string) => React.ReactNode> = {
  solar: (c) => (
    <g>
      {Array.from({ length: 8 }, (_, i) => (
        <polygon key={i} points="0,-34 6,-20 -6,-20" fill={i % 2 ? CREAM : c} transform={`rotate(${i * 45})`} />
      ))}
      <circle r="14" fill={c} />
      <circle r="8" fill={CREAM} opacity=".9" />
      <rect x="-30" y="22" width="60" height="4" fill={CREAM} />
    </g>
  ),
  cobalt: (c) => (
    <g>
      <path d="M-34,6 L-12,-4 L-12,6 Z M34,6 L12,-4 L12,6 Z" fill={CREAM} />
      <circle r="24" fill="none" stroke={c} strokeWidth="3" />
      <polygon points="0,-28 15,0 0,28 -15,0" fill={c} />
      <polygon points="0,-16 8,0 0,16 -8,0" fill={CREAM} />
    </g>
  ),
  viridian: (c) => (
    <g>
      <polygon points="0,-34 29,-17 29,17 0,34 -29,17 -29,-17" fill="none" stroke={c} strokeWidth="3" />
      <path d="M0,22 C-18,8 -16,-14 0,-24 C16,-14 18,8 0,22 Z" fill={c} />
      <path d="M0,18 C2,6 -2,-6 0,-18" stroke={CREAM} strokeWidth="2.5" fill="none" />
      <path d="M0,4 C6,0 9,-4 10,-9 M0,-4 C-6,-8 -8,-12 -9,-15" stroke={CREAM} strokeWidth="2" fill="none" />
    </g>
  ),
  ultraviolet: (c) => (
    <g>
      <path d="M-30,-14 A34,34 0 1,0 30,-14 A28,28 0 1,1 -30,-14 Z" fill={c} opacity=".85" />
      <path d="M-26,0 Q0,-24 26,0 Q0,24 -26,0 Z" fill="#0b1122" stroke={CREAM} strokeWidth="2.5" />
      <polygon points="0,-10 9,6 -9,6" fill={c} stroke={CREAM} strokeWidth="1.5" />
    </g>
  ),
};
