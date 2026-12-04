"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { ArrowRight, Upload } from "lucide-react";
import { fetchBatches, fetchRejects, fetchSystemStatus, uploadIngestFiles } from "@/lib/api";
import { queryKeys, POLL_INTERVAL_MS } from "@/lib/queries";
import { formatDhakaDateTime, formatRelativeToSimClock, formatUtcTooltip } from "@/lib/time";
import { feedLabel, humanize, number } from "@/lib/operations";
import { useOperations } from "@/lib/useOperations";
import type { FeedStatusItem, IngestResult } from "@/lib/types";
import { ActivityFeed } from "@/components/ActivityFeed";
import { fetchLatestEventSeq } from "@/lib/events";

export default function DataPage() {
  const client = useQueryClient();
  const { areas, records } = useOperations();
  const [result, setResult] = useState<IngestResult>();
  const [files, setFiles] = useState<File[]>([]);
  const status = useQuery({ queryKey: queryKeys.systemStatus, queryFn: fetchSystemStatus, refetchInterval: POLL_INTERVAL_MS });
  const rejects = useQuery({ queryKey: queryKeys.rejects, queryFn: fetchRejects });
  const batches = useQuery({ queryKey: queryKeys.batches, queryFn: fetchBatches });
  const [logSince, setLogSince] = useState<number>();
  const upload = useMutation({ mutationFn: async (picked: File[]) => { setLogSince(await fetchLatestEventSeq()); return uploadIngestFiles(picked); }, onSuccess: data => { setResult(data); setFiles([]); void client.invalidateQueries(); } });
  const details = new Map(records.map(row => [row.dma_id,row]));
  const feeds = areas.flatMap<{area: typeof areas[number]; feed?: FeedStatusItem}>(area => {
    const explicit = status.data?.feeds.filter(feed => feed.dma_id === area.dma_id) ?? [];
    if (explicit.length) return explicit.map(feed => ({area,feed}));
    // No feed-status file replayed yet: use the feed state the engine assessed for this area.
    const fresh = area.assessment?.data_freshness;
    return [{area,feed: fresh ? { dma_id: area.dma_id, dma_name: area.name, pressure_feed: fresh.pressure_feed, pressure_last_live_at: fresh.pressure_last_live_at } : undefined}];
  });
  return <div className="ops-stack">
    <div className="ops-heading"><div><h1>Data & sensors</h1><p>Inspect received sensor metadata, quality flags and ingestion history.</p></div><Link href="/replay" className="ops-outline">Scenario replay <ArrowRight size={14} /></Link></div>
    {status.isError && <p className="console-notice" role="status">Status refresh failed. Previously received feed data may be stale.</p>}
    <section className="ops-panel"><div className="ops-section-head"><div><h2>Sensor monitoring</h2><p>A live feed status describes connectivity. Current pressure evidence is reported separately.</p></div><Link href="/system" className="ops-text-link">Service health <ArrowRight size={14} /></Link></div>
      {feeds.length ? <div className="ops-table-scroll" tabIndex={0} role="region" aria-label="Sensor monitoring"><table className="ops-table"><thead><tr>{["DMA", "Sensor ID", "Feed status", "Last live observation", "Age at replay clock", "Quality flags", "Pressure evidence"].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead><tbody>
        {feeds.map(({area,feed}) => {
          const detail = details.get(area.dma_id);
          const latest = detail?.metrics?.at(-1);
          const overlays = detail?.flag_overlays?.filter(overlay => !status.data?.sim_clock_utc || Date.parse(overlay.ts) <= Date.parse(status.data.sim_clock_utc)) ?? [];
          const latestOverlay = overlays.reduce<{ ts: string; data_quality_flags: string[] } | undefined>((chosen, candidate) => !chosen || Date.parse(candidate.ts) > Date.parse(chosen.ts) ? candidate : chosen, undefined);
          const flags = latestOverlay && (!latest || Date.parse(latestOverlay.ts) >= Date.parse(latest.ts)) ? latestOverlay.data_quality_flags : latest?.flags;
          return <tr key={`${area.dma_id}-${feed?.sensor_id ?? "unknown"}`}><td><Link href={`/dma/${area.dma_id}`} className="ops-text-link">{area.name}</Link><small>{area.dma_id}</small></td><td>{feed?.sensor_id ?? "Unknown"}</td><td><span className="ops-tag" data-tone={feed?.pressure_feed === "live" ? "good" : feed?.pressure_feed === "offline" ? "bad" : feed?.pressure_feed === "stale" ? "warn" : undefined}>{feedLabel(feed?.pressure_feed)}</span></td><td title={formatUtcTooltip(feed?.pressure_last_live_at)}>{formatDhakaDateTime(feed?.pressure_last_live_at)}</td><td>{formatRelativeToSimClock(feed?.pressure_last_live_at,status.data?.sim_clock_utc) || "Unavailable"}</td><td>{flags?.length ? flags.map(humanize).join(", ") : "Unknown"}</td><td>{detail?.pressure_events.length ? `${detail.pressure_events.length} recorded events` : "No observation returned"}</td></tr>;
        })}
      </tbody></table></div> : <p className="ops-empty">{status.isPending ? "Loading sensor feeds…" : "Sensor inventory unavailable."}</p>}
    </section>
    <section className="ops-panel"><div className="ops-section-head"><div><h2>Ingest data</h2><p>Upload organizer CSV or JSON files for server-side validation.</p></div></div>
      <form className="filter-row" onSubmit={event => { event.preventDefault(); if (files.length) upload.mutate(files); }}>
        <label><input className="field-control" type="file" accept=".csv,.json" multiple aria-label="Files to ingest" onChange={event => setFiles(Array.from(event.target.files ?? []))} /></label>
        <button type="submit" className="ops-primary" disabled={!files.length || upload.isPending || status.isError}><Upload size={14} />{upload.isPending ? "Validating…" : "Upload and validate"}</button>
      </form>
      {upload.isError && <p className="ops-empty text-error" role="alert">{upload.error.message}</p>}
      {result && <div role="status">
        <p className="ops-empty">Upload processed. <strong>{result.total_accepted}</strong> rows accepted · <strong>{result.total_rejected}</strong> rejected.</p>
        <div className="ops-table-scroll"><table className="ops-table"><thead><tr><th>File</th><th>Accepted</th><th>Rejected</th></tr></thead><tbody>{result.files.map(file => <tr key={file.filename}><td>{file.filename}</td><td>{file.accepted}</td><td className={file.rejected ? "text-error" : undefined}>{file.rejected}</td></tr>)}</tbody></table></div>
        {!!result.rejects.length && <div className="ops-table-scroll data-log"><table className="ops-table"><thead><tr><th>File</th><th>Row</th><th>Why it was rejected</th></tr></thead><tbody>{result.rejects.map(row => <tr key={row.id}><td>{row.filename}</td><td>{row.row_number}</td><td>{row.reason}</td></tr>)}</tbody></table></div>}
      </div>}
      {status.data?.data_note && <p className="plot-caption">{status.data.data_note}</p>}
    </section>
    <ActivityFeed key={logSince ?? "latest"} since={logSince} active={upload.isPending} title={logSince == null ? "Live activity log" : "Upload log"} note={logSince == null ? "Latest backend events. Upload a file to follow its validation row by row." : "What the backend did with your files: each batch, every rejected row with its reason, then the ranking refresh."} height={320} />
    <section className="ops-panel"><div className="ops-section-head"><h2>Validation errors</h2><span>{number(rejects.data?.length)} recorded</span></div>
      {rejects.data?.length ? <div tabIndex={0} role="region" aria-label="Validation errors" className="ops-table-scroll data-log"><table className="ops-table"><thead><tr><th>File</th><th>Row</th><th>Reason</th><th>Source detail</th></tr></thead><tbody>{rejects.data.map(row => <tr key={row.id}><td>{row.filename}</td><td>{row.row_number}</td><td>{row.reason.replace(/^([A-Z_]+): /, "")}</td><td><details><summary>View rejected record</summary><code>{row.reason}<br />{row.raw_row}</code></details></td></tr>)}</tbody></table></div> : <p className="ops-empty">{rejects.isPending ? "Loading validation errors…" : rejects.isError ? "Validation errors unavailable." : "No rejected rows recorded."}</p>}
    </section>
    <section className="ops-panel"><div className="ops-section-head"><h2>Ingestion history</h2></div>
      {batches.data?.length ? <div tabIndex={0} role="region" aria-label="Ingestion history" className="ops-table-scroll data-log"><table className="ops-table"><thead><tr>{["When", "File", "Type", "Source / provenance", "Accepted", "Rejected"].map(label => <th key={label}>{label}</th>)}</tr></thead><tbody>{batches.data.map(batch => <tr key={batch.batch_id}><td>{formatDhakaDateTime(batch.started_at)}</td><td>{batch.file_name}</td><td>{humanize(batch.entity)}</td><td>{humanize(batch.source)}</td><td>{batch.accepted}</td><td>{batch.rejected}</td></tr>)}</tbody></table></div> : <p className="ops-empty">{batches.isPending ? "Loading history…" : batches.isError ? "Ingestion history unavailable." : "No batches recorded."}</p>}
    </section>
  </div>;
}
