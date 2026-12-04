import type {
  BilingualExplanation,
  CaseActionType,
  CaseRecord,
  DmaDetailResponse,
  EngineRoleName,
  IngestResult,
  OperatorRole,
  PrioritiesResponse,
  RejectRow,
  SystemStatusResponse,
} from "./types";
import {
  adaptAssessment,
  adaptCase,
  adaptDmaDetail,
  adaptDmaList,
  adaptIngestResult,
  adaptPriorities,
  adaptRejects,
  adaptSystemStatus,
  isUiCase,
  type BackendCase,
  type BackendCaseDetail,
  type DmaSummary,
} from "./adapters";

export type { DmaSummary } from "./adapters";
import type { CrewsResponse } from "./crews";

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      ...(init?.body instanceof FormData ? {} : { "Content-Type": "application/json" }),
      ...init?.headers,
    },
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    let message = text || `Request failed (${res.status})`;
    try {
      const j = JSON.parse(text);
      message = j.error?.message ?? j.message ?? j.detail ?? (typeof j.error === "string" ? j.error : message);
    } catch {
      /* plain-text error body */
    }
    throw new ApiError(message, res.status);
  }

  return res.json() as Promise<T>;
}

/* ---- DMA directory (static per run; cached for the session) ---- */

let dmaDirectory: Promise<Map<string, DmaSummary>> | null = null;

export function fetchDmas(): Promise<Map<string, DmaSummary>> {
  if (!dmaDirectory) {
    dmaDirectory = requestJson<Parameters<typeof adaptDmaList>[0]>("/api/v1/dmas")
      .then((list) => new Map(adaptDmaList(list).map((d) => [d.dma_id, d])))
      .catch((err) => {
        dmaDirectory = null; // retry next time
        throw err;
      });
  }
  return dmaDirectory;
}

async function dmasOrEmpty(): Promise<Map<string, DmaSummary>> {
  return fetchDmas().catch(() => new Map());
}

async function rawCases(): Promise<BackendCase[]> {
  return requestJson<BackendCase[]>("/api/v1/cases");
}

/* ---- Queue ---- */

export async function fetchPriorities(): Promise<PrioritiesResponse> {
  return fetchRanking(rawCases().catch(() => []));
}

async function fetchRanking(caseRequest: Promise<BackendCase[]>): Promise<PrioritiesResponse> {
  const [raw, dmas, cases] = await Promise.all([
    requestJson<unknown>("/api/v1/priorities"),
    dmasOrEmpty(),
    caseRequest,
  ]);
  const openCaseByDma = new Map(
    cases.filter((c) => c.status?.toUpperCase() !== "CLOSED").map((c) => [c.dma_id, c.case_id])
  );
  return adaptPriorities(raw, dmas, openCaseByDma);
}

export async function fetchDmaDetail(dmaId: string): Promise<DmaDetailResponse> {
  const raw = await requestJson<unknown>(`/api/v1/dmas/${encodeURIComponent(dmaId)}`);
  return adaptDmaDetail(dmaId, raw);
}

/* ---- Crews (live load: busy while holding unclosed cases) ---- */

export async function fetchCrews(): Promise<CrewsResponse> {
  return requestJson<CrewsResponse>("/api/v1/crews");
}

/* ---- Cases ---- */

export async function fetchCases(): Promise<CaseRecord[]> {
  const request = rawCases();
  const [raw, prios, dmas] = await Promise.all([
    request,
    fetchRanking(request).catch(() => null),
    dmasOrEmpty(),
  ]);
  const byDma = new Map(prios?.items.map((a) => [a.dma_id, a]) ?? []);
  return raw.map((c) => adaptCase(c, byDma.get(c.dma_id), dmas));
}

export async function fetchCase(caseId: string): Promise<CaseRecord> {
  const [raw, dmas] = await Promise.all([
    requestJson<unknown>(`/api/v1/cases/${encodeURIComponent(caseId)}`),
    dmasOrEmpty(),
  ]);
  if (isUiCase(raw)) return raw;
  const b = raw as BackendCaseDetail;
  const dma = dmas.get(b.case.dma_id);
  const assessment = b.latest_assessment
    ? adaptAssessment(b.latest_assessment, { zone: dma?.zone_code, dma_name: dma?.name })
    : undefined;
  return adaptCase(b.case, assessment, dmas, b.audit);
}

/** Opens a case for an area; a person still has to assign it. */
export async function createCase(dmaId: string, note: string, role: OperatorRole): Promise<{ case_id: string }> {
  return requestJson<{ case_id: string }>("/api/v1/cases", {
    method: "POST",
    headers: { "X-Role": role },
    body: JSON.stringify({ dma_id: dmaId, note }),
  });
}

export interface RankingRun {
  run_id: string;
  sim_now: string;
  computed_at: string;
  policy_version: string;
  trigger: string;
  fallback_used: boolean;
  duration_ms: number;
}

export interface IngestBatch {
  batch_id: string;
  file_name: string;
  entity: string;
  source: string;
  started_at: string;
  accepted: number;
  rejected: number;
}

