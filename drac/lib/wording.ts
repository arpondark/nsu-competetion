import type {
  ConfidenceLevel,
  EngineRoleStatus,
  FeedState,
  OperatorRole,
  RiskType,
} from "./types";

/**
 * Approved risk labels per FRONTEND.md Section 6.
 * Never display raw enum values in the UI.
 */
export const RISK_TYPE_LABELS: Record<string, string> = {
  suspected_leak: "Suspected leak",
  reports_need_verification: "Reports need verification",
  likely_data_artifact: "Likely data artifact",
  data_artifact: "Likely data artifact",
  suspected_leak_with_demand: "Suspected leak with demand surge",
  unclassified: "Unclassified, needs verification",
  unusual_pattern: "Unusual pattern",
  pressure_issue: "Pressure issue",
  demand_surge: "Demand surge",
  report_driven_suspicion: "Reports need verification",
  suspected_physical_loss: "Suspected physical loss",
  billing_artifact: "Billing artifact",
  citizen_report_cluster: "Report cluster needs verification",
  legitimate_demand_surge: "Legitimate demand surge",
  recovery: "Repair recovery",
  night_flow_only_anomaly: "Night flow anomaly",
  insufficient_evidence: "Insufficient evidence",
  normal: "Normal",
};

export function formatRiskType(risk: string): string {
  return RISK_TYPE_LABELS[risk as RiskType] ?? risk.replaceAll("_", " ");
}

export const WORK_ORDER_LABELS: Record<string, string> = {
  illegal_connection_review: "Connection review (category only)",
  suspected_leak: "Suspected leak inspection",
  meter_check: "Meter verification",
  valve_inspection: "Valve inspection",
  pressure_check: "Pressure sensor check",
  meter_audit: "Meter audit",
  pressure_survey: "Pressure survey",
};

export function formatWorkOrderCategory(category: string): string {
  return WORK_ORDER_LABELS[category] ?? category.replace(/_/g, " ");
}

export const CASE_STATUS_LABELS: Record<string, string> = {
  open: "Open",
  assigned: "Assigned",
  acknowledged: "Acknowledged",
  in_progress: "In progress",
  escalated: "Escalated",
  closed: "Closed",
};

export function formatCaseStatus(status?: string | null): string {
  if (!status) return "Open";
  return CASE_STATUS_LABELS[status.toLowerCase()] ?? status;
}

export const CONFIDENCE_LEVEL_LABELS: Record<ConfidenceLevel, string> = {
  high: "High confidence",
  medium: "Medium confidence",
  low: "Low confidence",
};

export const FEED_STATE_LABELS: Record<FeedState, string> = {
  live: "Live",
  stale: "Stale",
  offline: "Offline",
  none: "No feed data",
};

export const ENGINE_ROLE_STATUS_LABELS: Record<EngineRoleStatus, string> = {
  OK: "OK",
  DEGRADED: "Degraded",
  UNAVAILABLE: "Unavailable",
};

export const OPERATOR_ROLE_LABELS: Record<OperatorRole, string> = {
  coordinator: "Coordinator",
  crew_lead: "Crew lead",
  nrw_analyst: "NRW analyst",
};

/** Must match the backend CaseStateMachine.RESOLUTION_CODES; anything else is rejected with 422. */
export const RESOLUTION_CODES: { value: string; label: string }[] = [
  { value: "leak_repaired", label: "Leak located and repaired" },
  { value: "no_leak_found", label: "Field check found no leak" },
  { value: "data_artifact", label: "Data or billing artifact" },
  { value: "duplicate", label: "Duplicate of another case" },
  { value: "other", label: "Other (explain in the note)" },
];

export const BANNED_WORDS = [
  "theft",
  "illegal",
  "fraud",
  "confirmed leak",
  "culprit",
] as const;

export function findBannedWords(text: string): string[] {
  const lower = text.toLowerCase();
  return BANNED_WORDS.filter((word) => {
    const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`\\b${escaped}\\b`, "i").test(lower);
  });
}

/** Evidence codes that describe a signal, in plain words. Used to name the pattern behind a rank. */
export const PATTERN_SIGNALS: Record<string, string> = {
  NIGHT_FLOW_UP: "night-flow uplift",
  LOSS_UP: "apparent-loss rise",
  LOSS_NEGATIVE: "negative apparent loss",
  PRESSURE_EVENT: "pressure event",
  REPORT_CLUSTER: "citizen reports",
  VIRAL_BURST: "viral repost burst",
  FEED_STALE: "stale pressure feed",
  FEED_OFFLINE: "offline pressure feed",
};

export const ENGINE_ROLE_NAMES = {
  temporal: "Temporal / NRW",
  hydraulic: "Hydraulic stress",
  reports: "Citizen reports",
} as const;
