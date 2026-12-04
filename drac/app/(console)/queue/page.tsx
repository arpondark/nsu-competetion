"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ArrowDownRight, ArrowRight, ClipboardList, Droplet, Gauge, MapPin } from "lucide-react";
import { DmaMap, MapLegend, useReducedMotion } from "@/components/map/DmaMap";
import { MetricPlot } from "@/components/dma/MetricPlot";
import { SkeletonRows } from "@/components/ui/primitives";
import { fetchSystemStatus } from "@/lib/api";
import { actionLabel, assessmentDataLabel, confidence, feedLabel, number } from "@/lib/operations";
import { POLL_INTERVAL_MS, queryKeys } from "@/lib/queries";
import { formatRiskType } from "@/lib/wording";
import { formatDhakaDateTime, formatUtcTooltip } from "@/lib/time";
import { useOperations } from "@/lib/useOperations";

export default function Overview() {
  const [selected, setSelected] = useState<string | null>(null);
  const { priorities, directory, details, records, items, areas } = useOperations();
  const { data: status } = useQuery({ queryKey: queryKeys.systemStatus, queryFn: fetchSystemStatus, refetchInterval: POLL_INTERVAL_MS });
  const reducedMotion = useReducedMotion();
  const selectedId = selected ?? items[0]?.dma_id ?? areas[0]?.dma_id ?? null;
  const picked = items.find((row) => row.dma_id === selectedId);
  const detail = records.find((row) => row.dma_id === selectedId);
  const latest = detail?.metrics?.at(-1);
  const latestBalances = records.flatMap(row => {
    const value = row.metrics?.at(-1)?.apparent_loss;
    return value == null ? [] : [value];
  });
  const workOrders = new Set(records.flatMap(row => row.work_orders.filter(wo => wo.status !== "closed").map(wo => wo.wo_id)));
  const totalAreas = directory.data?.size;
  const fullyLoaded = totalAreas != null && details.length === totalAreas && details.every(row => row.isSuccess);
  const highPriority = items.filter(row => row.priority_score != null && row.priority_score >= 70).length;
  const first = items[0];
  const kpis = [
    { label: "Monitored DMAs", value: number(totalAreas), note: "District metered areas", icon: MapPin },
    { label: "High-priority investigations", value: priorities.data ? number(highPriority) : "—", note: "Priority score ≥ 70 / 100", icon: Gauge },
    { label: "Apparent water-balance discrepancy", value: latestBalances.length ? number(latestBalances.reduce((sum, reading) => sum + reading, 0)) : "—", unit: "kL", note: latestBalances.length ? `Signed total · latest reading in ${latestBalances.length}/${totalAreas ?? "—"} DMAs` : "Inflow minus metered consumption", icon: Droplet },
    { label: "Open work orders", value: fullyLoaded ? number(workOrders.size) : "—", note: "Includes work in progress", icon: ClipboardList },
  ];

  return <div className="ops-stack">
    <div className="ops-heading"><div><h1>Operations overview</h1><p>Prioritize district investigations and review the evidence behind each action.</p></div>
      <Link href="/replay" className="ops-outline">Open scenario replay <ArrowRight size={14} aria-hidden="true" /></Link>
    </div>
    <div className="ops-kpis" aria-label="Operational summary">
      {kpis.map(({ label, value, unit, note, icon: Icon }) => <section className="ops-kpi" key={label}><div><span>{label}</span><Icon size={16} aria-hidden="true" /></div><strong>{value} {unit && value !== "—" && <small>{unit}</small>}</strong><p>{note}</p></section>)}
    </div>
    <div className="ops-workspace">
      <section className="ops-panel ops-ranked">
        <div className="ops-section-head"><div><h2>Ranked investigations</h2><p>{priorities.data ? `Ranked at ${formatDhakaDateTime(priorities.data.as_of)}` : "Verified intelligence queue"}</p></div><Link className="ops-text-link" href="/cases">Investigation desk <ArrowRight size={14} /></Link></div>
        {first && <div className="ops-leading"><ArrowDownRight size={17} aria-hidden="true" /><span><strong>Rank {first.rank} · {first.dma_name ?? first.dma_id}</strong><span>{formatRiskType(first.risk_type)} · {actionLabel(first.recommended_action)}</span></span></div>}
        {priorities.isPending ? <SkeletonRows rows={8} /> : !items.length ? <div className="ops-empty">{priorities.isError ? "No verified ranking is available." : "No districts have been ranked yet."}</div> :
          <div className="ops-table-scroll" tabIndex={0} role="region" aria-label="Ranked investigations table">
            <table className="ops-table overview-table"><thead><tr><th scope="col">Rank</th><th scope="col">DMA</th><th scope="col">Detected pattern</th><th scope="col">Priority</th><th scope="col">Confidence</th><th scope="col">Recommended action</th><th scope="col">Data status</th></tr></thead>
            <tbody>{items.map(row => <tr key={row.dma_id} data-selected={row.dma_id === selectedId} onClick={() => setSelected(row.dma_id)}>
              <td className="rank-cell">{row.rank}</td>
              <td><button type="button" className="dma-picker" aria-pressed={row.dma_id === selectedId} onClick={() => setSelected(row.dma_id)}>{row.dma_name ?? row.dma_id}</button><small>{row.dma_id}</small><small className="mobile-evidence">{formatRiskType(row.risk_type)} · {confidence(row.confidence)} confidence</small></td>
              <td>{formatRiskType(row.risk_type)}</td><td className="score-cell">{number(row.priority_score)}</td><td>{confidence(row.confidence)}</td>
              <td>{actionLabel(row.recommended_action)}</td><td><span className="ops-tag" data-tone={assessmentDataLabel(row, priorities.isError || priorities.data?.stale) === "Current snapshot" ? "good" : assessmentDataLabel(row) === "Pressure offline" ? "bad" : assessmentDataLabel(row) === "Stale pressure" || priorities.data?.stale ? "warn" : undefined}>{assessmentDataLabel(row, priorities.isError || priorities.data?.stale)}</span></td>
            </tr>)}</tbody></table>
          </div>}
      </section>
      <section className="ops-panel network-panel">
        <div className="ops-section-head"><div><h2>Network map</h2><p>Organizer coordinates and boundaries</p></div><Link href="/map" className="icon-control" aria-label="Open DMA Intelligence"><ArrowRight size={17} /></Link></div>
        <div className="ops-map" aria-label="Map of monitored districts">
          {areas.length ? <DmaMap areas={areas} selectedId={selectedId} onSelect={setSelected} reduceMotion={reducedMotion} /> : <div className="ops-empty">{directory.isError ? "District coordinates unavailable." : "Loading network map…"}</div>}
        </div>
        <MapLegend />
        {selectedId && <div className="network-selection"><span><strong>{selectedId}</strong><small>{feedLabel(picked?.data_freshness.pressure_feed)}{detail?.critical_sites?.length ? ` · ${detail.critical_sites.map(site => site.name).join(", ")}` : ""}</small></span><Link href={`/dma/${selectedId}`} className="ops-text-link">Details <ArrowRight size={14} /></Link></div>}
      </section>
    </div>
    {selectedId && <div className="ops-stack" id="selected-evidence">
      <div className="ops-heading compact-heading"><div><h2>{detail?.dma_name ?? picked?.dma_name ?? selectedId}</h2><p>{selectedId} · selected district</p></div><Link className="ops-outline" href={`/dma/${selectedId}`}>View full intelligence <ArrowRight size={14} /></Link></div>
      <div className="ops-workspace">
        {detail ? <MetricPlot detail={detail} compact /> : <div className="ops-panel"><div className="ops-section-head"><h2>Minimum night flow</h2></div>{details.some(row => row.isPending) ? <SkeletonRows rows={3} /> : <div className="ops-empty">Historical readings unavailable.</div>}</div>}
        <section className="ops-panel">
          <div className="ops-section-head"><h2>Evidence and next action</h2></div>
          <dl className="ops-readings">
            <div><dt>Latest night flow</dt><dd>{latest?.nf == null ? "Unavailable" : `${number(latest.nf)} kL/h`}</dd></div>
            <div><dt>Apparent discrepancy</dt><dd>{latest?.apparent_loss == null ? "Unavailable" : `${number(latest.apparent_loss)} kL`}</dd></div>
            <div><dt>Observation time</dt><dd title={formatUtcTooltip(latest?.ts)}>{formatDhakaDateTime(latest?.ts)}</dd></div>
            <div><dt>Prior night-flow median</dt><dd>{detail?.night_flow_series.at(-1)?.baseline_median_kl_h == null ? "Unavailable" : `${number(detail.night_flow_series.at(-1)?.baseline_median_kl_h)} kL/h`}</dd></div>
            <div><dt>Temporal / Hydraulic / Citizen NLP</dt><dd>{[picked?.scores.water_anomaly, picked?.scores.hydraulic, picked?.scores.complaint].map(number).join(" / ")}</dd></div>
            <div><dt>Reason</dt><dd>{picked ? picked.confidence_reasons[0]?.replaceAll("_", " ") || formatRiskType(picked.risk_type) : "No assessment"}</dd></div>
            <div><dt>Recommended action</dt><dd>{actionLabel(picked?.recommended_action)}</dd></div>
          </dl>
        </section>
      </div>
    </div>}
    <p className="ops-footnote">{status?.data_note ?? "Organizer replay environment."} High-priority threshold is a display filter. Investigation risk is a triage score.</p>
  </div>;
}
