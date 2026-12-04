/** Read-only helpers over a DmaAssessment. They only pick out what the backend sent; nothing is computed or invented. */
import type { DmaAssessment, EvidenceEntry } from "./types";
import { formatRiskType, PATTERN_SIGNALS } from "./wording";

export function findEvidence(a: DmaAssessment, ...codes: string[]): EvidenceEntry | undefined {
  return a.evidence.find((e) => codes.includes(e.code));
}

export function slaHoursLeft(a: DmaAssessment): { hours: number; wo: string } | null {
  const e = findEvidence(a, "WO_OPEN");
  return e?.value == null ? null : { hours: e.value, wo: e.source_ids[0] ?? "" };
}

/** Critical sites named in the evidence, e.g. "Mohammadpur Community Clinic (clinic)". */
export function criticalSites(a: DmaAssessment): string[] {
  const text = findEvidence(a, "CRITICAL_SITES")?.text;
  if (!text) return [];
  return text.replace(/^[^:]*:\s*/, "").split(/(?<=\)),\s*/);
}

/** The signals actually present, e.g. "Night-flow uplift + citizen reports". */
export function patternSignals(a: DmaAssessment): string {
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

export function impactLines(a: DmaAssessment): string[] {
  const loss = findEvidence(a, "LOSS_UP", "LOSS_NEGATIVE", "APPARENT_LOSS");
  const population = findEvidence(a, "POPULATION");
  const sites = criticalSites(a);
  return [loss?.text, sites.length ? `Critical sites: ${sites.join(", ")}` : "No critical site recorded", population?.text].filter(
    (x): x is string => Boolean(x)
  );
}
