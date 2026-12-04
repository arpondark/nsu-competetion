"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { fetchDmaDetail, fetchPriorities } from "@/lib/api";
import { POLL_INTERVAL_MS, queryKeys } from "@/lib/queries";
import { formatDhakaDateTime, formatUtcTooltip } from "@/lib/time";
import { formatRiskType, formatWorkOrderCategory } from "@/lib/wording";
import { actionLabel, assessmentDataLabel, confidence, feedLabel, humanize, number } from "@/lib/operations";
import { MetricPlot } from "@/components/dma/MetricPlot";
import { FusionEvidence, ModelEvidencePanels } from "@/components/dma/ModelEvidence";
import { SkeletonRows } from "@/components/ui/primitives";

export default function DmaDetailPage() {
  const id = useParams<{dmaId: string}>().dmaId;
  const query = useQuery({ queryKey: queryKeys.dma(id), queryFn: () => fetchDmaDetail(id), refetchInterval: POLL_INTERVAL_MS });
  const priority = useQuery({ queryKey: queryKeys.priorities, queryFn: fetchPriorities });
  if (!query.data) return <section className="ops-panel">{query.isError ? <div className="ops-empty">District details unavailable. {query.error.message}</div> : <SkeletonRows rows={8} />}</section>;
  const detail = query.data;
  const row = detail.assessment;
  const caseId = priority.data?.items.find(item => item.dma_id === id)?.case_id;
  const stats = [["Investigation risk", number(row.scores.fused_risk)], ["Evidence confidence", row.pending ? "—" : confidence(row.confidence)], ["Operational impact", number(row.scores.impact)], ["Priority score", number(row.priority_score)]];
  const latest = detail.metrics?.at(-1);

  return <div className="ops-stack">
    <Link href="/map" className="ops-text-link back-link"><ArrowLeft size={14} /> DMA directory</Link>
    <div className="ops-heading"><div><h1>{detail.dma_name}</h1><p>{id} · Zone {detail.zone} · {row.pending ? "No current ranking" : `Rank ${row.rank}`}</p></div>{caseId && <Link className="ops-primary" href={`/cases/${caseId}`}>Open investigation {caseId}</Link>}</div>
    {query.isError && <div role="status" className="console-notice">Refresh failed. Showing last successful district details.</div>}
    <section className="ops-panel decision-summary">
      <div><small>Detected pattern</small><strong>{row.pending ? "Unavailable" : formatRiskType(row.risk_type)}</strong></div>
      <div><small>Recommended action</small><strong>{row.pending ? "Unavailable" : actionLabel(row.recommended_action)}</strong></div>
      <div><small>Evidence freshness</small><strong>{assessmentDataLabel(row, query.isError)} · {feedLabel(row.data_freshness.pressure_feed)}</strong><span title={formatUtcTooltip(row.data_freshness.metrics_observed_at)}>{formatDhakaDateTime(row.data_freshness.metrics_observed_at)}</span></div>
      <div><small>Operator authorization</small><strong>{row.review_required ? "Evidence review required" : "Human confirmation required"}</strong></div>
    </section>
    <div className="ops-kpis">{stats.map(([label, value]) => <section className="ops-kpi" key={label}><div>{label}</div><strong>{value}</strong><p>{label === "Evidence confidence" ? "Evidence coverage and reliability" : "Triage scale · maximum 100"}</p></section>)}</div>
    <div className="ops-workspace"><MetricPlot detail={detail} kind="night" /><MetricPlot detail={detail} kind="balance" /></div>
    <div className="ops-workspace"><MetricPlot detail={detail} kind="volume" /><section className="ops-panel"><div className="ops-section-head"><h2>Latest readings and pressure evidence</h2></div>
      <dl className="ops-readings">
        <div><dt>Inflow</dt><dd>{latest?.inflow == null ? "Unavailable" : number(latest.inflow) + " kL"}</dd></div>
        <div><dt>Metered consumption</dt><dd>{latest?.consumption == null ? "Unavailable" : number(latest.consumption) + " kL"}</dd></div>
        <div><dt>Pressure feed</dt><dd>{feedLabel(row.data_freshness.pressure_feed)}</dd></div>
        <div><dt>Last live signal</dt><dd>{formatDhakaDateTime(row.data_freshness.pressure_last_live_at)}</dd></div>
      </dl>
      <div className="model-content">{detail.pressure_events.length ? <><h3>Recorded pressure events</h3><ul className="limitations">{detail.pressure_events.map(event => <li key={event.event_id}>{event.event_id} · {number(event.pressure_kpa)} kPa · {formatDhakaDateTime(event.started_at)} · {event.status}</li>)}</ul><p className="muted-copy">These event measurements are historical evidence.</p></> : <p className="muted-copy">No pressure measurements are available.</p>}</div>
    </section></div>
    <ModelEvidencePanels assessment={row} />
    <FusionEvidence assessment={row} />
    <div className="ops-workspace">
      <section className="ops-panel"><div className="ops-section-head"><h2>Citizen reports</h2><span>{row.roles.reports.total_reports ?? "—"} scoped · {row.roles.reports.distinct_themes ?? "—"} distinct</span></div>
        {detail.citizen_reports?.length ? <ul className="records-list">{detail.citizen_reports.map(report => <li key={report.report_id}><strong>{report.report_id}</strong> · {humanize(report.theme)}{report.duplicate_method && <span className="ops-tag"> {humanize(report.duplicate_method)} duplicate</span>}{report.tentative_duplicate_parent && <span className="ops-tag" data-tone="warn">Tentative match · {report.tentative_duplicate_parent}</span>}{report.text && <p lang={/[\u0980-\u09ff]/u.test(report.text) ? "bn" : "en"}>{report.text}</p>}</li>)}</ul> : <p className="ops-empty">No reports returned for this district.</p>}
      </section>
      <section className="ops-panel"><div className="ops-section-head"><h2>Work-order history</h2></div>{detail.work_orders.length ? <ul className="records-list">{detail.work_orders.map(order => <li key={order.wo_id}><strong>{order.wo_id}</strong> · {formatWorkOrderCategory(order.category)} <span className="ops-tag" data-tone={order.status === "closed" ? "good" : "warn"}>{humanize(order.status)}</span><p>{order.owner && `Owner: ${humanize(order.owner)}. `}{order.closed_at ? `Closed ${formatDhakaDateTime(order.closed_at)}.` : order.sla_hours_left != null ? `${order.sla_hours_left} h SLA left.` : "SLA unavailable."}</p>{order.resolution && <p>{humanize(order.resolution)}</p>}</li>)}</ul> : <p className="ops-empty">No work orders returned.</p>}</section>
    </div>
  </div>;
}
