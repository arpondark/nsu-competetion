export const POLL_INTERVAL_MS = 10_000;

export const queryKeys = {
  priorities: ["priorities"] as const,
  dma: (dmaId: string) => ["dma", dmaId] as const,
  cases: ["cases"] as const,
  crews: ["crews"] as const,
  caseDetail: (caseId: string) => ["case", caseId] as const,
  caseExplanation: (caseId: string) => ["case", caseId, "explanation"] as const,
  systemStatus: ["system", "status"] as const,
  runs: ["system", "runs"] as const,
  batches: ["ingest", "batches"] as const,
  rejects: ["ingest", "rejects"] as const,
  scenarios: ["ingest", "scenarios"] as const,
};
