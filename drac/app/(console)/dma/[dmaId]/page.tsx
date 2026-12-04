"use client";

import React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import { fetchDmaDetail, fetchPriorities } from "@/lib/api";
import { POLL_INTERVAL_MS, queryKeys } from "@/lib/queries";
import { formatDhakaDateTime } from "@/lib/time";
import { formatWorkOrderCategory } from "@/lib/wording";
import { ConfidenceMeter, FreshnessBadge, ReviewRequiredTag, RiskTypeBadge } from "@/components/queue/QueueBadges";
import { SignalPanel } from "@/components/case/SignalPanel";
import { formatScore } from "@/lib/assessment";
import { EvidenceList, ScoreBreakdown } from "@/components/case/CaseEvidenceAndPanels";
import { LossChart, NightFlowChart } from "@/components/dma/DmaCharts";
import { Empty, PageHead, Panel, Section, SkeletonRows } from "@/components/ui/primitives";

export default function DmaDetailPage() {
  const params = useParams<{ dmaId: string }>();
  const dmaId = decodeURIComponent(params.dmaId);
  const q = useQuery({ queryKey: queryKeys.dma(dmaId), queryFn: () => fetchDmaDetail(dmaId), refetchInterval: POLL_INTERVAL_MS });
  const priorities = useQuery({ queryKey: queryKeys.priorities, queryFn: fetchPriorities });

  const d = q.data;
  if (!d) {
    return <Panel>{q.isError ? <Alert severity="error">Couldn&apos;t load {dmaId}: {q.error.message}</Alert> : <SkeletonRows rows={8} />}</Panel>;
  }
  const a = d.assessment;
  const caseId = priorities.data?.items.find((x) => x.dma_id === dmaId)?.case_id;

  return (
    <div className="space-y-4">
      <PageHead
        title={`${d.dma_name} · ${d.dma_id}`}
        note={`Zone ${d.zone}${d.population_est ? ` · population about ${d.population_est.toLocaleString("en-US")}` : ""}`}
        actions={
          <>
            <Button component={Link} href="/queue">Back to dashboard</Button>
            {caseId && <Button variant="contained" component={Link} href={`/cases/${encodeURIComponent(caseId)}`}>Open case {caseId}</Button>}
          </>
        }
      />
      {q.isError && <Alert severity="error">Stale view: the last refresh failed.</Alert>}
      {a.historical && <Alert severity="warning">Current assessment unavailable. Showing historical evidence.</Alert>}

      <Panel className="flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
        <span className="font-bold">{a.pending ? "Assessment unavailable" : `${a.historical ? "Historical rank" : "Rank"} ${a.rank} · priority ${formatScore(a.priority_score)}`}</span>
        {!a.pending && <RiskTypeBadge riskType={a.risk_type} />}
        <ReviewRequiredTag required={a.review_required} reasons={a.caveats} />
        <ConfidenceMeter confidence={a.confidence} level={a.confidence_level} feedState={a.data_freshness.pressure_feed} reasons={a.confidence_reasons} />
        <FreshnessBadge feedState={a.data_freshness.pressure_feed} lastLiveAt={a.data_freshness.pressure_last_live_at} />
      </Panel>

      <div className="grid gap-4 xl:grid-cols-2">
        <NightFlowChart data={d.night_flow_series} />
        <LossChart data={d.apparent_loss_series} />
      </div>

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_440px]">
        <EvidenceList evidence={a.evidence} />
        <Section title="Signals and fusion">
          <div className="pb-3"><SignalPanel a={a} /></div>
        </Section>
      </div>

      {!a.pending && <ScoreBreakdown a={a} />}
      <div className="grid items-start gap-4 lg:grid-cols-3">
        <Section title="Citizen report themes" note="Duplicates and reposts are collapsed before counting.">
          {d.report_themes.length === 0 ? <Empty>No citizen reports for this area.</Empty> : (
            <ul className="divide-y divide-base-300">
              {d.report_themes.map((t) => (
                <li key={t.theme_id} className="px-4 py-2.5">
                  <div className="font-bold">{t.label}</div>
                  <div className="text-[13px] text-secondary">
                    {t.member_count} reports, {t.duplicates_collapsed} linked as duplicates · {t.channels.join(", ")}
                  </div>
                  <div className="text-[12px] text-secondary">{t.sample_ids.join(", ")}</div>
                  {t.needs_review && <div className="text-[12.5px] font-bold text-error">Location needs verification</div>}
                </li>
              ))}
            </ul>
          )}
        </Section>
        <Section title="Pressure events">
          {d.pressure_events.length === 0 ? <Empty>No pressure events recorded.</Empty> : (
            <ul className="divide-y divide-base-300">
              {d.pressure_events.map((e) => (
                <li key={e.event_id} className="px-4 py-2.5">
                  <div className="flex justify-between gap-2 font-bold"><span>{e.event_id}</span><span>{e.pressure_kpa} kPa</span></div>
                  <div className="text-[13px] text-secondary">{e.severity} severity, {e.status} · started {formatDhakaDateTime(e.started_at)}</div>
                </li>
              ))}
            </ul>
          )}
        </Section>
        <Section title="Work orders">
          {d.work_orders.length === 0 ? <Empty>No work orders for this area.</Empty> : (
            <ul className="divide-y divide-base-300">
              {d.work_orders.map((w) => (
                <li key={w.wo_id} className="px-4 py-2.5">
                  <div className="flex justify-between gap-2 font-bold"><span>{w.wo_id}</span><span className="capitalize">{w.status.replace("_", " ")}</span></div>
                  <div className="text-[13.5px]">{formatWorkOrderCategory(w.category)}</div>
                  <div className="text-[13px] text-secondary">
                    Opened {formatDhakaDateTime(w.opened_at)}{w.sla_hours_left != null ? ` · ${w.sla_hours_left} h SLA left` : ""}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>
    </div>
  );
}
