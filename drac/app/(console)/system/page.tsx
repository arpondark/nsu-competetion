"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import Table from "@mui/material/Table";
import TableBody from "@mui/material/TableBody";
import TableCell from "@mui/material/TableCell";
import TableContainer from "@mui/material/TableContainer";
import TableHead from "@mui/material/TableHead";
import TableRow from "@mui/material/TableRow";
import { demoFusionFailure, fetchActuatorHealth, fetchRuns, fetchSystemExtras, fetchSystemStatus, runRanking, toggleEngineRole } from "@/lib/api";
import { POLL_INTERVAL_MS, queryKeys } from "@/lib/queries";
import { formatDhakaDateTime, formatUtcTooltip } from "@/lib/time";
import { ENGINE_ROLE_NAMES, ENGINE_ROLE_STATUS_LABELS } from "@/lib/wording";
import type { EngineRoleName } from "@/lib/types";
import { FreshnessBadge } from "@/components/queue/QueueBadges";
import { Empty, PageHead, Panel, Section, SkeletonRows } from "@/components/ui/primitives";

const ROLE_METHOD: Record<EngineRoleName, string> = {
  temporal: "Night flow and apparent loss against each area's own baseline",
  hydraulic: "Pressure events, sensor reliability and work-order age",
  reports: "Bangla, English and Banglish reports: deduplication, themes, landmark to area",
};

