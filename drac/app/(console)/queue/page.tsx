"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import { ApiError, fetchCases, fetchHistoricalPriorities, fetchPriorities } from "@/lib/api";
import { POLL_INTERVAL_MS, queryKeys } from "@/lib/queries";
import { formatDhakaDateTime } from "@/lib/time";
import { CREWS, onShift } from "@/lib/crews";
import { QueueTable } from "@/components/dashboard/QueueTable";
import { CaseBrief } from "@/components/dashboard/CaseBrief";
import { CrewBoard } from "@/components/dashboard/CrewBoard";
import { Empty, PageHead, Panel, SkeletonRows } from "@/components/ui/primitives";

export default function DashboardPage() {
  const priorities = useQuery({ queryKey: queryKeys.priorities, queryFn: fetchPriorities, refetchInterval: POLL_INTERVAL_MS });
  const casesQ = useQuery({ queryKey: queryKeys.cases, queryFn: fetchCases, refetchInterval: POLL_INTERVAL_MS });
  const [picked, setPicked] = useState<string>();
  const [showHistory, setShowHistory] = useState(false);
  const outage = priorities.error instanceof ApiError && priorities.error.status === 503;
  const history = useQuery({
    queryKey: ["priorities", "historical"],
    queryFn: fetchHistoricalPriorities,
    enabled: outage && showHistory,
  });

  const data = priorities.isError ? (outage && showHistory ? history.data : null) : priorities.data;
  if (!data) {
    return (
      <Panel>
        {priorities.isError ? (
          <>
            <Alert severity="error" action={<Button color="inherit" onClick={() => priorities.refetch()}>Retry now</Button>}>
              Current ranking unavailable. Retrying every 10 s.
            </Alert>
            {outage && !showHistory && <Button onClick={() => { setShowHistory(true); void history.refetch(); }}>View historical ranking</Button>}
            {outage && showHistory && <p className="p-3">{history.isFetching ? "Loading historical ranking…" :
              history.isError ? "Historical ranking could not be loaded." : "No historical ranking available."}</p>}
          </>
        ) : (
          <SkeletonRows rows={8} />
        )}
      </Panel>
    );
  }

  const historical = data.assessment_status === "historical";
  const rankingUnavailable = data.assessment_status === "unavailable" || data.source_health?.ranking === "unavailable";
  const items = data.items;
  const cases = casesQ.data ?? [];
  const openCases = cases.filter((c) => c.status !== "closed");
  const selected = items.find((a) => a.dma_id === picked) ?? items[0];
  const degraded = items.filter((a) => ["stale", "offline"].includes(a.data_freshness.pressure_feed));
  const free = CREWS.filter((c) => onShift(c, data.as_of) && c.status === "available");
  const waiting = items.filter((a) => a.crew_suggestion && !a.crew_suggestion.crew_id);

  const figures = [
    { label: "Need human review", value: items.filter((a) => a.review_required).length, of: `of ${data.total_dmas} areas`, tone: "text-error" },
    { label: "Suspected leaks", value: items.filter((a) => a.risk_type === "suspected_leak").length, of: "verify before excavation", tone: "text-warning" },
    { label: "Late or missing pressure", value: degraded.length, of: degraded.map((a) => a.dma_id.replace("DMA-", "")).join(", ") || "all feeds current", tone: "" },
    { label: "Open cases", value: casesQ.data ? openCases.length : "–", of: casesQ.data ? `${openCases.filter((c) => c.status === "open").length} not yet assigned` : "case list unavailable", tone: "" },
    { label: "Crews free now", value: free.length, of: `${waiting.length} area${waiting.length === 1 ? "" : "s"} waiting for a crew`, tone: free.length ? "text-success" : "text-error" },
  ];

  return (
    <div className="space-y-4">
      <PageHead
        title="Control room dashboard"
        note={`${historical ? "Historical ranking" : "Ranking"} as of ${formatDhakaDateTime(data.as_of)} (UTC+6).`}
        actions={<Button variant="outlined" component={Link} href="/data">Replay a scenario</Button>}
      />

      {historical && (
        <Alert severity="warning" action={<Button color="inherit" onClick={() => setShowHistory(false)}>Hide history</Button>}>
          Current ranking unavailable. Showing a read-only historical ranking from {formatDhakaDateTime(data.as_of)}.
        </Alert>
      )}
      {rankingUnavailable && <Alert severity="error">Current ranking unavailable. The ranking stage did not produce a queue.</Alert>}
      {!historical && !rankingUnavailable && data.engine_status === "degraded" && (
        <Alert severity="warning">Current assessment is degraded. Check role availability and historical evidence before acting.</Alert>
      )}

      {!historical && !rankingUnavailable && <div className="stats stats-vertical w-full border border-base-300 bg-base-100 md:stats-horizontal">
        {figures.map((f) => (
          <div key={f.label} className="stat px-4 py-2.5">
            <div className="stat-title text-[13px] text-secondary">{f.label}</div>
            <div className={`stat-value text-[26px] ${f.tone}`}>{f.value}</div>
            <div className="stat-desc truncate text-secondary">{f.of}</div>
          </div>
        ))}
      </div>}

      {rankingUnavailable ? null : items.length === 0 ? (
        <Panel>
          <Empty>No areas are ranked yet. Replay a scenario from Data & scenarios.</Empty>
        </Panel>
      ) : (
        <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_390px] 2xl:grid-cols-[minmax(0,1fr)_470px]">
          <div className="min-w-0 space-y-4">
            <QueueTable items={items} cases={cases} selectedId={selected?.dma_id} onSelect={setPicked} />
            {!historical && <CrewBoard now={data.as_of} items={items} />}
          </div>
          {selected && (
            <div className="min-w-0 xl:sticky xl:top-2 xl:max-h-[calc(100vh-1rem)] xl:overflow-y-auto">
              <CaseBrief key={selected.dma_id} a={selected} record={openCases.find((c) => c.dma_id === selected.dma_id)} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
