import type { DmaAssessment } from "@/lib/types";
import { formatRiskType } from "@/lib/wording";

/** One District Metered Area as drawn on the map. */
export interface MapArea {
  dma_id: string;
  name: string;
  zone: string;
  lat: number;
  lng: number;
  boundary: GeoJSON.Polygon | GeoJSON.MultiPolygon | null;
  assessment?: DmaAssessment;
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
  review: { color: "#A23B3B", fill: "#A23B3B", label: "Needs review" },
  leak: { color: "#B8691A", fill: "#B8691A", label: "Suspected leak" },
  normal: { color: "#3F7D4E", fill: "#3F7D4E", label: "Normal" },
  other: { color: "#1E6F86", fill: "#1E6F86", label: "Unusual pattern" },
  none: { color: "#5C6F78", fill: "#5C6F78", label: "Not assessed" },
} satisfies Record<string, Tone>;

export const LEGEND: Tone[] = [TONES.review, TONES.leak, TONES.other, TONES.normal, TONES.none];

export function toneFor(a?: DmaAssessment): Tone {
  if (!a || a.pending) return TONES.none;
  if (a.review_required) return TONES.review;
  if (a.risk_type === "suspected_leak" || a.risk_type === "suspected_leak_with_demand") return TONES.leak;
  if (a.risk_type === "normal") return TONES.normal;
  return { ...TONES.other, label: formatRiskType(a.risk_type) };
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
  const ring = selected ? `box-shadow:0 0 0 3px #FFFFFF,0 0 0 6px #1E6F86;` : "box-shadow:0 1px 3px rgba(38,52,59,.35);";
  // 80px wide; the disc centre (40px, 15px) is the anchor point in both providers.
  return `<div class="dma-pin" style="width:80px;display:flex;flex-direction:column;align-items:center;gap:3px;cursor:pointer">
    <div style="width:30px;height:30px;border-radius:9999px;background:${tone.fill};border:2px solid #FFFFFF;${ring}
      color:#FFFFFF;font:700 13px/26px var(--font-atkinson),system-ui,sans-serif;text-align:center;font-variant-numeric:tabular-nums">${escapeHtml(rank)}</div>
    <div style="padding:1px 6px;border-radius:4px;background:rgba(255,255,255,.92);color:#26343B;
      font:700 12px/16px var(--font-atkinson),system-ui,sans-serif;white-space:nowrap">${escapeHtml(area.dma_id.replace("DMA-", ""))}</div>
  </div>`;
}

/** Pin box size and the point (disc centre) that sits on the coordinate. */
export const PIN_SIZE = { width: 80, height: 52 } as const;
export const PIN_ANCHOR = { x: 40, y: 15 } as const;
