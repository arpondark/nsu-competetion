/**
 * Backend JSON → UI types.
 *
 * The Spring backend (NeuraHack2026) is the source of truth for every payload; these
 * functions only rename/reshape fields so the UI can keep one stable set of types.
 * They never compute rankings or confidence (FRONTEND.md §9 rules).
 * Each adapter passes through data that is already in UI shape.
 */
import type {
  AuditEntry,
  MetricReading,
  CaseRecord,
  CaseStatus,
  DmaAssessment,
  DmaDetailResponse,
  EngineRoleName,
  EngineRoleStatus,
  FeedState,
  FeedStatusItem,
  IngestResult,
  PrioritiesResponse,
  RejectRow,
  ReplayCheckpoint,
  SystemStatusResponse,
} from "./types";

/* ------------------------------------------------------------------ */
/* DMA directory                                                       */
/* ------------------------------------------------------------------ */

export interface DmaSummary {
  dma_id: string;
  name: string;
  zone_code: string;
  lat: number;
  lng: number;
  population_est?: number;
  has_boundary: boolean;
  boundary?: GeoJSON.Polygon | GeoJSON.MultiPolygon | null;
}

interface BackendDmaListItem {
  dma_id: string;
  name: string;
  zone_code: string;
  centroid: { lat: number; lon: number };
  population_est?: number;
  has_boundary?: boolean;
  boundary_geojson?: unknown;
}

export function adaptDmaList(raw: BackendDmaListItem[]): DmaSummary[] {
  return raw.map((d) => ({
    dma_id: d.dma_id,
    name: d.name,
    zone_code: d.zone_code,
    lat: d.centroid.lat,
    lng: d.centroid.lon,
    population_est: d.population_est,
    has_boundary: Boolean(d.has_boundary),
    boundary: parseBoundary(d.boundary_geojson),
  }));
}

/* ------------------------------------------------------------------ */
/* Assessment                                                          */
/* ------------------------------------------------------------------ */

const FEED_STATES: FeedState[] = ["live", "stale", "offline", "none"];

function asFeedState(v: unknown): FeedState {
  const s = String(v ?? "none").toLowerCase();
  return (FEED_STATES as string[]).includes(s) ? (s as FeedState) : "none";
}

type RawAssessment = Omit<DmaAssessment, "alternatives_considered" | "explanation" | "rank_basis_as_of"> & {
  alternatives_considered?: { type: string; ruled_out?: string; supported?: string }[];
  explanation?: { en?: string; bn?: string; source?: "template" | "ai" } | null;
  rank_basis_as_of?: string | null;
};

export function adaptAssessment(
  raw: RawAssessment,
  extra: { zone?: string; dma_name?: string; case_id?: string } = {}
): DmaAssessment {
  const freshness = raw.data_freshness ?? ({} as DmaAssessment["data_freshness"]);
  return {
    ...raw,
    dma_name: raw.dma_name ?? extra.dma_name,
    zone: raw.zone ?? extra.zone,
    case_id: raw.case_id ?? extra.case_id,
    confidence_reasons: raw.confidence_reasons ?? [],
    // The backend omits null fields, so an evidence note may arrive without source_ids.
    evidence: (raw.evidence ?? []).map((e) => ({ ...e, source_ids: e.source_ids ?? [] })),
    caveats: raw.caveats ?? [],
    human_decides: raw.human_decides ?? [],
    crew_suggestion: raw.crew_suggestion ?? null,
    alternatives_considered: (raw.alternatives_considered ?? []).map((a) => ({
      type: a.type,
      ruled_out: a.ruled_out ?? "",
      supported: a.supported,
    })),
    explanation:
      raw.explanation?.en || raw.explanation?.bn
        ? { en: raw.explanation.en ?? "", bn: raw.explanation.bn ?? "", source: raw.explanation.source }
        : undefined,
    data_freshness: {
      ...freshness,
      metrics_observed_at: freshness.metrics_observed_at ?? null,
      pressure_feed: asFeedState(freshness.pressure_feed),
      pressure_last_live_at: freshness.pressure_last_live_at ?? undefined,
    },
    // Backend leaves this null when nothing froze the rank; the metrics time is what the rank rests on.
    rank_basis_as_of:
      raw.rank_basis_as_of ?? freshness.metrics_observed_at ?? raw.computed_at,
  };
}

