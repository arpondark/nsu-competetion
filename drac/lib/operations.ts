import type { DmaAssessment, DmaDetailResponse, FeedState } from "./types";
import type { DmaSummary } from "./adapters";

export const metricFormat = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });
export const number = (value: number | null | undefined) => value == null ? "—" : metricFormat.format(value);
export const confidence = (value: number | null | undefined) => value == null ? "—" : Math.round(value * 100) + "%";
export const humanize = (value?: string | null) => value ? value.replaceAll("_", " ") : "Unavailable";
const ACTIONS: Record<string, string> = {
  acoustic_survey: "Plan acoustic survey", manual_review: "Review evidence manually", monitor: "Continue monitoring",
  meter_audit: "Audit meter and billing", sensor_verification: "Verify sensor feeds",
  citizen_report_verification: "Verify citizen reports", repair_follow_up: "Follow up on repair",
  pressure_survey: "Survey service pressure",
};
export const actionLabel = (value?: string | null) => value ? ACTIONS[value] ?? humanize(value) : "Action unavailable";
export const feedLabel = (feed?: FeedState) => ({ live: "Live feed", stale: "Stale feed", offline: "Offline feed", none: "Feed unknown" })[feed ?? "none"];

export function assessmentDataLabel(row: DmaAssessment, fallback = false) {
  if (fallback || row.fallback_used) return "Cached ranking";
  if (row.data_freshness.pressure_feed === "stale") return "Stale pressure";
  if (row.data_freshness.pressure_feed === "offline") return "Pressure offline";
  if (row.data_freshness.prediction?.degraded || Object.values(row.roles).some((role) => role.status !== "OK")) return "Partial evidence";
  return row.data_freshness.metrics_observed_at ? "Current snapshot" : "Data unavailable";
}

export function makeAreas(directory: Map<string, DmaSummary> | undefined, rankings: DmaAssessment[], details: DmaDetailResponse[]) {
  const byArea = new Map(rankings.map((row) => [row.dma_id, row]));
  const detailByArea = new Map(details.map((detail) => [detail.dma_id, detail]));
  return [...(directory?.values() ?? [])].map((area) => ({
    dma_id: area.dma_id, name: area.name, zone: area.zone_code, lat: area.lat, lng: area.lng,
    boundary: area.boundary ?? detailByArea.get(area.dma_id)?.boundary ?? null,
    assessment: byArea.get(area.dma_id),
    criticalSites: detailByArea.get(area.dma_id)?.critical_sites ?? [],
  }));
}
