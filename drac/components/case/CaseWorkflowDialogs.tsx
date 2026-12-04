"use client";

import React, { useState } from "react";
import Button from "@mui/material/Button";
import Checkbox from "@mui/material/Checkbox";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import FormControlLabel from "@mui/material/FormControlLabel";
import MenuItem from "@mui/material/MenuItem";
import Step from "@mui/material/Step";
import StepLabel from "@mui/material/StepLabel";
import Stepper from "@mui/material/Stepper";
import TextField from "@mui/material/TextField";
import Download from "@mui/icons-material/FileDownloadOutlined";
import type { AuditEntry, CaseActionType, CaseRecord, CaseStatus, OperatorRole } from "@/lib/types";
import { CASE_STATUS_LABELS, OPERATOR_ROLE_LABELS, RESOLUTION_CODES } from "@/lib/wording";
import { formatDhakaDateTime, formatUtcTooltip } from "@/lib/time";
import { useQuery } from "@tanstack/react-query";
import { fetchCrews, getAuditExportUrl } from "@/lib/api";
import { CREW_STATE_LABEL, crewTypeLabel } from "@/lib/crews";
import { queryKeys } from "@/lib/queries";
import { Empty, Section } from "@/components/ui/primitives";

export interface ActionPayload {
  action: CaseActionType;
  crew_id?: string;
  resolution_code?: string;
  note: string;
  evidence_reviewed?: boolean;
}

const STEPS: CaseStatus[] = ["open", "assigned", "acknowledged", "in_progress", "closed"];

type DialogKind = "assign" | "escalate" | "close" | "start" | "acknowledge" | "record_note" | null;