/** Shown when the engine has not assessed an area yet. Honest about it: low confidence, explicit caveat. */
export function placeholderAssessment(dmaId: string, dmaName?: string, nowIso?: string): DmaAssessment {
  const now = nowIso ?? new Date(0).toISOString();
  const offline = { status: "UNAVAILABLE" as EngineRoleStatus };
  return {
    dma_id: dmaId,
    dma_name: dmaName,
    rank: 0,
    priority_score: null,
    confidence: 0,
    confidence_level: "low",
    confidence_reasons: ["No assessment has run for this area yet"],
    risk_type: "normal",
    review_required: true,
    recommended_action: "Wait for the next ranking run before acting on this area",
    crew_suggestion: null,
    scores: { water_anomaly: null, hydraulic: null, complaint: null, impact: null, fused_risk: null },
    roles: { temporal: offline, hydraulic: offline, reports: offline },
    evidence: [],
    alternatives_considered: [],
    caveats: ["Not assessed yet: no ranking run has covered this area"],
    human_decides: ["Whether this area needs attention before the next run"],
    data_freshness: { metrics_observed_at: null, pressure_feed: "none" },
    rank_basis_as_of: now,
    fallback_used: false,
    policy_version: "",
    computed_at: now,
    pending: true,
  };
}

/* ------------------------------------------------------------------ */
/* Priorities                                                          */
/* ------------------------------------------------------------------ */

interface BackendPriorities {
  sim_now: string;
  computed_at: string;
  policy_version: string;
  fallback_used: boolean;
  items: RawAssessment[];
}

export function adaptPriorities(
  raw: unknown,
  dmas: Map<string, DmaSummary>,
  openCaseByDma: Map<string, string>
): PrioritiesResponse {
  if (raw && typeof raw === "object" && "as_of" in raw) return raw as PrioritiesResponse;
  const b = raw as BackendPriorities;
  const items = (b.items ?? []).map((a) =>
    adaptAssessment(a, {
      zone: dmas.get(a.dma_id)?.zone_code,
      dma_name: dmas.get(a.dma_id)?.name,
      case_id: openCaseByDma.get(a.dma_id),
    })
  );
  return {
    items,
    as_of: b.sim_now,
    computed_at: b.computed_at,
    stale: b.fallback_used,
    policy_version: b.policy_version,
    fallback_used: b.fallback_used,
    total_dmas: dmas.size || items.length,
  };
}

/* ------------------------------------------------------------------ */
/* System status                                                       */
/* ------------------------------------------------------------------ */

interface BackendSystemStatus {
  data_counts?: SystemStatusResponse["data_counts"];
  data_note?: string;
  llm?: SystemStatusResponse["llm"];
  intelligence_status?: SystemStatusResponse["intelligence_status"];
  crews?: SystemStatusResponse["crews"];
  sim_now: string;
  global_ingest_status: string;
  feeds: { sensor_id: string; dma_id: string; feed_status: string; last_live_at: string | null }[];
  roles: Record<string, { enabled: boolean; last_status_counts: Record<string, number> }>;
  fallback_used: boolean;
  policy_version: string;
  last_run?: { sim_now?: string; computed_at?: string; last_run_ok?: boolean; last_error?: string | null; duration_ms?: number; trigger?: string; last_persist_error?: string | null };
}

