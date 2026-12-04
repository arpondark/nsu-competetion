"use client";

import React, { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import LinearProgress from "@mui/material/LinearProgress";
import Table from "@mui/material/Table";
import TableBody from "@mui/material/TableBody";
import TableCell from "@mui/material/TableCell";
import TableContainer from "@mui/material/TableContainer";
import TableHead from "@mui/material/TableHead";
import TableRow from "@mui/material/TableRow";
import Link from "next/link";
import { fetchBatches, fetchRejects, replayScenario, resetBaseline, uploadIngestFiles } from "@/lib/api";
import { queryKeys } from "@/lib/queries";
import { formatDhakaDateTime } from "@/lib/time";
import type { IngestResult } from "@/lib/types";
import { Empty, PageHead, Section } from "@/components/ui/primitives";

/** Conditions and expected behaviour as written in section 9 of the problem statement. */
const SCENARIOS = [
  { id: "A", condition: "Billing-cycle consumption spike", expect: "Tell artifact apart from physical loss; adjust confidence", files: "dma_metrics_overlay.csv" },
  { id: "B", condition: "Many duplicate reports, stable DMA metrics", expect: "Report-driven suspicion, verification first, duplicates collapsed", files: "citizen_reports_burst.csv, dma_metrics_overlay.csv" },
  { id: "C", condition: "Stale or delayed pressure ingest", expect: "Degraded mode with timestamps; no false high certainty", files: "pressure_feed_status.json" },
  { id: "D", condition: "Heat demand and suspected loss in one DMA", expect: "Explain more than one cause", files: "dma_metrics_overlay.csv" },
  { id: "E", condition: "Work order closed, metrics back to normal", expect: "Case closed in the audit history; ranking refreshed", files: "work_order_update.json, dma_metrics_normalize.csv" },
];

export default function DataPage() {
  const queryClient = useQueryClient();
  const [result, setResult] = useState<{ title: string; data: IngestResult } | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const rejects = useQuery({ queryKey: queryKeys.rejects, queryFn: fetchRejects });
  const batches = useQuery({ queryKey: queryKeys.batches, queryFn: fetchBatches });

  const refresh = () => queryClient.invalidateQueries();
  const replay = useMutation({
    mutationFn: replayScenario,
    onSuccess: (data, id) => { setResult({ title: `Scenario ${id} replayed`, data }); refresh(); },
  });
  const upload = useMutation({
    mutationFn: uploadIngestFiles,
    onSuccess: (data) => { setResult({ title: "Upload processed", data }); refresh(); },
  });
  const reset = useMutation({ mutationFn: resetBaseline, onSuccess: () => { setResult(null); refresh(); }, onSettled: () => setConfirmReset(false) });

  const busy = replay.isPending || upload.isPending || reset.isPending;
  const error = replay.error ?? upload.error ?? reset.error;

  return (
    <div className="space-y-4">
      <PageHead
        title="Data & scenarios"
        note="Replay the organiser bundles, upload files, and inspect what was rejected."
        actions={<Button variant="outlined" color="error" disabled={busy} onClick={() => setConfirmReset(true)}>Reset to baseline</Button>}
      />
      {busy && <LinearProgress />}
      {error && <Alert severity="error">Not applied: {error.message}</Alert>}
      {reset.isSuccess && !result && <Alert severity="success">Baseline restored.</Alert>}
      {result && (
        <Alert severity={result.data.total_rejected ? "warning" : "success"} action={<Button color="inherit" component={Link} href="/queue">See the ranking</Button>}>
          <strong>{result.title}.</strong> {result.data.total_accepted} rows accepted, {result.data.total_rejected} rejected.{" "}
          {result.data.files.map((f) => `${f.filename} ${f.accepted}/${f.rejected}`).join(" · ")}
        </Alert>
      )}

      <Section title="Scenario replay" note="Prepare B and C: the judge picks one for the live demo.">
        <TableContainer>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>ID</TableCell>
                <TableCell>Condition</TableCell>
                <TableCell>Expected behaviour</TableCell>
                <TableCell>Files</TableCell>
                <TableCell />
              </TableRow>
            </TableHead>
            <TableBody>
              {SCENARIOS.map((s) => (
                <TableRow key={s.id} hover>
                  <TableCell sx={{ fontSize: 18, fontWeight: 700 }}>{s.id}</TableCell>
                  <TableCell sx={{ fontWeight: 700 }}>{s.condition}</TableCell>
                  <TableCell>{s.expect}</TableCell>
                  <TableCell sx={{ fontSize: 12, color: "text.secondary" }}>{s.files}</TableCell>
                  <TableCell align="right">
                    <Button variant={s.id === "B" || s.id === "C" ? "contained" : "outlined"} disabled={busy} onClick={() => replay.mutate(s.id)}>
                      Replay {s.id}
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      </Section>

      <Section title="Upload files" note="CSV or JSON from the Data_Pack. Select several at once. To show rejection, upload samples/invalid_ingest.csv.">
        <div className="px-4 py-3">
          <input
            type="file"
            multiple
            accept=".csv,.json"
            aria-label="Files to ingest"
            className="file-input file-input-sm w-full max-w-md"
            disabled={busy}
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              if (files.length) upload.mutate(files);
              e.target.value = "";
            }}
          />
        </div>
      </Section>

      <Section title="Rejected rows" note="Rows that failed validation are logged and never reach the ranking." actions={<span className="font-bold">{rejects.data?.length ?? "–"}</span>}>
        {rejects.isError ? <Alert severity="error">Couldn&apos;t load the reject log.</Alert> : !rejects.data?.length ? <Empty>No rejected rows recorded.</Empty> : (
          <TableContainer sx={{ maxHeight: 360 }}>
            <Table size="small" stickyHeader>
              <TableHead>
                <TableRow><TableCell>File</TableCell><TableCell>Row</TableCell><TableCell>Reason</TableCell><TableCell>Raw row</TableCell></TableRow>
              </TableHead>
              <TableBody>
                {rejects.data.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell>{r.filename}</TableCell>
                    <TableCell>{r.row_number}</TableCell>
                    <TableCell sx={{ color: "error.main" }}>{r.reason}</TableCell>
                    <TableCell sx={{ fontFamily: "ui-monospace, monospace", fontSize: 12, maxWidth: 420, overflowWrap: "anywhere" }}>{r.raw_row}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </Section>

      <Section title="Ingest log" note="Accepted and rejected counts for each file.">
        {!batches.data?.length ? <Empty>{batches.isError ? "Couldn't load the ingest log." : "No batches recorded."}</Empty> : (
          <TableContainer sx={{ maxHeight: 320 }}>
            <Table size="small" stickyHeader>
              <TableHead>
                <TableRow><TableCell>When</TableCell><TableCell>File</TableCell><TableCell>Type</TableCell><TableCell>Source</TableCell><TableCell align="right">Accepted</TableCell><TableCell align="right">Rejected</TableCell></TableRow>
              </TableHead>
              <TableBody>
                {batches.data.map((b) => (
                  <TableRow key={b.batch_id}>
                    <TableCell sx={{ whiteSpace: "nowrap" }}>{formatDhakaDateTime(b.started_at)}</TableCell>
                    <TableCell>{b.file_name}</TableCell>
                    <TableCell>{b.entity}</TableCell>
                    <TableCell>{b.source}</TableCell>
                    <TableCell align="right">{b.accepted}</TableCell>
                    <TableCell align="right" sx={{ color: b.rejected ? "error.main" : undefined }}>{b.rejected}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </Section>

      <Dialog open={confirmReset} onClose={() => setConfirmReset(false)}>
        <DialogTitle>Reset to baseline data?</DialogTitle>
        <DialogContent>This clears replayed scenarios and uploaded data on the backend and reloads the sample files.</DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmReset(false)}>Cancel</Button>
          <Button variant="contained" color="error" disabled={reset.isPending} onClick={() => reset.mutate()}>Reset</Button>
        </DialogActions>
      </Dialog>
    </div>
  );
}