export default function SystemPage() {
  const queryClient = useQueryClient();
  const [confirm, setConfirm] = useState<EngineRoleName | "fusion" | null>(null);
  const status = useQuery({ queryKey: queryKeys.systemStatus, queryFn: fetchSystemStatus, refetchInterval: POLL_INTERVAL_MS });
  const health = useQuery({ queryKey: ["system", "health"], queryFn: fetchActuatorHealth, refetchInterval: POLL_INTERVAL_MS });
  const extras = useQuery({ queryKey: queryKeys.systemExtras, queryFn: fetchSystemExtras, refetchInterval: POLL_INTERVAL_MS });
  const runs = useQuery({ queryKey: queryKeys.runs, queryFn: fetchRuns, refetchInterval: POLL_INTERVAL_MS });

  const action = useMutation({
    mutationFn: async (run: () => Promise<unknown>) => { await run(); },
    onSettled: () => { setConfirm(null); queryClient.invalidateQueries(); },
  });

  const s = status.data;
  if (!s) {
    return <Panel>{status.isError ? <Alert severity="error">Backend unreachable. Retrying every 10 s.</Alert> : <SkeletonRows rows={8} />}</Panel>;
  }

  return (
    <div className="space-y-4">
      <PageHead
        title="System health"
        note={`Policy ${s.policy_version} · simulated clock ${formatDhakaDateTime(s.sim_clock_utc)} (${formatUtcTooltip(s.sim_clock_utc)})`}
        actions={
          <>
            <Button variant="outlined" disabled={action.isPending} onClick={() => action.mutate(runRanking)}>Run ranking now</Button>
            <Button variant="outlined" color="error" disabled={action.isPending} onClick={() => setConfirm("fusion")}>Simulate fusion failure</Button>
          </>
        }
      />
      {status.isError && <Alert severity="error">Stale view: the last refresh failed.</Alert>}
      {action.isError && <Alert severity="error">Not applied: {action.error.message}</Alert>}
      <Panel className="flex flex-wrap gap-5 px-4 py-3">
        <span>Spring Boot health <strong>{health.isError ? "Unavailable" : health.data?.status ?? "Checking"}</strong></span>
        <span>Python service <strong>{s.intelligence_provider === "legacy" ? "Legacy provider selected" :
          health.isError ? "Unknown" : health.data?.components?.python?.status ?? "Checking"}</strong></span>
        <span>Latest assessment <strong className="capitalize">{s.assessment_status ?? "Unknown"}</strong></span>
        {s.engine_status && <span>Engine result <strong className="capitalize">{s.engine_status}</strong></span>}
      </Panel>
      {s.failed_roles?.map((failure, i) => (
        <Alert key={`${failure.role}-${failure.dma_id}-${i}`} severity="warning">
          {s.assessment_status === "historical" ? "Historical worker failure" : "Worker failure"} · {failure.role}
          {failure.dma_id ? ` · ${failure.dma_id}` : ""} · {failure.code.replaceAll("_", " ")}
        </Alert>
      ))}
      {s.fallback_used && s.assessment_status !== "historical" && <Alert severity="warning">The fallback ranker produced the current queue. Every area needs manual review. Run the ranking again to return to fusion.</Alert>}
      {s.last_error && <Alert severity="error">Last engine error: {s.last_error}</Alert>}

      <Section title="Intelligence roles" note="Switch a role off to show that fusion carries on with the others and says what is missing.">
        <TableContainer>
          <Table size="small">
            <TableHead><TableRow><TableCell>Role</TableCell><TableCell>State</TableCell><TableCell>Last run by area</TableCell><TableCell /></TableRow></TableHead>
            <TableBody>
              {(Object.keys(ENGINE_ROLE_NAMES) as EngineRoleName[]).map((k) => {
                const r = s.roles[k];
                return (
                  <TableRow key={k}>
                    <TableCell><strong>{ENGINE_ROLE_NAMES[k]}</strong><div className="text-[12.5px] text-secondary">{ROLE_METHOD[k]}</div></TableCell>
                    <TableCell className={r.status === "OK" ? "!text-success" : r.status === "DEGRADED" ? "!text-warning" : "!text-error"} sx={{ fontWeight: 700 }}>
                      {r.enabled ? ENGINE_ROLE_STATUS_LABELS[r.status] : "Disabled"}
                    </TableCell>
                    <TableCell>{r.note ?? "No run yet"}</TableCell>
                    <TableCell align="right">
                      {r.enabled ? (
                        <Button color="error" disabled={action.isPending} onClick={() => setConfirm(k)}>Disable</Button>
                      ) : (
                        <Button variant="contained" disabled={action.isPending} onClick={() => action.mutate(() => toggleEngineRole(k, true))}>Enable</Button>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableContainer>
      </Section>

      <div className="grid items-start gap-4 xl:grid-cols-2">
        <Section title="Pressure feeds" note="Areas without a sensor are ranked on flow and reports only.">
          {s.feeds.length === 0 ? <Empty>No sensor feeds reported.</Empty> : (
            <TableContainer>
              <Table size="small">
                <TableHead><TableRow><TableCell>Area</TableCell><TableCell>Sensor</TableCell><TableCell>State</TableCell><TableCell>Last live</TableCell></TableRow></TableHead>
                <TableBody>
                  {s.feeds.map((f) => (
                    <TableRow key={`${f.dma_id}-${f.sensor_id}`}>
                      <TableCell><Link className="font-bold text-primary underline" href={`/dma/${encodeURIComponent(f.dma_id)}`}>{f.dma_id}</Link><div className="text-[12px] text-secondary">{f.dma_name}</div></TableCell>
                      <TableCell>{f.sensor_id}</TableCell>
                      <TableCell><FreshnessBadge feedState={f.pressure_feed} /></TableCell>
                      <TableCell>{f.pressure_last_live_at ? formatDhakaDateTime(f.pressure_last_live_at) : "none"}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </Section>

        <Section title="Data and services">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1 px-4 py-3 text-[13.5px] sm:grid-cols-3">
            {Object.entries(extras.data?.data_counts ?? {}).map(([k, v]) => (
              <div key={k} className="flex justify-between gap-2 border-b border-base-300 py-1"><dt className="capitalize text-secondary">{k.replace(/_/g, " ")}</dt><dd className="font-bold">{v}</dd></div>
            ))}
          </dl>
          <div className="space-y-1 border-t border-base-300 px-4 py-3 text-[13.5px]">
            <p>Language model wording: {extras.data?.llm?.enabled ? `on (${extras.data.llm.model})` : "off, template text is used"}</p>
            {extras.data?.llm?.last_error && <p className="text-warning">Last model error: {extras.data.llm.last_error}</p>}
            {extras.data?.data_note && <p><strong>Data note:</strong> {extras.data.data_note}</p>}
            <p>Logs and dashboards: <a className="text-primary underline" href="http://localhost:3030" target="_blank" rel="noreferrer">Grafana on port 3030</a> (Docker Compose stack).</p>
          </div>
        </Section>
      </div>

      <Section title="Ranking runs" note="Most recent first.">
        {!runs.data?.length ? <Empty>{runs.isError ? "Couldn't load the run log." : "No runs recorded."}</Empty> : (
          <TableContainer sx={{ maxHeight: 320 }}>
            <Table size="small" stickyHeader>
              <TableHead><TableRow><TableCell>Computed</TableCell><TableCell>Trigger</TableCell><TableCell>Sim time</TableCell><TableCell>Ranker</TableCell><TableCell align="right">Duration</TableCell></TableRow></TableHead>
              <TableBody>
                {runs.data.map((r) => (
                  <TableRow key={r.run_id}>
                    <TableCell>{formatDhakaDateTime(r.computed_at)}</TableCell>
                    <TableCell>{r.trigger.replace(/_/g, " ")}</TableCell>
                    <TableCell>{formatDhakaDateTime(r.sim_now)}</TableCell>
                    <TableCell className={r.fallback_used ? "!font-bold !text-error" : ""}>{r.fallback_used ? "Fallback" : `Fusion (${r.policy_version})`}</TableCell>
                    <TableCell align="right">{r.duration_ms} ms</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </Section>

      <Dialog open={confirm !== null} onClose={() => setConfirm(null)}>
        <DialogTitle>{confirm === "fusion" ? "Simulate a fusion failure?" : confirm ? `Disable ${ENGINE_ROLE_NAMES[confirm]}?` : ""}</DialogTitle>
        <DialogContent>
          {confirm === "fusion"
            ? "The next run fails on purpose, so the fallback ranker takes over and flags every area for manual review."
            : "The ranking is recomputed without this role, and the gap is shown on each area."}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirm(null)}>Cancel</Button>
          <Button
            variant="contained"
            color="error"
            disabled={action.isPending}
            onClick={() => {
              if (confirm === "fusion") action.mutate(demoFusionFailure);
              else if (confirm) action.mutate(() => toggleEngineRole(confirm, false));
            }}
          >
            Confirm
          </Button>
        </DialogActions>
      </Dialog>
    </div>
  );
}