/** Disabled, or unavailable for every area → UNAVAILABLE; any area not OK → DEGRADED. */
function worstRoleStatus(counts: Record<string, number>, enabled: boolean): EngineRoleStatus {
  const total = Object.values(counts).reduce((s, n) => s + n, 0);
  if (!enabled || (total > 0 && counts.UNAVAILABLE === total)) return "UNAVAILABLE";
  if (counts.DEGRADED || counts.UNAVAILABLE) return "DEGRADED";
  return "OK";
}

export function adaptSystemStatus(raw: unknown, dmas: Map<string, DmaSummary>): SystemStatusResponse {
  if (raw && typeof raw === "object" && "sim_clock_utc" in raw) return raw as SystemStatusResponse;
  const b = raw as BackendSystemStatus;

  // Sim time of the last run (FRONTEND.md: "now" is always the simulated clock, never wall time).
  const lastRunAt = b.last_run?.sim_now ?? b.sim_now;
  const roles = {} as SystemStatusResponse["roles"];
  for (const name of ["temporal", "hydraulic", "reports"] as EngineRoleName[]) {
    const r = b.roles?.[name] ?? { enabled: true, last_status_counts: {} };
    const status = worstRoleStatus(r.last_status_counts ?? {}, r.enabled);
    const counts = Object.entries(r.last_status_counts ?? {})
      .map(([k, v]) => `${v} ${k.toLowerCase()}`)
      .join(", ");
    roles[name] = {
      status,
      enabled: r.enabled,
      last_run_at: lastRunAt,
      note: r.enabled ? (counts ? `Last run: ${counts}` : undefined) : "Disabled by operator",
    };
  }

  // One row per DMA; the backend reports pressure sensor feeds only.
  const feeds: FeedStatusItem[] = (b.feeds ?? []).map((f) => {
    const state = asFeedState(f.feed_status);
    return {
      dma_id: f.dma_id,
      dma_name: dmas.get(f.dma_id)?.name ?? f.dma_id,
      sensor_id: f.sensor_id,
      pressure_feed: state,
      pressure_last_live_at: f.last_live_at ?? undefined,
    };
  });

  const degraded_dmas = feeds
    .filter((f) => f.pressure_feed === "stale" || f.pressure_feed === "offline")
    .map((f) => f.dma_id);
  const anyRoleDown = Object.values(roles).some((r) => r.status !== "OK");
  const degraded =
    b.fallback_used ||
    anyRoleDown ||
    degraded_dmas.length > 0 ||
    (b.global_ingest_status ?? "ok") !== "ok" ||
    b.last_run?.last_run_ok === false;

  return {
    status: degraded ? "degraded" : "healthy",
    sim_clock_utc: b.sim_now,
    intelligence_status: b.intelligence_status,
    crews: b.crews,
    last_prediction_at: b.last_run?.computed_at,
    data_counts: b.data_counts,
    data_note: b.data_note,
    llm: b.llm,
    last_run: b.last_run,
    policy_version: b.policy_version,
    fallback_used: b.fallback_used,
    degraded_dmas,
    roles,
    feeds,
    ingest_status: b.global_ingest_status,
    last_error: b.last_run?.last_error ?? null,
  };
}

/* ------------------------------------------------------------------ */
/* Cases                                                               */
/* ------------------------------------------------------------------ */

export interface BackendCase {
  case_id: string;
  dma_id: string;
  wo_id: string | null;
  status: string;
  owner_role: string | null;
  assigned_crew_id: string | null;
  sent_to: string | null;
  next_step: string;
  created_at: string;
  updated_at: string;
  closed_at: string | null;
  resolution_code: string | null;
}

interface BackendAudit {
  id: number;
  case_id: string;
  actor_role: string;
  action: string;
  from_status: string | null;
  to_status: string;
  note: string | null;
  sim_time: string;
}

const lower = <T extends string>(s: string | null | undefined, fallback: T): T =>
  (s ? s.toLowerCase() : fallback) as T;

