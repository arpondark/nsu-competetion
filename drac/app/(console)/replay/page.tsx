"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button, Dialog, DialogActions, DialogContent, DialogTitle, LinearProgress } from "@mui/material";
import { ArrowRight, Play, RotateCcw } from "lucide-react";
import { fetchCase, fetchCases, fetchDmaDetail, fetchPriorities, replayScenario, resetBaseline } from "@/lib/api";
import { actionLabel, assessmentDataLabel, confidence, feedLabel, humanize, number } from "@/lib/operations";
import { formatDhakaDateTime, formatUtcTooltip } from "@/lib/time";
import { formatRiskType } from "@/lib/wording";
import type { CaseRecord, DmaAssessment, DmaDetailResponse } from "@/lib/types";
import { EvidenceRows } from "@/components/dma/ModelEvidence";

const SCENARIOS = [
  { id: "A", label: "Billing Spike", description: "Inspect a billing-cycle change against the original meter, inflow and night-flow evidence.", ids: ["DMA-JTR-002"] },
  { id: "B", label: "Citizen Report Flood", description: "Replay multiple incoming complaints and inspect duplicate relationships and distinct complaint groups.", ids: ["DMA-DHN-003"] },
  { id: "C", label: "Stale Pressure", description: "Inspect how stale, offline and live feed metadata affect the available evidence.", ids: ["DMA-GUL-014","DMA-MDP-007","DMA-DHN-003"] },
  { id: "D", label: "Heat Demand + Physical Loss", description: "Compare two replay checkpoints and the competing explanations in Mirpur.", ids: ["DMA-MDP-007"] },
  { id: "E", label: "Repair & Recovery", description: "Replay a work-order closure and review how the later measurements change the decision.", ids: ["DMA-GUL-014"] },
];
type Scenario = (typeof SCENARIOS)[number];

async function capture(scenario: Scenario) {
  const [queue, details] = await Promise.all([
    fetchPriorities().catch(() => null),
    Promise.all(scenario.ids.map(id => fetchDmaDetail(id).catch(() => null))),
  ]);
  return { queue, details };
}

function comparison(row?: DmaAssessment | null, detail?: DmaDetailResponse | null) {
  const metric = detail?.metrics?.at(-1);
  return [
    ["Temporal model", number(row?.scores.water_anomaly)],
    ["Hydraulic model", number(row?.scores.hydraulic)],
    ["Citizen NLP", number(row?.scores.complaint)],
    ["Investigation risk", number(row?.scores.fused_risk)],
    ["Evidence confidence", confidence(row?.confidence)],
    ["Priority score", number(row?.priority_score)],
    ["Rank", number(row?.rank)],
    ["Detected pattern", row ? formatRiskType(row.risk_type) : "Unavailable"],
    ["Recommended action", actionLabel(row?.recommended_action)],
    ["Data freshness", row ? `${assessmentDataLabel(row)} · ${feedLabel(row.data_freshness.pressure_feed)}` : "Unavailable"],
    ["Metrics observed", formatDhakaDateTime(row?.data_freshness.metrics_observed_at ?? metric?.ts)],
    ["Last live feed signal", formatDhakaDateTime(row?.data_freshness.pressure_last_live_at)],
    ["Metered consumption", metric?.consumption == null ? "—" : `${number(metric.consumption)} kL`],
    ["Inflow", metric?.inflow == null ? "—" : `${number(metric.inflow)} kL`],
    ["Apparent discrepancy", metric?.apparent_loss == null ? "—" : `${number(metric.apparent_loss)} kL`],
    ["Night flow", metric?.nf == null ? "—" : `${number(metric.nf)} kL/h`],
  ];
}

