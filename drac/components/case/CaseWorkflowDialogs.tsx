"use client";

import { keyedItems } from "@/lib/listKeys";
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
import { getAuditExportUrl } from "@/lib/api";
import { CREWS, onShift } from "@/lib/crews";
import { Empty, Section } from "@/components/ui/primitives";

export interface ActionPayload {
  action: CaseActionType;
  crew_id?: string;
  resolution_code?: string;
  note: string;
  evidence_reviewed?: boolean;
}

const STEPS: CaseStatus[] = ["open", "assigned", "acknowledged", "in_progress", "closed"];

type DialogKind = "assign" | "escalate" | "close" | null;

export function CaseActions({
  record,
  role,
  now,
  onTransition,
  isPending,
}: {
  record: CaseRecord;
  role: OperatorRole;
  now?: string;
  onTransition: (payload: ActionPayload) => void;
  isPending: boolean;
}) {
  const { review_required, caveats, crew_suggestion } = record.assessment;
  const [dialog, setDialog] = useState<DialogKind>(null);
  const [crewId, setCrewId] = useState("");
  const [note, setNote] = useState("");
  const [reviewed, setReviewed] = useState(false);
  const [resolution, setResolution] = useState("");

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
    setDialog(kind);
  };

  const ready =
    dialog === "assign" ? !!crewId && (!review_required || reviewed) : dialog === "escalate" ? !!note.trim() : !!resolution && !!note.trim();

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready || !dialog) return;
    if (dialog === "assign") {
      onTransition({ action: "assign", crew_id: crewId, note: note.trim() || "Assigned from the console", evidence_reviewed: reviewed });
    } else if (dialog === "escalate") {
      onTransition({ action: "escalate", note: note.trim() });
    } else {
      onTransition({ action: "close", resolution_code: resolution, note: note.trim() });
    }
    setDialog(null);
  };

  const title = dialog === "assign" ? (review_required ? "Assign for verification" : "Assign crew") : dialog === "escalate" ? "Escalate to supervisor" : "Close case";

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
          <Button variant="contained" disabled={isPending || role !== "crew_lead"} onClick={() => onTransition({ action: "acknowledge", note: "Crew acknowledged the job" })}>
            Acknowledge
          </Button>
        )}
        {canStart && (
          <Button variant="contained" disabled={isPending} onClick={() => onTransition({ action: "start", note: "Field work started" })}>
            Start field work
          </Button>
        )}
        {canClose && (
          <Button variant="outlined" disabled={isPending} onClick={() => openDialog("close")}>
            Close with result
          </Button>
        )}
        {canEscalate && (
          <Button variant="outlined" color="error" disabled={isPending} onClick={() => openDialog("escalate")}>
            Escalate
          </Button>
        )}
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
                  {review_required && (
                    <div role="alert" className="alert alert-soft alert-warning block text-[13.5px]">
                      <div className="font-bold">Read before assigning</div>
                      <ul className="list-disc pl-5">
                        {keyedItems(caveats, (line) => line).map(({ item, key }) => (
                          <li key={key}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  <TextField select required label="Crew" value={crewId} onChange={(e) => setCrewId(e.target.value)} helperText={crew_suggestion?.reason}>
                    {CREWS.map((c) => {
                      const free = !now || (onShift(c, now) && c.status === "available");
                      return (
                        <MenuItem key={c.id} value={c.id}>
                          {c.id} · {c.name}
                          {free ? "" : " (not free now)"}
                        </MenuItem>
                      );
                    })}
                  </TextField>
                </>
              )}
              {dialog === "close" && (
                <TextField select required label="Resolution" value={resolution} onChange={(e) => setResolution(e.target.value)}>
                  {RESOLUTION_CODES.map((c) => (
                    <MenuItem key={c.value} value={c.value}>{c.label}</MenuItem>
                  ))}
                </TextField>
              )}
              <TextField
                label={dialog === "assign" ? "Note to crew (optional)" : dialog === "escalate" ? "Reason for escalating" : "What was found"}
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