function adaptAudit(a: BackendAudit): AuditEntry {
  return {
    id: String(a.id),
    case_id: a.case_id,
    actor: a.actor_role,
    role: a.actor_role as AuditEntry["role"],
    from_status: lower(a.from_status, "new") as AuditEntry["from_status"],
    to_status: lower(a.to_status, "open") as CaseStatus,
    action: a.action as AuditEntry["action"],
    note: a.note ?? "",
    timestamp: a.sim_time,
  };
}

export function adaptCase(
  c: BackendCase,
  assessment: DmaAssessment | undefined,
  dmas: Map<string, DmaSummary>,
  audit: BackendAudit[] = []
): CaseRecord {
  const dmaName = dmas.get(c.dma_id)?.name ?? c.dma_id;
  return {
    case_id: c.case_id,
    dma_id: c.dma_id,
    dma_name: dmaName,
    wo_id: c.wo_id,
    status: lower(c.status, "open") as CaseStatus,
    owner: c.assigned_crew_id ?? c.owner_role,
    crew_id: c.assigned_crew_id,
    assigned_crew_id: c.assigned_crew_id,
    closed_at: c.closed_at,
    sent_to: c.sent_to,
    next_step: c.next_step,
    created_at: c.created_at,
    updated_at: c.updated_at,
    resolution_code: c.resolution_code,
    assessment: assessment
      ? { ...assessment, case_id: c.case_id }
      : { ...placeholderAssessment(c.dma_id, dmaName, c.updated_at), case_id: c.case_id },
    audit: audit.map(adaptAudit),
  };
}

export function isUiCase(raw: unknown): raw is CaseRecord {
  return Boolean(raw && typeof raw === "object" && "assessment" in raw && "audit" in raw);
}

export interface BackendCaseDetail {
  case: BackendCase;
  latest_assessment: RawAssessment | null;
  audit: BackendAudit[];
}

/* ------------------------------------------------------------------ */
/* Ingest                                                              */
/* ------------------------------------------------------------------ */

interface BackendIngestFile {
  file_name: string;
  accepted: number;
  rejected: number;
  rejects?: { file_name: string; row_number: number; reason_code: string; reason_detail: string; raw_row: string }[];
}

function rejectReason(code?: string, detail?: string): string {
  return [code, detail].filter(Boolean).join(": ");
}

export function adaptIngestResult(raw: unknown, ranAt?: string): IngestResult {
  if (raw && typeof raw === "object" && "total_accepted" in raw) return raw as IngestResult;
  const r = raw as { scenario?: string; files?: BackendIngestFile[]; clock?: string; checkpoints?: ReplayCheckpoint[] } | BackendIngestFile[];
  const files: BackendIngestFile[] = Array.isArray(r) ? r : r.files ?? [];
  const at = (!Array.isArray(r) && r.clock) || ranAt || new Date().toISOString();
  return {
    scenario_id: Array.isArray(r) ? undefined : r.scenario,
    checkpoints: Array.isArray(r) ? undefined : r.checkpoints,
    total_accepted: files.reduce((s, f) => s + (f.accepted ?? 0), 0),
    total_rejected: files.reduce((s, f) => s + (f.rejected ?? 0), 0),
    files: files.map((f) => ({ filename: f.file_name, accepted: f.accepted, rejected: f.rejected })),
    rejects: files.flatMap((f) =>
      (f.rejects ?? []).map((x, i) => ({
        id: `${f.file_name}-${x.row_number}-${i}`,
        filename: x.file_name ?? f.file_name,
        row_number: x.row_number,
        reason: rejectReason(x.reason_code, x.reason_detail),
        raw_row: x.raw_row,
        rejected_at: at,
      }))
    ),
    ran_at: at,
  };
}

