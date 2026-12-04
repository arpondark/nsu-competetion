import type {
  CaseActionType,
  CaseDetailResponse,
  CaseRecord,
  CrewsResponse,
  DmaDetailResponse,
  DmaListItem,
  ExplanationResponse,
  OperatorRole,
  PrioritiesResponse,
  RejectRow,
  ScenarioInfo,
  SystemStatusResponse,
} from "./types";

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
    cache: "no-store",
    headers: {
      ...(init?.body instanceof FormData
        ? {}
        : { "Content-Type": "application/json" }),
      ...init?.headers,
    },
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    let message = text || `Request failed (${res.status})`;
    try {
      const parsed = JSON.parse(text) as { message?: string; error?: string };
      message = parsed.message ?? parsed.error ?? message;
    } catch {
      // keep raw text
    }
    throw new ApiError(message, res.status);
  }

  return res.json() as Promise<T>;
}

export function fetchPriorities(): Promise<PrioritiesResponse> {
  return requestJson<PrioritiesResponse>("/api/v1/priorities");
}

export function fetchDmas(): Promise<DmaListItem[]> {
  return requestJson<DmaListItem[]>("/api/v1/dmas");
}

export function fetchDmaDetail(dmaId: string): Promise<DmaDetailResponse> {
  return requestJson<DmaDetailResponse>(
    `/api/v1/dmas/${encodeURIComponent(dmaId)}`
  );
}

export function fetchCases(): Promise<CaseRecord[]> {
  return requestJson<CaseRecord[]>("/api/v1/cases");
}

export function fetchCaseDetail(caseId: string): Promise<CaseDetailResponse> {
  return requestJson<CaseDetailResponse>(
    `/api/v1/cases/${encodeURIComponent(caseId)}`
  );
}

export function createCase(
  dmaId: string,
  note: string,
  role: OperatorRole
): Promise<CaseRecord> {
  return requestJson<CaseRecord>("/api/v1/cases", {
    method: "POST",
    headers: { "X-Role": role },
    body: JSON.stringify({ dma_id: dmaId, note }),
  });
}

export interface TransitionPayload {
  action: CaseActionType;
  role: OperatorRole;
  crew_id?: string;
  resolution_code?: string;
  note: string;
  evidence_reviewed?: boolean;
}

export function transitionCase(
  caseId: string,
  payload: TransitionPayload
): Promise<CaseRecord> {
  const { role, ...body } = payload;
  return requestJson<CaseRecord>(
    `/api/v1/cases/${encodeURIComponent(caseId)}/transition`,
    {
      method: "POST",
      headers: { "X-Role": role },
      body: JSON.stringify(body),
    }
  );
}

export function fetchCaseExplanation(
  caseId: string,
  lang: "en" | "bn"
): Promise<ExplanationResponse> {
  return requestJson<ExplanationResponse>(
    `/api/v1/cases/${encodeURIComponent(caseId)}/explanation?lang=${lang}`
  );
}

export function fetchDmaExplanation(
  dmaId: string,
  lang: "en" | "bn"
): Promise<ExplanationResponse> {
  return requestJson<ExplanationResponse>(
    `/api/v1/dmas/${encodeURIComponent(dmaId)}/explanation?lang=${lang}`
  );
}

export function getAuditExportUrl(): string {
  return "/api/v1/cases/audit/export";
}

export function fetchCrews(): Promise<CrewsResponse> {
  return requestJson<CrewsResponse>("/api/v1/crews");
}

export function fetchScenarios(): Promise<ScenarioInfo[]> {
  return requestJson<ScenarioInfo[]>("/api/v1/ingest/scenarios");
}

export function replayScenario(
  scenarioId: string
): Promise<Record<string, unknown>> {
  return requestJson<Record<string, unknown>>(
    `/api/v1/ingest/scenario/${encodeURIComponent(scenarioId)}`,
    { method: "POST" }
  );
}

export function resetBaseline(): Promise<Record<string, unknown>> {
  return requestJson<Record<string, unknown>>("/api/v1/ingest/reset", {
    method: "POST",
  });
}

export function uploadIngestFiles(
  files: File[]
): Promise<Record<string, unknown>[]> {
  const form = new FormData();
  for (const file of files) {
    form.append("files", file);
  }
  return requestJson<Record<string, unknown>[]>("/api/v1/ingest/upload", {
    method: "POST",
    body: form,
  });
}

export function fetchRejects(): Promise<RejectRow[]> {
  return requestJson<RejectRow[]>("/api/v1/ingest/rejects");
}

export function fetchSystemStatus(): Promise<SystemStatusResponse> {
  return requestJson<SystemStatusResponse>("/api/v1/system/status");
}

export function toggleEngineRole(
  role: string,
  enabled: boolean
): Promise<Record<string, unknown>> {
  const verb = enabled ? "enable" : "disable";
  return requestJson<Record<string, unknown>>(
    `/api/v1/admin/roles/${encodeURIComponent(role)}/${verb}`,
    { method: "POST" }
  );
}

export function runIntelligence(): Promise<Record<string, unknown>> {
  return requestJson<Record<string, unknown>>("/api/v1/admin/intelligence/run", {
    method: "POST",
  });
}

export function armFusionFailure(): Promise<Record<string, unknown>> {
  return requestJson<Record<string, unknown>>("/api/v1/admin/fusion/fail-next", {
    method: "POST",
  });
}
