"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import { fetchCase, fetchCaseExplanation, transitionCase } from "@/lib/api";
import { POLL_INTERVAL_MS, queryKeys } from "@/lib/queries";
import { patternSignals } from "@/lib/assessment";
import { useOperatorRole } from "@/components/Providers";
import { OPERATOR_ROLE_LABELS } from "@/lib/wording";
import { FusionEvidence, ModelEvidencePanels } from "@/components/dma/ModelEvidence";
import { actionLabel, feedLabel, humanize } from "@/lib/operations";
import { formatDhakaDateTime } from "@/lib/time";
import { ExplanationBody } from "@/components/case/ExplanationPanel";
import { ActionPayload, AuditTimeline, CaseActions } from "@/components/case/CaseWorkflowDialogs";
import { CaseStatusBadge, ConfidenceMeter, ReviewRequiredTag, RiskTypeBadge } from "@/components/queue/QueueBadges";
import { PageHead, Panel, Section, SkeletonRows } from "@/components/ui/primitives";

export default function CaseDetailPage() {
  const { caseId } = useParams<{ caseId: string }>();
  const { role } = useOperatorRole();
  const queryClient = useQueryClient();
  const [saved, setSaved] = useState(false);

  const caseQ = useQuery({ queryKey: queryKeys.caseDetail(caseId), queryFn: () => fetchCase(caseId), refetchInterval: POLL_INTERVAL_MS });
  const explanationQ = useQuery({ queryKey: queryKeys.caseExplanation(caseId), queryFn: () => fetchCaseExplanation(caseId) });
  const mutation = useMutation({
    mutationFn: (p: ActionPayload) => transitionCase(caseId, { ...p, actor: OPERATOR_ROLE_LABELS[role], role }),
    onMutate: () => setSaved(false),
    onSuccess: (updated) => {
      setSaved(true);
      queryClient.setQueryData(queryKeys.caseDetail(caseId), updated);
      queryClient.invalidateQueries({ queryKey: queryKeys.cases });
      queryClient.invalidateQueries({ queryKey: queryKeys.priorities });
      queryClient.invalidateQueries({ queryKey: queryKeys.crews });
      queryClient.invalidateQueries({ queryKey: queryKeys.caseExplanation(caseId) });
      queryClient.invalidateQueries({ queryKey: queryKeys.systemStatus });
      queryClient.invalidateQueries({ queryKey: queryKeys.dma(updated.dma_id) });
    },
  });

  const record = caseQ.data;
  if (!record) {
    return (
      <Panel>
        {caseQ.isError ? (
          <Alert severity="error" action={<Button color="inherit" component={Link} href="/cases">All cases</Button>}>
            Couldn&apos;t load case {caseId}: {caseQ.error.message}
          </Alert>
        ) : (
          <SkeletonRows rows={8} />
        )}
      </Panel>
    );
  }
  const a = record.assessment;
  const facts = [
    { label: "Owner", value: record.owner ? humanize(record.owner) : "No owner yet" },
    { label: "Assigned crew", value: record.assigned_crew_id ?? record.crew_id ?? "Unassigned" },
    { label: "Sent to", value: record.sent_to ?? "Not sent" },
    { label: "Next step", value: record.next_step },
    { label: "Work order", value: record.wo_id ?? "None linked" },
    ...(record.closed_at ? [{ label: "Resolved", value: `${formatDhakaDateTime(record.closed_at)} · ${humanize(record.resolution_code)}` }] : []),
  ];

  return (
    <div className="space-y-4">
      <PageHead
        title={`${record.case_id} · ${record.dma_name}`}
        note={`${record.dma_id} · rank ${a.pending ? "not yet assessed" : a.rank} · ${patternSignals(a)}`}
        actions={
          <>
            <Button component={Link} href="/queue">Back to dashboard</Button>
            <Button variant="outlined" component={Link} href={`/dma/${encodeURIComponent(record.dma_id)}`}>Charts and reports</Button>
          </>
        }
      />

      {caseQ.isError && <Alert severity="error">Stale view: the last refresh failed.</Alert>}
      {saved && <Alert severity="success" onClose={() => setSaved(false)}>Saved and written to the audit history.</Alert>}
      {mutation.isError && <Alert severity="error" onClose={() => mutation.reset()}>Not saved: {mutation.error.message}</Alert>}

      <Panel>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-base-300 px-4 py-3">
          <CaseStatusBadge status={record.status} />
          {!a.pending && <RiskTypeBadge riskType={a.risk_type} />}
          <ReviewRequiredTag required={a.review_required} reasons={a.caveats} />
          {!a.pending && <ConfidenceMeter confidence={a.confidence} level={a.confidence_level} feedState={a.data_freshness.pressure_feed} reasons={a.confidence_reasons} />}
          <span className="ops-tag">{feedLabel(a.data_freshness.pressure_feed)}</span>
        </div>
        <dl className="grid gap-px bg-base-300 sm:grid-cols-3 lg:grid-cols-5">
          {facts.map((f) => (
            <div key={f.label} className="bg-base-100 px-4 py-2.5">
              <dt className="text-[13px] text-secondary">{f.label}</dt>
              <dd className="font-bold">{f.value}</dd>
            </div>
          ))}
        </dl>
        <div className="border-t border-base-300 px-4 py-2.5">
          <span className="text-[13px] text-secondary">Recommended action: </span>
          <span className="mr-3 font-semibold">{a.pending ? "Unavailable" : actionLabel(a.recommended_action)}</span>
          {a.crew_suggestion?.crew_id && <span className="ops-tag">{a.crew_suggestion.crew_id} suggested</span>}
        </div>
      </Panel>

      <div className="ops-workspace">
        <CaseActions record={record} role={role} onTransition={(p) => mutation.mutate(p)} isPending={mutation.isPending} />
        <Section title="Operator briefing">
          <ExplanationBody explanation={explanationQ.data ?? a.explanation} isLoading={explanationQ.isLoading} />
        </Section>
      </div>
      <AuditTimeline audit={record.audit} />
      <FusionEvidence assessment={a} />
      <ModelEvidencePanels assessment={a} />
    </div>
  );
}