export function adaptRejects(
  raw: {
    batch_id?: string;
    file_name: string;
    row_number: number;
    reason_code?: string;
    reason_detail?: string;
    raw_row: string;
    rejected_at: string;
  }[]
): RejectRow[] {
  if (raw.length && "filename" in raw[0]) return raw as unknown as RejectRow[];
  return raw.map((x, i) => ({
    id: `${x.batch_id ?? "b"}-${x.row_number}-${i}`,
    filename: x.file_name,
    row_number: x.row_number,
    reason: rejectReason(x.reason_code, x.reason_detail),
    raw_row: x.raw_row,
    rejected_at: x.rejected_at,
  }));
}

/* ------------------------------------------------------------------ */
/* DMA detail                                                          */
/* ------------------------------------------------------------------ */

type BackendMetric = MetricReading;

interface BackendDmaDetail {
  sim_now?: string;
  dma: {
    dma_id: string;
    name: string;
    zone_code: string;
    centroid?: { lat: number; lon: number };
    population_est?: number;
    boundary_geojson?: string | object | null;
  };
  latest_assessment: RawAssessment | null;
  metrics?: BackendMetric[];
  critical_sites?: DmaDetailResponse["critical_sites"];
  flag_overlays?: DmaDetailResponse["flag_overlays"];
  pressure_events?: {
    event_id: string;
    ts_start: string;
    ts_end: string | null;
    severity: string;
    pressure_kpa: number;
    sensor_id?: string;
  }[];
  work_orders?: {
    wo_id: string;
    opened_at: string;
    type: string;
    status: string;
    sla_hours_remaining: number | null;
    notes: string | null;
    assignee_role?: string | null;
    closed_at?: string | null;
    resolution_code?: string | null;
  }[];
  reports_with_themes?: {
    report: { report_id: string; channel: string; root_id: string | null; dma_id: string | null };
    theme: string | null;
    text?: string | null;
    duplicate_method?: string | null;
    tentative_duplicate_parent?: string | null;
  }[];
}

// Display the observed range of up to 28 preceding usable daily readings.
const BASELINE_WINDOW = 28;

