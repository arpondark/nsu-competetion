/** Read-only helpers over a DmaAssessment. They only pick out what the backend sent; nothing is computed or invented. */
import type { DmaAssessment, EvidenceEntry } from "./types";
import { keyedItems } from "./listKeys";
import { formatRiskType, PATTERN_SIGNALS } from "./wording";

export function keyedEvidence(evidence: readonly EvidenceEntry[]) {
  return keyedItems(evidence, (entry) => [
    entry.code, entry.metric, [...entry.source_ids].sort(), entry.observed_at,
    entry.value, entry.unit, entry.baseline, entry.change_pct, entry.text,
  ]);
}

export function findEvidence(a: DmaAssessment, ...codes: string[]): EvidenceEntry | undefined {
  return a.evidence.find((e) => codes.includes(e.code));
}

export function slaHoursLeft(a: DmaAssessment): { hours: number; wo: string } | null {
  if (a.python_assessment) {
    const wo = a.python_assessment.work_order_context;
    const lead = wo.active_work_orders.find((item) => item.wo_id === wo.lead_active_wo_id);
    return lead?.sla_hours_remaining == null ? null : { hours: lead.sla_hours_remaining, wo: lead.wo_id };
  }
  const e = findEvidence(a, "WO_OPEN");
  return e?.value == null ? null : { hours: e.value, wo: e.source_ids[0] ?? "" };
}

/** Critical sites named in the evidence, e.g. "Mohammadpur Community Clinic (clinic)". */
export function criticalSites(a: DmaAssessment): string[] {
  if (a.python_assessment) return a.python_assessment.critical_sites.map((site) => site.name);
  const text = findEvidence(a, "CRITICAL_SITES")?.text;
  if (!text) return [];
  return text.replace(/^[^:]*:\s*/, "").split(/(?<=\)),\s*/);
}

/** The signals actually present, e.g. "Night-flow uplift + citizen reports". */
export function patternSignals(a: DmaAssessment): string {
  if (a.pending) return "Assessment unavailable";
  if (a.python_assessment?.risk_patterns.length) {
    return a.python_assessment.risk_patterns.map((pattern) => formatCode(pattern.code)).join(" · ");
  }
  const found = a.evidence.map((e) => PATTERN_SIGNALS[e.code]).filter(Boolean);
  if (!found.length) return formatRiskType(a.risk_type);
  const text = [...new Set(found)].join(" + ");
  return text[0].toUpperCase() + text.slice(1);
}

const CONTEXT_CODES = ["CRITICAL_SITES", "POPULATION", "REPORT_THEME"];

/** Evidence about the signals themselves, without the impact context shown separately. */
export function signalEvidence(a: DmaAssessment): EvidenceEntry[] {
  return a.evidence.filter((e) => !CONTEXT_CODES.includes(e.code));
}

export function formatCode(code: string): string {
  return code.replaceAll("_", " ");
}

export function formatScore(score: number | null | undefined): string {
  return score == null ? "Unavailable" : String(score);
}

export function impactLines(a: DmaAssessment): string[] {
  const loss = findEvidence(a, "LOSS_UP", "LOSS_NEGATIVE", "APPARENT_LOSS");
  const population = findEvidence(a, "POPULATION");
  const sites = criticalSites(a);
  return [loss?.text, sites.length ? `Critical sites: ${sites.join(", ")}` : "No critical site recorded", population?.text].filter(
    (x): x is string => Boolean(x)
  );
}