export const fetchRuns = () => requestJson<RankingRun[]>("/api/v1/system/runs");
export const fetchBatches = () => requestJson<IngestBatch[]>("/api/v1/ingest/batches");
/** Resilience demo: make the next fusion run fail, then run it, so the fallback ranker takes over. */
export async function demoFusionFailure(): Promise<void> {
  await requestJson<unknown>("/api/v1/admin/fusion/fail-next", { method: "POST" });
  await requestJson<unknown>("/api/v1/admin/intelligence/run", { method: "POST" });
}

export async function runRanking(): Promise<void> {
  await requestJson<unknown>("/api/v1/admin/intelligence/run", { method: "POST" });
}

export interface TransitionPayload {
  action: CaseActionType;
  actor: string;
  role: OperatorRole;
  crew_id?: string;
  resolution_code?: string;
  note: string;
  evidence_reviewed?: boolean;
}

/** The backend reads the acting role from the X-Role header and checks it per action. */
export async function transitionCase(
  caseId: string,
  payload: TransitionPayload
): Promise<CaseRecord> {
  await requestJson<unknown>(`/api/v1/cases/${encodeURIComponent(caseId)}/transition`, {
    method: "POST",
    headers: { "X-Role": payload.role },
    body: JSON.stringify({
      action: payload.action,
      crew_id: payload.crew_id,
      note: payload.note,
      resolution_code: payload.resolution_code,
      evidence_reviewed: payload.evidence_reviewed,
    }),
  });
  return fetchCase(caseId);
}

type BackendExplanation = { text: string; kind?: string; template?: string; generated_at?: string };

export async function fetchCaseExplanation(caseId: string): Promise<BilingualExplanation> {
  const url = (lang: string) =>
    `/api/v1/cases/${encodeURIComponent(caseId)}/explanation?lang=${lang}`;
  const [en, bn] = await Promise.all([
    requestJson<BackendExplanation & Partial<BilingualExplanation>>(url("en")),
    requestJson<BackendExplanation>(url("bn")),
  ]);
  if (en.en !== undefined && en.bn !== undefined) return en as BilingualExplanation;
  const isAi = (e: BackendExplanation) => /llm|ai/i.test(e.kind ?? "");
  return {
    en: en.text,
    bn: bn.text,
    source: isAi(en) || isAi(bn) ? "ai" : "template",
    generated_at: en.generated_at,
  };
}

export function getAuditExportUrl(): string {
  return "/api/v1/cases/audit/export";
}

/* ---- Ingest ---- */

export interface ReplayScenario {
  id: string;
  title: string;
  description: string;
  affected_dma_ids: string[];
  /** true for a bundle the operator uploaded (ids U1, U2, ...); false for organiser scenarios A-E. */
  custom?: boolean;
  files?: string[];
  uploaded_at?: string | null;
}

export const fetchScenarios = () => requestJson<ReplayScenario[]>("/api/v1/ingest/scenarios");

/** Stores an uploaded scenario bundle in the backend so it can be replayed (and replayed again after a reset). */
export async function uploadScenario(files: File[], title: string, simNow?: string): Promise<ReplayScenario> {
  const form = new FormData();
  for (const file of files) form.append("files", file);
  if (title.trim()) form.append("title", title.trim());
  if (simNow) form.append("now", simNow);
  return requestJson<ReplayScenario>("/api/v1/ingest/scenarios", { method: "POST", body: form });
}

export async function deleteScenario(id: string): Promise<void> {
  await requestJson(`/api/v1/ingest/scenarios/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export async function replayScenario(scenarioId: string): Promise<IngestResult> {
  const raw = await requestJson<unknown>(
    `/api/v1/ingest/scenario/${encodeURIComponent(scenarioId)}`,
    { method: "POST" }
  );
  return adaptIngestResult(raw);
}

export async function resetBaseline(): Promise<{ clock: string; run_id: string | null; intelligence_status: string }> {
  return requestJson("/api/v1/ingest/reset", { method: "POST" });
}

export async function uploadIngestFiles(files: File[]): Promise<IngestResult> {
  const form = new FormData();
  for (const file of files) {
    form.append("files", file);
  }
  const raw = await requestJson<unknown>("/api/v1/ingest/upload", {
    method: "POST",
    body: form,
  });
  return adaptIngestResult(raw);
}

export async function fetchRejects(): Promise<RejectRow[]> {
  const raw = await requestJson<Parameters<typeof adaptRejects>[0]>("/api/v1/ingest/rejects");
  return adaptRejects(raw);
}

/* ---- System ---- */

export async function fetchSystemStatus(): Promise<SystemStatusResponse> {
  const [raw, dmas] = await Promise.all([
    requestJson<unknown>("/api/v1/system/status"),
    dmasOrEmpty(),
  ]);
  return adaptSystemStatus(raw, dmas);
}

export async function toggleEngineRole(
  role: EngineRoleName,
  enabled: boolean
): Promise<SystemStatusResponse> {
  const verb = enabled ? "enable" : "disable";
  await requestJson<unknown>(
    `/api/v1/admin/roles/${encodeURIComponent(role)}/${verb}`,
    { method: "POST" }
  );
  return fetchSystemStatus();
}
