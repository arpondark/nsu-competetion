import type { CriticalSite, DmaAssessment } from "@/lib/types";

/** One District Metered Area as drawn on the map. */
export interface MapArea {
  dma_id: string;
  name: string;
  zone: string;
  lat: number;
  lng: number;
  boundary: GeoJSON.Polygon | GeoJSON.MultiPolygon | null;
  assessment?: DmaAssessment;
  criticalSites?: CriticalSite[];
}

export interface MapViewProps {
  areas: MapArea[];
  selectedId: string | null;
  onSelect: (dmaId: string) => void;
  /** Reduced motion: jump instead of animating pans. */
  reduceMotion: boolean;
}

/** Dhaka, used before any area is known. */
export const DHAKA_CENTER = { lat: 23.7808, lng: 90.3993 };

export interface Tone {
  color: string;
  fill: string;
  /** Never colour alone: every tone carries a word. */
  label: string;
}

const TONES = {
  high: { color: "#B72B2B", fill: "#B72B2B", label: "High · 70+" },
  elevated: { color: "#9A4A08", fill: "#9A4A08", label: "Elevated · 40–69" },
  lower: { color: "#08796F", fill: "#08796F", label: "Lower · below 40" },
  none: { color: "#536579", fill: "#536579", label: "Score unavailable" },
} satisfies Record<string, Tone>;

export const LEGEND: Tone[] = Object.values(TONES);

export function toneFor(a?: DmaAssessment): Tone {
  if (!a || a.pending || a.priority_score == null) return TONES.none;
  if (a.priority_score >= 70) return TONES.high;
  if (a.priority_score >= 40) return TONES.elevated;
  return TONES.lower;
}

/** GeoJSON rings ([lng, lat]) → one array of {lat, lng} per ring. */
export function boundaryRings(
  g: GeoJSON.Polygon | GeoJSON.MultiPolygon | null
): { lat: number; lng: number }[][] {
  if (!g) return [];
  const polys = g.type === "Polygon" ? [g.coordinates] : g.coordinates;
  return polys.flatMap((rings) => rings.map((ring) => ring.map(([lng, lat]) => ({ lat, lng }))));
}

export function areaBounds(areas: MapArea[]) {
  const pts = areas.flatMap((a) => [{ lat: a.lat, lng: a.lng }, ...boundaryRings(a.boundary).flat()]);
  if (!pts.length) return null;
  return {
    south: Math.min(...pts.map((p) => p.lat)),
    north: Math.max(...pts.map((p) => p.lat)),
    west: Math.min(...pts.map((p) => p.lng)),
    east: Math.max(...pts.map((p) => p.lng)),
  };
}

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Pin markup shared by both map providers: rank in a disc, short id underneath. */
export function pinHtml(area: MapArea, selected: boolean): string {
  const tone = toneFor(area.assessment);
  const rank = area.assessment && !area.assessment.pending ? String(area.assessment.rank) : "–";
  const ring = selected ? `box-shadow:0 0 0 3px #FFFFFF,0 0 0 6px #08796F;` : "box-shadow:0 1px 3px rgba(38,52,59,.35);";
  // 80px wide; the disc centre (40px, 15px) is the anchor point in both providers.
  return `<div class="dma-pin" style="width:80px;display:flex;flex-direction:column;align-items:center;gap:3px;cursor:pointer">
    <div style="width:30px;height:30px;border-radius:9999px;background:${tone.fill};border:2px solid #FFFFFF;${ring}
      color:#FFFFFF;font:700 13px/26px var(--font-inter),system-ui,sans-serif;text-align:center;font-variant-numeric:tabular-nums">${escapeHtml(rank)}</div>
    ${selected ? `<div style="padding:1px 6px;border-radius:4px;background:white;color:#172b3d;font:700 11px/16px var(--font-inter),system-ui,sans-serif;white-space:nowrap">${escapeHtml(area.dma_id.replace("DMA-", ""))}</div>` : ""}
  </div>`;
}

/** Pin box size and the point (disc centre) that sits on the coordinate. */
export const PIN_SIZE = { width: 80, height: 52 } as const;
export const PIN_ANCHOR = { x: 40, y: 15 } as const;