function baselineValues<T extends BackendMetric>(
  rows: [string, T][], i: number, value: (row: T) => number,
): number[] {
  return rows.slice(0, i)
    .filter(([, row]) => !row.flags?.some((flag) => ["billing_batch", "stale", "estimated"].includes(flag)))
    .slice(-BASELINE_WINDOW).map(([, row]) => value(row));
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export function parseBoundary(raw: unknown): GeoJSON.Polygon | GeoJSON.MultiPolygon | null {
  if (!raw) return null;
  try {
    const g = typeof raw === "string" ? JSON.parse(raw) : raw;
    const geom = g?.type === "Feature" ? g.geometry : g;
    return geom?.type === "Polygon" || geom?.type === "MultiPolygon" ? geom : null;
  } catch {
    return null;
  }
}

export function adaptDmaDetail(dmaId: string, raw: unknown): DmaDetailResponse {
  if (raw && typeof raw === "object" && "night_flow_series" in raw) {
    return raw as DmaDetailResponse;
  }
  const b = raw as BackendDmaDetail;

  // One point per calendar day (last reading wins), oldest first.
  const byDay = new Map<string, BackendMetric>();
  for (const m of [...(b.metrics ?? [])].sort((x, y) => x.ts.localeCompare(y.ts))) {
    byDay.set(m.ts.slice(0, 10), m);
  }
  const days = [...byDay.entries()];

  const nf = days.filter(([, m]) => m.nf != null) as [string, BackendMetric & { nf: number }][];
  const night_flow_series = nf.map(([date, m], i) => {
    const prior = baselineValues(nf, i, (row) => row.nf);
    return {
      date,
      observed_at: m.ts,
      night_flow_kl_h: m.nf,
      baseline_median_kl_h: prior.length ? median(prior) : null,
      baseline_low_kl_h: prior.length ? Math.min(...prior) : null,
      baseline_high_kl_h: prior.length ? Math.max(...prior) : null,
      synthetic: m.is_synthetic,
    };
  });

  const al = days.filter(([, m]) => m.apparent_loss != null) as [string, BackendMetric & { apparent_loss: number }][];
  const apparent_loss_series = al.map(([date, m], i) => {
    const prior = baselineValues(al, i, (row) => row.apparent_loss);
    return {
    date,
    apparent_loss_kl: m.apparent_loss,
    baseline_kl: prior.length ? median(prior) : null,
    billing_batch: (m.flags ?? []).some((f) => f.toLowerCase().includes("billing")),
    synthetic: m.is_synthetic,
    };
  });

  const themes = new Map<string, DmaDetailResponse["report_themes"][number]>();
  for (const r of b.reports_with_themes ?? []) {
    const id = r.report.root_id ?? r.report.report_id;
    const t = themes.get(id) ?? {
      theme_id: id,
      label: r.theme ?? "Unlabelled reports",
      member_count: 0,
      duplicates_collapsed: 0,
      channels: [],
      needs_review: false,
      sample_ids: [],
    };
    t.member_count += 1;
    if (r.report.report_id !== id) t.duplicates_collapsed += 1;
    if (!t.channels.includes(r.report.channel)) t.channels.push(r.report.channel);
    if (r.report.dma_id == null) t.needs_review = true;
    if (t.sample_ids.length < 3) t.sample_ids.push(r.report.report_id);
    themes.set(id, t);
  }

  const toSeverity = (s: string): "high" | "medium" | "low" => {
    const v = s?.toLowerCase();
    return v === "high" || v === "critical" ? "high" : v === "medium" ? "medium" : "low";
  };
  const toWoStatus = (s: string): "open" | "in_progress" | "closed" => {
    const v = s?.toLowerCase();
    return v === "closed" || v === "resolved" ? "closed" : v === "open" ? "open" : "in_progress";
  };

  const name = b.dma?.name ?? dmaId;
  return {
    dma_id: b.dma?.dma_id ?? dmaId,
    dma_name: name,
    zone: b.dma?.zone_code ?? "",
    coordinates: b.dma?.centroid
      ? { lat: b.dma.centroid.lat, lng: b.dma.centroid.lon }
      : null,
    boundary: parseBoundary(b.dma?.boundary_geojson),
    population_est: b.dma?.population_est,
    assessment: b.latest_assessment
      ? adaptAssessment(b.latest_assessment, { zone: b.dma?.zone_code, dma_name: name })
      : placeholderAssessment(dmaId, name, b.sim_now),
    night_flow_series,
    apparent_loss_series,
    report_themes: [...themes.values()],
    metrics: [...(b.metrics ?? [])].sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts)),
    critical_sites: b.critical_sites ?? [],
    flag_overlays: b.flag_overlays ?? [],
    citizen_reports: (b.reports_with_themes ?? []).map((row) => ({
      report_id: row.report.report_id, root_id: row.report.root_id, text: row.text,
      theme: row.theme, duplicate_method: row.duplicate_method, tentative_duplicate_parent: row.tentative_duplicate_parent,
    })),
    pressure_events: (b.pressure_events ?? []).map((e) => ({
      event_id: e.event_id,
      severity: toSeverity(e.severity),
      pressure_kpa: e.pressure_kpa,
      started_at: e.ts_start,
      status: e.ts_end ? ("resolved" as const) : ("open" as const),
      summary: `${e.pressure_kpa} kPa${e.sensor_id ? ` at ${e.sensor_id}` : ""}`,
    })),
    work_orders: (b.work_orders ?? []).map((w) => ({
      wo_id: w.wo_id,
      category: w.type,
      status: toWoStatus(w.status),
      opened_at: w.opened_at,
      sla_hours_left: w.sla_hours_remaining,
      summary: w.notes ?? w.type,
      owner: w.assignee_role,
      closed_at: w.closed_at,
      resolution: w.resolution_code,
    })),
  };
}
