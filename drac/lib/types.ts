export type OperatorRole = "coordinator" | "crew_lead" | "nrw_analyst";

export type RiskType =
  | "suspected_leak"
  | "reports_need_verification"
  | "likely_data_artifact"
  | "unusual_pattern"
  | "pressure_issue"
  | "demand_surge"
  | "normal";

export type ConfidenceLevel = "high" | "medium" | "low";
export type FeedState = "live" | "stale" | "offline";
export type EngineRoleStatus = "OK" | "DEGRADED" | "UNAVAILABLE";
export type EngineRoleName = "temporal" | "hydraulic" | "reports";

export interface CrewSuggestion {
  crew_id: string | null;
  crew_type?: string | null;
  reason: string;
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

export interface DmaAssessment {
  dma_id: string;
  dma_name?: string;
  rank: number;
  priority_score: number;
  confidence: number;
  confidence_level: ConfidenceLevel;
  confidence_reasons: string[];
  risk_type: RiskType;
  review_required: boolean;
  recommended_action: string;
  crew_type_needed?: string | null;
  crew_suggestion: CrewSuggestion;
  scores: Record<string, number>;
  roles: Record<string, Record<string, unknown>>;
  evidence: EvidenceEntry[];
  alternatives_considered: Record<string, string>[];
  caveats: string[];
  human_decides: string[];
  data_freshness: {
    metrics_observed_at?: string;
    pressure_feed?: FeedState | string;
    pressure_last_live_at?: string;
    [key: string]: unknown;
  };
  rank_basis_as_of: string;
  explanation?: Record<string, string>;
  fallback_used: boolean;
  policy_version: string;
  computed_at: string;
}

export interface PrioritiesResponse {
  run_id: string;
  sim_now: string;
  computed_at: string;
  policy_version: string;
  fallback_used: boolean;
  global_ingest_status: string;
  items: DmaAssessment[];
}

export interface CaseRecord {
  case_id: string;
  dma_id: string;
  wo_id: string | null;
  status: string;
  owner_role: string | null;
  assigned_crew_id: string | null;
  sent_to: string | null;
  next_step: string | null;
  opened_from_run: string | null;
  created_at: string;
  updated_at: string;
  closed_at: string | null;
  resolution_code: string | null;
}

export interface AuditEntry {
  id: number;
  case_id: string;
  wo_id: string | null;
  actor_role: string;
  action: string;
  from_status: string | null;
  to_status: string;
  note: string | null;
  sim_time: string;
  wall_time: string;
}

export interface CaseDetailResponse {
  case: CaseRecord;
  latest_assessment: DmaAssessment | null;
  audit: AuditEntry[];
}

export type CaseActionType = "assign" | "acknowledge" | "escalate" | "close";

export interface ExplanationResponse {
  dma_id: string;
  lang: "en" | "bn";
  text: string;
  kind: "template" | "llm";
  numbers_checked: boolean;
  template: string;
  fallback_reason: string | null;
  generated_at: string;
}

export interface CrewActiveJob {
  case_id: string;
  dma_id: string;
  status: string;
}

export interface CrewLive {
  crew_id: string;
  crew_name: string;
  crew_type: string;
  shift: string;
  shift_start: string;
  shift_end: string;
  on_shift: boolean;
  roster_status: string;
  status: "available" | "busy" | "off_shift" | string;
  max_jobs: number;
  active_jobs: number;
  jobs_left: number;
  jobs: CrewActiveJob[];
  reason: string;
}

export interface CrewsResponse {
  sim_now: string;
  crews: CrewLive[];
}

export interface DmaListItem {
  dma_id: string;
  name: string;
  zone_code: string;
  centroid: { lat: number; lon: number };
  population_est: number | null;
  has_boundary: boolean;
}

export interface DmaMetricPoint {
  ts: string;
  nf: number | null;
  inflow: number | null;
  consumption: number | null;
  apparent_loss: number | null;
  flags: string[];
  is_synthetic: boolean;
  source: string | null;
}

export interface PressureEventRecord {
  event_id: string;
  dma_id: string;
  ts_start: string;
  ts_end: string | null;
  severity: string;
  pressure_kpa: number;
  sensor_id: string;
  feed_status: string;
}

export interface WorkOrderRecord {
  wo_id: string;
  dma_id: string;
  opened_at: string;
  type: string;
  status: string;
  priority_hint: string | null;
  sla_hours_remaining: number | null;
  assignee_role: string | null;
  closed_at: string | null;
  resolution_code: string | null;
  notes: string | null;
}

export interface SensorFeedRecord {
  sensor_id: string;
  dma_id: string;
  feed_status: FeedState | string;
  last_live_at: string | null;
}

export interface AnalyzedReportEntry {
  report: {
    report_id: string;
    ts: string;
    channel: string;
    dma_id: string | null;
    needs_review: boolean;
    candidate_dmas: string[];
    root_id: string;
    duplicate_of: string | null;
  };
  text: string;
  theme: string | null;
}

export interface DmaDetailResponse {
  dma: {
    dma_id: string;
    name: string;
    zone_code: string;
    centroid: { lat: number; lon: number };
    population_est: number | null;
    pipe_km_est: number | null;
    boundary_geojson: string | null;
  };
  sim_now: string;
  latest_assessment: DmaAssessment | null;
  metrics: DmaMetricPoint[];
  flag_overlays: { dma_id: string; ts: string; data_quality_flags: string[] }[];
  pressure_events: PressureEventRecord[];
  feed_status: SensorFeedRecord[];
  work_orders: WorkOrderRecord[];
  reports_with_themes: AnalyzedReportEntry[];
}

export interface SystemStatusResponse {
  sim_now: string;
  global_ingest_status: string;
  feeds: SensorFeedRecord[];
  roles: Record<
    string,
    {
      enabled: boolean;
      last_status_counts: Record<string, number>;
    }
  >;
  fallback_used: boolean;
  policy_version: string;
  last_run: Record<string, unknown>;
  llm: Record<string, unknown>;
  data_counts: Record<string, number>;
  data_note: string;
}

export interface ScenarioInfo {
  id: string;
  title: string;
  description: string;
  affected_dma_ids: string[];
}

export interface RejectRow {
  id?: number | string;
  batch_id?: string;
  file_name?: string;
  filename?: string;
  row_number?: number;
  reason?: string;
  raw_row?: string;
  created_at?: string;
}
