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
  | "suspected_physical_loss"
  | "billing_artifact"
  | "citizen_report_cluster"
  | "legitimate_demand_surge"
  | "recovery"
  | "night_flow_only_anomaly"
  | "insufficient_evidence"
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
  urgency?: number | null;
  fused_risk?: number | null;
  manual_verification?: number | null;
}

export interface RoleAssessments {
  temporal: {
    status: EngineRoleStatus;
    pattern?: RiskType | string;
    score?: number | null;
    observed_at?: string;
    version?: string;
  };
  hydraulic: {
    status: EngineRoleStatus;
    sensor_reliability?: number;
    feed_status?: string;
    score?: number | null;
    version?: string;
  };
  reports: {
    status: EngineRoleStatus;
    distinct_themes?: number;
    total_reports?: number;
    score?: number | null;
    version?: string;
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

export interface ModelEvidence {
  code: string;
  source: string;
  detail: Record<string, unknown>;
}

export interface ModelResult {
  score: number | null;
  reliability: number | null;
  status: string;
  observation_timestamp: string | null;
  detected_patterns: string[];
  supporting_evidence: ModelEvidence[];
  contradictory_evidence: ModelEvidence[];
  missing_evidence: string[];
  limitations: string[];
}

export interface PredictionDetail {
  model_results: Partial<Record<"temporal" | "hydraulic" | "citizen_nlp", ModelResult>>;
  primary_pattern: string;
  alternative_hypotheses: string[];
  effective_role_weights: Record<string, number>;
  confidence_components: Record<string, unknown>;
  impact_components: Record<string, unknown>;
  conflicting_evidence: ModelEvidence[];
  supporting_evidence: ModelEvidence[];
  review_reasons: string[];
  degraded: boolean;
}

export interface MetricReading {
  ts: string;
  nf: number | null;
  inflow: number | null;
  consumption: number | null;
  apparent_loss: number | null;
  flags?: string[] | null;
  is_synthetic: boolean;
  source?: string;
}

export interface CriticalSite {
  site_id: string;
  name: string;
  site_type: string;
  dma_id: string;
  lat: number;
  lon: number;
}

export interface CitizenReading {
  report_id: string;
  root_id: string | null;
  text?: string | null;
  theme?: string | null;
  duplicate_method?: string | null;
  tentative_duplicate_parent?: string | null;
}

export interface DataFreshness {
  prediction?: PredictionDetail;
  metrics_observed_at: string | null;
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
  priority_score: number | null;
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
  computed_at?: string;
  stale?: boolean;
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
  | "record_note"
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
  assigned_crew_id?: string | null;
  closed_at?: string | null;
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
  baseline_median_kl_h: number | null;
  baseline_low_kl_h: number | null;
  baseline_high_kl_h: number | null;
  synthetic: boolean;
}

export interface ApparentLossPoint {
  date: string;
  apparent_loss_kl: number;
  baseline_kl: number | null;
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
  closed_at?: string | null;
  owner?: string | null;
  resolution?: string | null;
  summary: string;
}

export interface DmaDetailResponse {
  dma_id: string;
  dma_name: string;
  zone: string;
  coordinates: { lat: number; lng: number } | null;
  boundary?: GeoJSON.Polygon | GeoJSON.MultiPolygon | null;
  population_est?: number;
  assessment: DmaAssessment;
  night_flow_series: NightFlowPoint[];
  apparent_loss_series: ApparentLossPoint[];
  report_themes: ReportTheme[];
  pressure_events: PressureEvent[];
  work_orders: WorkOrder[];
  metrics?: MetricReading[];
  critical_sites?: CriticalSite[];
  citizen_reports?: CitizenReading[];
  flag_overlays?: { ts: string; data_quality_flags: string[] }[];
}

export interface FeedStatusItem {
  dma_id: string;
  dma_name: string;
  sensor_id?: string;
  pressure_feed: FeedState;
  pressure_last_live_at?: string;
}

export interface CrewAvailability {
  crew_id: string;
  crew_name: string;
  status: string;
  on_shift: boolean;
  remaining_capacity: number | null;
  crew_type?: string;
  shift?: string;
  shift_start?: string | null;
  shift_end?: string | null;
}

export interface SystemStatusResponse {
  last_prediction_at?: string | null;
  data_counts?: Record<string, number>;
  data_note?: string;
  llm?: { enabled?: boolean; model?: string; last_error?: string | null };
  last_run?: { duration_ms?: number; trigger?: string; last_persist_error?: string | null };
  intelligence_status?: "operational" | "degraded" | "manual_review" | "stale" | "unavailable";
  crews?: CrewAvailability[];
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

export interface ReplayCheckpoint {
  as_of: string;
  run_id: string | null;
  intelligence_status: string;
  items: { dma_id: string; rank: number; primary_pattern: string; recommended_action: string }[];
}

export interface IngestResult {
  checkpoints?: ReplayCheckpoint[];
  scenario_id?: string;
  total_accepted: number;
  total_rejected: number;
  files: FileIngestStat[];
  rejects: RejectRow[];
  ran_at: string;
}