export function CaseActions({
  record,
  role,
  onTransition,
  isPending,
}: {
  record: CaseRecord;
  role: OperatorRole;
  onTransition: (payload: ActionPayload) => void;
  isPending: boolean;
}) {
  const { review_required, caveats, crew_suggestion } = record.assessment;
  const [dialog, setDialog] = useState<DialogKind>(null);
  const [crewId, setCrewId] = useState("");
  const [note, setNote] = useState("");
  const [reviewed, setReviewed] = useState(false);
  const [resolution, setResolution] = useState("");
  const crewsQ = useQuery({ queryKey: queryKeys.crews, queryFn: fetchCrews, enabled: dialog === "assign" });
  const neededType = crew_suggestion?.crew_type ?? null;
  // Free crews of the needed skill first, then other free crews, then the ones that cannot take it.
  const crewOptions = [...(crewsQ.data?.crews ?? [])].sort((x, y) => {
    const score = (c: { status: string; crew_type: string }) => (c.status === "available" ? 0 : 2) + (c.crew_type === neededType ? 0 : 1);
    return score(x) - score(y) || x.crew_id.localeCompare(y.crew_id);
  });
  const pickedCrew = crewOptions.find((c) => c.crew_id === crewId);

  const s = record.status;
  // Mirrors the backend CaseStateMachine.
  const canAssign = s === "open" || s === "escalated";
  const canAcknowledge = s === "assigned";
  const canStart = s === "acknowledged";
  const canEscalate = ["open", "assigned", "acknowledged", "in_progress"].includes(s);
  const canClose = ["assigned", "acknowledged", "in_progress", "escalated"].includes(s);

  const openDialog = (kind: DialogKind) => {
    setNote("");
    setReviewed(false);
    setResolution("");
    setCrewId(crew_suggestion?.crew_id ?? "");
    if (kind === "assign") void crewsQ.refetch();
    setDialog(kind);
  };

  const ready =
    dialog === "assign"
      ? !!crewId && pickedCrew?.status === "available" && (!review_required || reviewed)
      : dialog === "close"
        ? !!resolution && !!note.trim()
        : !!note.trim();

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready || !dialog) return;
    if (dialog === "assign") {
      onTransition({ action: "assign", crew_id: crewId, note: note.trim() || "Assigned from the console", evidence_reviewed: reviewed });
    } else if (dialog === "escalate") {
      onTransition({ action: "escalate", note: note.trim() });
    } else if (dialog === "close") {
      onTransition({ action: "close", resolution_code: resolution, note: note.trim() });
    } else {
      onTransition({ action: dialog, note: note.trim() });
    }
    setDialog(null);
  };

  const title = dialog === "assign" ? (review_required ? "Assign for verification" : "Assign crew") : dialog === "escalate" ? "Escalate to supervisor" : dialog === "start" ? "Record start of field work" : dialog === "acknowledge" ? "Confirm crew acknowledgement" : dialog === "record_note" ? "Record operator action" : "Resolve case";

  return (
    <Section title="Case workflow" note={record.next_step}>
      <div className="overflow-x-auto px-2 py-4">
        <Stepper activeStep={s === "closed" ? STEPS.length : STEPS.indexOf(s === "escalated" ? "open" : s)} alternativeLabel>
          {STEPS.map((x) => (
            <Step key={x}>
              <StepLabel error={x === "open" && s === "escalated"}>{x === "open" && s === "escalated" ? "Escalated" : CASE_STATUS_LABELS[x]}</StepLabel>
            </Step>
          ))}
        </Stepper>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-base-300 px-4 py-3">
        {canAssign && (
          <Button variant="contained" disabled={isPending} onClick={() => openDialog("assign")}>
            {review_required ? "Assign for verification" : "Assign crew"}
          </Button>
        )}
        {canAcknowledge && (
          <Button variant="contained" disabled={isPending || role !== "crew_lead"} onClick={() => openDialog("acknowledge")}>
            Acknowledge
          </Button>
        )}
        {canStart && (
          <Button variant="contained" disabled={isPending} onClick={() => openDialog("start")}>
            Record action · Start field work
          </Button>
        )}
        {canClose && (
          <Button variant="outlined" disabled={isPending} onClick={() => openDialog("close")}>
            Resolve case
          </Button>
        )}
        {canEscalate && (
          <Button variant="outlined" color="error" disabled={isPending} onClick={() => openDialog("escalate")}>
            Escalate
          </Button>
        )}
        <Button variant="outlined" disabled={isPending} onClick={() => openDialog("record_note")}>Record operator action</Button>
        {s === "closed" && <span className="text-[14px] text-secondary">This case is closed.</span>}
        <span className="ml-auto text-[13px] text-secondary">
          Acting as {OPERATOR_ROLE_LABELS[role]}
          {canAcknowledge && role !== "crew_lead" ? ". Switch to Crew lead to acknowledge." : ""}
        </span>
      </div>

      <Dialog open={dialog !== null} onClose={() => setDialog(null)} maxWidth="sm" fullWidth>
        <form onSubmit={submit}>
          <DialogTitle>{title} · {record.case_id}</DialogTitle>
          <DialogContent>
            <div className="space-y-3 pt-1">
              {dialog === "assign" && (
                <>
                  <p className="text-[13px]">Required skill: {record.assessment.crew_suggestion?.crew_type?.replaceAll("_", " ") ?? "Review evidence to determine skill"}</p>
                  {review_required && (
                    <div role="alert" className="alert alert-soft alert-warning block text-[13.5px]">
                      <div className="font-bold">Read before assigning</div>
                      <ul className="list-disc pl-5">
                        {caveats.map((c) => (
                          <li key={c}>{c}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  <TextField
                    select
                    required
                    label="Crew"
                    value={crewOptions.length ? crewId : ""}
                    onChange={(e) => setCrewId(e.target.value)}
                    helperText={
                      pickedCrew
                        ? `${CREW_STATE_LABEL[pickedCrew.status]}: ${pickedCrew.reason}`
                        : crewsQ.isLoading
                          ? "Loading crews…"
                          : neededType
                            ? `This job needs a ${crewTypeLabel(neededType)} crew.`
                            : "Pick a free crew."
                    }
                    error={!!pickedCrew && pickedCrew.status !== "available"}
                  >
                    {crewOptions.map((c) => (
                      <MenuItem key={c.crew_id} value={c.crew_id} disabled={c.status !== "available"}>
                        <div className="flex w-full items-center justify-between gap-3">
                          <span>
                            <strong>{c.crew_id}</strong> · {c.crew_name}
                            <span className="text-secondary"> · {crewTypeLabel(c.crew_type)}</span>
                            {neededType && c.crew_type === neededType && <span className="text-success"> · right skill</span>}
                          </span>
                          <span className="whitespace-nowrap text-[12.5px] text-secondary">
                            {CREW_STATE_LABEL[c.status]}
                            {c.status === "available" ? ` · ${c.jobs_left}/${c.max_jobs} slots free` : ""}
                          </span>
                        </div>
                      </MenuItem>
                    ))}
                  </TextField>
                  {crewsQ.data && !crewOptions.some((c) => c.status === "available") && (
                    <div role="alert" className="alert alert-soft alert-warning text-[13.5px]">
                      No crew is free right now. Close or escalate a case to free a crew, or wait for the next shift.
                    </div>
                  )}
                </>
              )}
              {dialog === "close" && record.crew_id && (
                <div className="alert alert-soft alert-info text-[13.5px]">Closing frees {record.crew_id} for its next job.</div>
              )}
              {dialog === "escalate" && record.crew_id && (
                <div className="alert alert-soft alert-info text-[13.5px]">Escalating releases {record.crew_id}; the supervisor reassigns or closes.</div>
              )}
              {dialog === "close" && (
                <TextField select required label="Resolution" value={resolution} onChange={(e) => setResolution(e.target.value)}>
                  {RESOLUTION_CODES.map((c) => (
                    <MenuItem key={c.value} value={c.value}>{c.label}</MenuItem>
                  ))}
                </TextField>
              )}
              <TextField
                label={dialog === "assign" ? "Note to crew (optional)" : dialog === "escalate" ? "Reason for escalating" : dialog === "close" ? "What was found" : "Operator note"}
                required={dialog !== "assign"}
                multiline
                minRows={3}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
              {dialog === "assign" && review_required && (
                <FormControlLabel control={<Checkbox checked={reviewed} onChange={(e) => setReviewed(e.target.checked)} />} label="I have read the evidence and caveats" />
              )}
            </div>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setDialog(null)}>Cancel</Button>
            <Button type="submit" variant="contained" disabled={!ready}>Confirm</Button>
          </DialogActions>
        </form>
      </Dialog>
    </Section>
  );
}

export function AuditTimeline({ audit }: { audit: AuditEntry[] }) {
  return (
    <Section
      title="Audit history"
      actions={
        <Button href={getAuditExportUrl()} startIcon={<Download />}>
          Export all cases (CSV)
        </Button>
      }
    >
      {audit.length === 0 ? (
        <Empty>No audit entries yet.</Empty>
      ) : (
        <ul className="timeline timeline-vertical timeline-compact timeline-snap-icon px-4 py-2">
          {audit.map((e, i) => (
            <li key={e.id}>
              {i > 0 && <hr />}
              <div className="timeline-middle">
                <span className="status status-info" aria-hidden="true" />
              </div>
              <div className="timeline-end w-full py-1.5 pl-1">
                <div className="flex flex-wrap justify-between gap-x-3 text-[13.5px]">
                  <span>
                    <strong>{e.action.replace(/_/g, " ")}</strong> by {e.actor.replace(/_/g, " ")}
                    {e.to_status && CASE_STATUS_LABELS[e.to_status] ? `, now ${CASE_STATUS_LABELS[e.to_status].toLowerCase()}` : ""}
                  </span>
                  <span className="text-secondary" title={formatUtcTooltip(e.timestamp)}>{formatDhakaDateTime(e.timestamp)}</span>
                </div>
                {e.note && <div className="text-[13px] text-secondary">{e.note}</div>}
              </div>
              {i < audit.length - 1 && <hr />}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
