export type OperatorRole = "coordinator" | "crew_lead" | "nrw_analyst";

export type RiskType =
  | "suspected_leak"
  | "reports_need_verification"
  | "likely_data_artifact"
  | "data_artifact"
  | "suspected_leak_with_demand"
  | "unclassified"
  | "unusual_pattern"
  | "pressure_issue"
  | "demand_surge"
  | "report_driven_suspicion"
  | "normal";

export type ConfidenceLevel = "high" | "medium" | "low";
/** "none": the area has no pressure sensor. */
export type FeedState = "live" | "stale" | "offline" | "none";
export type EngineRoleStatus = "OK" | "DEGRADED" | "UNAVAILABLE";
export type EngineRoleName = "temporal" | "hydraulic" | "reports";

export interface CrewSuggestion {
  crew_id: string | null;
  crew_type?: string | null;
  reason: string;
}

export interface ComponentScores {
  /** null when the role could not score (for example, an offline pressure feed). */
  water_anomaly: number | null;
  hydraulic: number | null;
  complaint: number | null;
  impact: number | null;
  urgency: number | null;
}

export interface RoleAssessments {
  temporal: {
    status: EngineRoleStatus;
    pattern?: RiskType;
    score?: number;
  };
  hydraulic: {
    status: EngineRoleStatus;
    sensor_reliability?: number;
    score?: number;
  };
  reports: {
    status: EngineRoleStatus;
    distinct_themes?: number;
    total_reports?: number;
    score?: number;
  };
}

export interface EvidenceEntry {
  code: string;
  text: string;
  metric?: string;
  value?: number;
  baseline?: number;
  change_pct?: number;
  unit?: string;
  source_ids: string[];
  observed_at?: string;
}

export interface AlternativeConsidered {
  type: string;
  ruled_out: string;
  supported?: string;
}

export interface DataFreshness {
  metrics_observed_at: string;
  pressure_feed: FeedState;
  pressure_last_live_at?: string;
  metric_flags?: string[];
}

export interface BilingualExplanation {
  en: string;
  bn: string;
  source?: "template" | "ai";
  generated_at?: string;
}

export interface DmaAssessment {
  dma_id: string;
  dma_name?: string;
  zone?: string;
  case_id?: string;
  rank: number;
  priority_score: number;
  confidence: number;
  confidence_level: ConfidenceLevel;
  confidence_reasons: string[];
  risk_type: RiskType;
  review_required: boolean;
  recommended_action: string;
  /** null when the area needs no crew (e.g. risk type "normal"). */
  crew_suggestion: CrewSuggestion | null;
  scores: ComponentScores;
  roles: RoleAssessments;
  evidence: EvidenceEntry[];
  alternatives_considered: AlternativeConsidered[];
  caveats: string[];
  human_decides: string[];
  data_freshness: DataFreshness;
  rank_basis_as_of: string;
  explanation?: BilingualExplanation;
  fallback_used: boolean;
  policy_version: string;
  computed_at: string;
  /** true for the UI placeholder shown before the engine has assessed an area. */
  pending?: boolean;
}

export interface PrioritiesResponse {
  items: DmaAssessment[];
  as_of: string;
  policy_version: string;
  fallback_used: boolean;
  total_dmas: number;
}

export type CaseStatus =
  | "open"
  | "assigned"
  | "acknowledged"
  | "in_progress"
  | "escalated"
  | "closed";

export type CaseActionType =
  | "assign"
  | "acknowledge"
  | "start"
  | "escalate"
  | "close";

export interface CaseRecord {
  case_id: string;
  dma_id: string;
  dma_name: string;
  wo_id?: string | null;
  status: CaseStatus;
  owner: string | null;
  /** Crew holding this case; null when none (it is released on close or escalate). */
  crew_id?: string | null;
  sent_to: string | null;
  next_step: string;
  created_at: string;
  updated_at: string;
  resolution_code?: string | null;
  assessment: DmaAssessment;
  audit: AuditEntry[];
}

export interface AuditEntry {
  id: string;
  case_id: string;
  actor: string;
  role: OperatorRole;
  from_status: CaseStatus | "new";
  to_status: CaseStatus;
  action: CaseActionType | "create";
  note: string;
  timestamp: string;
}

export interface NightFlowPoint {
  date: string;
  observed_at: string;
  night_flow_kl_h: number;
  baseline_median_kl_h: number;
  baseline_low_kl_h: number;
  baseline_high_kl_h: number;
  synthetic: boolean;
}

export interface ApparentLossPoint {
  date: string;
  apparent_loss_kl: number;
  baseline_kl: number;
  billing_batch: boolean;
  synthetic: boolean;
}

export interface ReportTheme {
  theme_id: string;
  label: string;
  member_count: number;
  duplicates_collapsed: number;
  channels: string[];
  needs_review: boolean;
  sample_ids: string[];
}

export interface PressureEvent {
  event_id: string;
  severity: "high" | "medium" | "low";
  pressure_kpa: number;
  started_at: string;
  status: "open" | "resolved";
  summary: string;
}

export interface WorkOrder {
  wo_id: string;
  category: string;
  status: "open" | "in_progress" | "closed";
  opened_at: string;
  sla_hours_left: number | null;
  summary: string;
}

export interface DmaDetailResponse {
  dma_id: string;
  dma_name: string;
  zone: string;
  coordinates: { lat: number; lng: number };
  boundary?: GeoJSON.Polygon | GeoJSON.MultiPolygon | null;
  population_est?: number;
  assessment: DmaAssessment;
  night_flow_series: NightFlowPoint[];
  apparent_loss_series: ApparentLossPoint[];
  report_themes: ReportTheme[];
  pressure_events: PressureEvent[];
  work_orders: WorkOrder[];
}

export interface FeedStatusItem {
  dma_id: string;
  dma_name: string;
  sensor_id?: string;
  pressure_feed: FeedState;
  pressure_last_live_at?: string;
  /** Mock-only: the backend reports pressure sensor feeds only. */
  flow_feed?: FeedState;
  flow_last_live_at?: string;
  reports_feed?: FeedState;
  reports_last_live_at?: string;
}

export interface SystemStatusResponse {
  status: "healthy" | "degraded";
  sim_clock_utc: string;
  policy_version: string;
  fallback_used: boolean;
  degraded_dmas: string[];
  roles: Record<EngineRoleName, {
    status: EngineRoleStatus;
    enabled: boolean;
    last_run_at: string;
    note?: string;
  }>;
  feeds: FeedStatusItem[];
  ingest_status?: string;
  last_error?: string | null;
}

export interface FileIngestStat {
  filename: string;
  accepted: number;
  rejected: number;
}

export interface RejectRow {
  id: string;
  filename: string;
  row_number: number;
  reason: string;
  raw_row: string;
  rejected_at: string;
}

export interface IngestResult {
  scenario_id?: string;
  total_accepted: number;
  total_rejected: number;
  files: FileIngestStat[];
  rejects: RejectRow[];
  ran_at: string;
}