export default function ReplayPage() {
  const client = useQueryClient();
  const [scenario, setScenario] = useState(SCENARIOS[0]);
  const [confirm, setConfirm] = useState<"reset" | "run" | null>(null);
  const [fresh, setFresh] = useState(true);
  const [stage, setStage] = useState("");
  const [receipt, setReceipt] = useState<Awaited<ReturnType<typeof resetBaseline>>>();
  const reset = useMutation({ mutationFn: resetBaseline, onSuccess: data => { setReceipt(data); run.reset(); void client.invalidateQueries(); } });
  const run = useMutation({
    mutationFn: async (selected: Scenario) => {
      setReceipt(undefined);
      if (fresh) { setStage("Resetting the organizer baseline…"); await resetBaseline(); }
      setStage("Reading the before snapshot…");
      const before = await capture(selected);
      setStage("Ingesting the scenario and running verified intelligence…");
      const ingestion = await replayScenario(selected.id);
      setStage("Reading the resulting intelligence and audit…");
      const after = await capture(selected);
      let workCase: CaseRecord | undefined;
      if (selected.id === "E") {
        const cases = await fetchCases().catch(() => []);
        const item = cases.find(row => row.wo_id === "WO-8831");
        if (item) workCase = await fetchCase(item.case_id).catch(() => undefined);
      }
      return { selected, before, ingestion, after, workCase, usedReset: fresh };
    },
    onSettled: () => { setStage(""); void client.invalidateQueries(); },
  });
  const report = run.data;
  const busy = run.isPending || reset.isPending;
  return <div className="ops-stack">
    <div className="ops-heading"><div><h1>Scenario replay</h1><p>Replay organizer bundles and compare the verified before and after snapshots.</p></div><button className="ops-outline" type="button" onClick={() => setConfirm("reset")} disabled={busy}><RotateCcw size={14} /> Reset baseline</button></div>
    <div className="replay-layout">
      <section className="ops-panel"><div className="ops-section-head"><h2>Organizer scenarios</h2></div><div className="scenario-options" role="group" aria-label="Organizer scenarios">
        {SCENARIOS.map(option => <button type="button" disabled={busy} key={option.id} aria-pressed={option.id === scenario.id} onClick={() => setScenario(option)}><b>{option.id}</b><span>{option.label}</span></button>)}
      </div></section>
      <section className="ops-panel"><div className="ops-section-head"><h2>{scenario.id} · {scenario.label}</h2></div><div className="model-content"><p>{scenario.description}</p>
        <p><strong>Affected districts</strong> · {scenario.ids.join(", ")}</p>
        <label className="replay-checkbox"><input type="checkbox" checked={fresh} disabled={busy} onChange={event => setFresh(event.target.checked)} />Reset to the organizer baseline before running</label>
        <div><button className="ops-primary" type="button" onClick={() => fresh ? setConfirm("run") : run.mutate(scenario)} disabled={busy}><Play size={14} />Replay {scenario.id}</button></div>
      </div></section>
    </div>
    {busy && <section className="ops-panel" role="status"><LinearProgress /><p className="ops-empty">{stage || "Resetting the organizer baseline…"}</p></section>}
    {(run.error || reset.error) && <p className="console-notice notice-error" role="alert">{(run.error ?? reset.error)?.message}</p>}
    {receipt && <p className="console-notice" role="status">Baseline restored. {receipt.run_id ? formatDhakaDateTime(receipt.clock) : "Intelligence is unavailable."}</p>}
    {report && <>
      <section className="ops-panel">
        <div className="ops-section-head"><div><h2>Scenario {report.selected.id} replayed</h2><p>{report.usedReset ? "Started from a fresh organizer baseline." : "Started from the current replay state."}</p></div><span>{report.ingestion.total_accepted} accepted · {report.ingestion.total_rejected} rejected</span></div>
        <div className="model-content">
          <p>{report.ingestion.files.map(file => `${file.filename}: ${file.accepted} accepted, ${file.rejected} rejected`).join(" · ")}</p>
          {!report.after.queue && <p className="muted-copy" role="status">No verified ranking was returned after the replay.</p>}
          {report.after.queue?.fallback_used && <p className="muted-copy" role="status">The queue is cached. No new intelligence result is available.</p>}
          {!!report.ingestion.rejects.length && <ul className="limitations">{report.ingestion.rejects.map(row => <li key={row.id}>{row.filename} · row {row.row_number} · {row.reason}</li>)}</ul>}
          {!!report.ingestion.checkpoints?.length && <details open><summary>Prediction checkpoints</summary><ul className="limitations">{report.ingestion.checkpoints.map(point => <li key={point.as_of}>{formatDhakaDateTime(point.as_of)} · {humanize(point.intelligence_status)}{point.items.length ? ` · ${point.items[0].dma_id} ranked first` : ""}</li>)}</ul></details>}
        </div>
      </section>
      {report.selected.ids.map((id,index) => {
        const left = report.before.queue?.items.find(row => row.dma_id === id);
        const right = report.after.queue?.items.find(row => row.dma_id === id);
        const before = comparison(left, report.before.details[index]);
        const afterDetail = report.after.details[index];
        const after = comparison(right, afterDetail);
        const reports = afterDetail?.citizen_reports;
        const relevantHypotheses = [right?.data_freshness.prediction?.primary_pattern, ...(right?.data_freshness.prediction?.alternative_hypotheses ?? [])].filter((item): item is string => Boolean(item));
        return <section className="ops-panel" key={id}>
          <div className="ops-section-head"><h2>{right?.dma_name ?? afterDetail?.dma_name ?? id}</h2><Link href={`/dma/${id}`} className="ops-text-link">District evidence <ArrowRight size={14} /></Link></div>
          <div className="replay-comparison">
            <div className="ops-table-scroll" role="region" aria-label={`Before and after ${id}`} tabIndex={0}><table className="ops-table"><thead><tr><th scope="col">Indicator</th><th scope="col" title={formatUtcTooltip(report.before.queue?.as_of)}>Before · {formatDhakaDateTime(report.before.queue?.as_of)}</th><th scope="col" title={formatUtcTooltip(report.after.queue?.as_of)}>After · {formatDhakaDateTime(report.after.queue?.as_of)}</th></tr></thead><tbody>{before.map(([key,value],i) => <tr key={key}><th scope="row">{key}</th><td>{value}</td><td className={value !== after[i][1] ? "replay-changed" : undefined}>{after[i][1]}</td></tr>)}</tbody></table></div>
            <div className="model-content"><h3>Evidence behind the result</h3>
              {right?.data_freshness.prediction?.review_reasons.length ? <p>{right.data_freshness.prediction.review_reasons.map(humanize).join(" · ")}</p> : <p>No new decision rationale returned.</p>}
              {!!relevantHypotheses.length && <p><strong>Hypotheses</strong> · {relevantHypotheses.map(formatRiskType).join(" · ")}</p>}
              <EvidenceRows rows={right?.data_freshness.prediction?.supporting_evidence} empty="No supporting evidence returned." />
              <h3>Conflicting evidence</h3><EvidenceRows rows={right?.data_freshness.prediction?.conflicting_evidence} empty="No conflicting evidence returned." />
              {report.selected.id === "B" && <><h3>Complaint relationships</h3><p>{right?.roles.reports.total_reports ?? "—"} raw scoped · {reports?.filter(item => item.duplicate_method === "explicit").length ?? "—"} explicit links · {reports?.filter(item => item.tentative_duplicate_parent).length ?? "—"} tentative matches · {right?.roles.reports.distinct_themes ?? "—"} distinct relevant</p></>}
              {report.workCase && <><h3>Work-order audit</h3><p>{report.workCase.wo_id} · {humanize(report.workCase.status)} · {humanize(report.workCase.owner)}</p><ul className="limitations">{report.workCase.audit.map(item => <li key={item.id}>{formatDhakaDateTime(item.timestamp)} · {humanize(item.action)} · {item.note}</li>)}</ul><Link className="ops-text-link justify-self-start" href={`/cases/${report.workCase.case_id}`}>Open the investigation audit <ArrowRight size={14} /></Link></>}
            </div>
          </div>
        </section>;
      })}
    </>}
    <Dialog open={confirm !== null} onClose={() => setConfirm(null)}><DialogTitle>{confirm === "run" ? `Reset and replay scenario ${scenario.id}?` : "Reset the organizer baseline?"}</DialogTitle><DialogContent>This reloads the organizer baseline and clears replay changes and uploaded data from the demo database.</DialogContent><DialogActions><Button onClick={() => setConfirm(null)}>Cancel</Button><Button variant="contained" onClick={() => { if (confirm === "run") run.mutate(scenario); else reset.mutate(); setConfirm(null); }}>{confirm === "run" ? "Reset and run" : "Reset"}</Button></DialogActions></Dialog>
  </div>;
}
