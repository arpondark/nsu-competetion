"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import { fetchCases, fetchPriorities } from "@/lib/api";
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

  const data = priorities.data;
  if (!data) {
    return (
      <Panel>
        {priorities.isError ? (
          <Alert severity="error" action={<Button color="inherit" onClick={() => priorities.refetch()}>Retry now</Button>}>
            Couldn&apos;t load the ranking, so nothing is shown. Retrying every 10 s.
          </Alert>
        ) : (
          <SkeletonRows rows={8} />
        )}
      </Panel>
    );
  }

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
        note={`Which area to investigate first, and why. Ranking as of ${formatDhakaDateTime(data.as_of)}.`}
        actions={<Button variant="outlined" component={Link} href="/data">Replay a scenario</Button>}
      />

      {priorities.isError && (
        <Alert severity="error">Stale view: the last refresh failed. This is the ranking from {formatDhakaDateTime(data.as_of)}.</Alert>
      )}

      <div className="stats stats-vertical w-full border border-base-300 bg-base-100 md:stats-horizontal">
        {figures.map((f) => (
          <div key={f.label} className="stat px-4 py-2.5">
            <div className="stat-title text-[13px] text-secondary">{f.label}</div>
            <div className={`stat-value text-[26px] ${f.tone}`}>{f.value}</div>
            <div className="stat-desc truncate text-secondary">{f.of}</div>
          </div>
        ))}
      </div>

      {items.length === 0 ? (
        <Panel>
          <Empty>No areas are ranked yet. Replay a scenario from Data & scenarios.</Empty>
        </Panel>
      ) : (
        <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_390px] 2xl:grid-cols-[minmax(0,1fr)_470px]">
          <div className="min-w-0 space-y-4">
            <QueueTable items={items} cases={cases} selectedId={selected?.dma_id} onSelect={setPicked} />
            <CrewBoard now={data.as_of} items={items} />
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
