/** Live platform event feed (GET /api/v1/system/events): ingest, replays, engine runs, fusion, cases, crews. */
export interface PlatformEvent {
  seq: number;
  time: string;
  level: "INFO" | "WARN" | "ERROR" | string;
  event: string;
  logger: string;
  message: string;
  fields: Record<string, string | null>;
}

export interface EventsResponse {
  latest_seq: number;
  events: PlatformEvent[];
}

export async function fetchEvents(after: number, limit = 500): Promise<EventsResponse> {
  const res = await fetch(`/api/v1/system/events?after=${after}&limit=${limit}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`Event feed unavailable (${res.status})`);
  return res.json() as Promise<EventsResponse>;
}

/** Current end of the feed, so a log panel can show only what happens after an action starts. */
export async function fetchLatestEventSeq(): Promise<number> {
  try {
    return (await fetchEvents(Number.MAX_SAFE_INTEGER, 1)).latest_seq;
  } catch {
    return 0;
  }
}

const f = (e: PlatformEvent, k: string) => e.fields[k] ?? "";
const dma = (e: PlatformEvent) => f(e, "dma_id") || f(e, "dma");

/** One readable line per event. Unknown events fall back to the raw message. */
export function describeEvent(e: PlatformEvent): string {
  switch (e.event) {
    case "data_reset": return `Baseline reset, clock set to ${f(e, "clock")}`;
    case "samples_loaded": return `Data_Pack samples loaded`;
    case "scenario_replayed": return `Scenario ${f(e, "scenario")} replayed: ${f(e, "files")} file(s), ${f(e, "accepted")} rows accepted, ${f(e, "rejected")} rejected`;
    case "scenario_uploaded": return `Scenario ${f(e, "scenario")} uploaded ("${f(e, "title")}"): ${f(e, "files")} file(s) — ${f(e, "entities").replaceAll("_", " ")}`;
    case "upload_received": return `Upload processed: ${f(e, "files")} file(s), ${f(e, "accepted")} rows accepted, ${f(e, "rejected")} rejected`;
    case "ingest_batch_completed": return `${f(e, "file")} (${f(e, "entity").replaceAll("_", " ")}): ${f(e, "accepted")} accepted, ${f(e, "rejected")} rejected`;
    case "ingest_row_rejected": return `${f(e, "file")} row ${f(e, "row")} rejected: ${f(e, "reason_code")}${f(e, "reason") ? ` (${f(e, "reason")})` : ""}`;
    case "intel_run_started": return `Ranking run started for ${f(e, "dma_count")} areas at sim time ${f(e, "now")}`;
    case "intel_run_finished": return `Ranking run finished: ${f(e, "dma_count")} areas ranked in ${f(e, "duration_ms")} ms`;
    case "intel_run_aborted": return `Ranking run aborted: ${f(e, "error_class")}; previous ranking kept`;
    case "role_result": return `${dma(e)} · ${f(e, "role")} role ${f(e, "status")}${f(e, "score") ? `, score ${f(e, "score")}` : ""}`;
    case "role_failed": return `${dma(e)} · ${f(e, "role")} role FAILED: ${f(e, "error_class") || e.message}`;
    case "fusion_decision": return `${dma(e)} · ${f(e, "risk_type").replaceAll("_", " ")}, priority ${f(e, "priority")}, confidence ${f(e, "confidence")}${f(e, "review_required") === "true" ? ", needs human review" : ""}`;
    case "fallback_used": return `${dma(e)} · fusion unavailable: fallback ranker used, flagged for human review`;
    case "case_transition": return `${f(e, "case_id")}: ${f(e, "action")} (${f(e, "from") || "new"} → ${f(e, "to")}) by ${f(e, "actor_role")}`;
    case "crew_released": return `${f(e, "crew_id")} released from ${f(e, "case_id")}: free for its next job`;
    case "llm_fallback": return `AI wording unavailable, template explanation used`;
    case "ranking_persist_failed": return `Ranking not saved to the database (kept in memory)`;
    case "db_error": return `Database error: ${e.message}`;
    default: return e.message || e.event.replaceAll("_", " ");
  }
}

export type EventKind = "ingest" | "reject" | "engine" | "fusion" | "case" | "warn";

export function eventKind(e: PlatformEvent): EventKind {
  if (e.level === "ERROR" || e.event.endsWith("_failed") || e.event.endsWith("_aborted") || e.event === "fallback_used") return "warn";
  if (e.event === "ingest_row_rejected") return "reject";
  if (e.event.startsWith("ingest") || ["scenario_replayed", "scenario_uploaded", "upload_received", "data_reset", "samples_loaded", "restored_from_db", "startup_load"].includes(e.event)) return "ingest";
  if (e.event === "fusion_decision" || e.event === "role_result") return "fusion";
  if (e.event.startsWith("case") || e.event.startsWith("crew")) return "case";
  if (e.level === "WARN") return "warn";
  return "engine";
}
