export const POLL_INTERVAL_MS = 10_000;

export const queryKeys = {
  priorities: ["priorities"] as const,
  dmas: ["dmas"] as const,
  dma: (dmaId: string) => ["dma", dmaId] as const,
  dmaExplanation: (dmaId: string, lang: "en" | "bn") =>
    ["dma", dmaId, "explanation", lang] as const,
  cases: ["cases"] as const,
  caseDetail: (caseId: string) => ["case", caseId] as const,
  caseExplanation: (caseId: string, lang: "en" | "bn") =>
    ["case", caseId, "explanation", lang] as const,
  crews: ["crews"] as const,
  scenarios: ["ingest", "scenarios"] as const,
  rejects: ["ingest", "rejects"] as const,
  systemStatus: ["system", "status"] as const,
};
