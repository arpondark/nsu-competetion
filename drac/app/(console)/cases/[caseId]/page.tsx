"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import { fetchCase, fetchCaseExplanation, fetchSystemStatus, transitionCase } from "@/lib/api";
import { POLL_INTERVAL_MS, queryKeys } from "@/lib/queries";
import { patternSignals } from "@/lib/assessment";
import { useOperatorRole } from "@/components/Providers";
import { OPERATOR_ROLE_LABELS } from "@/lib/wording";
import { EvidenceList, JudgementPanels, ScoreBreakdown } from "@/components/case/CaseEvidenceAndPanels";
import { ExplanationBody } from "@/components/case/ExplanationPanel";
import { SignalPanel } from "@/components/case/SignalPanel";
import { ActionPayload, AuditTimeline, CaseActions } from "@/components/case/CaseWorkflowDialogs";
import { CaseStatusBadge, ConfidenceMeter, FreshnessBadge, ReviewRequiredTag, RiskTypeBadge } from "@/components/queue/QueueBadges";
import { CrewSuggestion } from "@/components/queue/FactorBreakdown";
import { PageHead, Panel, Section, SkeletonRows } from "@/components/ui/primitives";

export default function CaseDetailPage() {
  const { caseId } = useParams<{ caseId: string }>();
  const { role } = useOperatorRole();
  const queryClient = useQueryClient();
  const [saved, setSaved] = useState(false);

  const caseQ = useQuery({ queryKey: queryKeys.caseDetail(caseId), queryFn: () => fetchCase(caseId), refetchInterval: POLL_INTERVAL_MS });
  const explanationQ = useQuery({ queryKey: queryKeys.caseExplanation(caseId), queryFn: () => fetchCaseExplanation(caseId) });
  const statusQ = useQuery({ queryKey: queryKeys.systemStatus, queryFn: fetchSystemStatus });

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
    { label: "Owner", value: record.owner ?? "No owner yet" },
    { label: "Crew", value: record.crew_id ?? (record.status === "closed" ? "Released" : "None assigned") },
    { label: "Sent to", value: record.sent_to ?? "Not sent" },
    { label: "Next step", value: record.next_step },
    { label: "Work order", value: record.wo_id ?? "None linked" },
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
          <RiskTypeBadge riskType={a.risk_type} />
          <ReviewRequiredTag required={a.review_required} reasons={a.caveats} />
          <ConfidenceMeter confidence={a.confidence} level={a.confidence_level} feedState={a.data_freshness.pressure_feed} reasons={a.confidence_reasons} />
          <FreshnessBadge feedState={a.data_freshness.pressure_feed} lastLiveAt={a.data_freshness.pressure_last_live_at} />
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
          <span className="mr-3 font-bold">{a.recommended_action}</span>
          <CrewSuggestion suggestion={a.crew_suggestion} />
        </div>
      </Panel>

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_440px]">
        <div className="min-w-0 space-y-4">
          <CaseActions record={record} role={role} onTransition={(p) => mutation.mutate(p)} isPending={mutation.isPending} />
          <EvidenceList evidence={a.evidence} />
          <Section title="Alert text" note="Plain-language summary of the evidence above.">
            <ExplanationBody explanation={explanationQ.data ?? a.explanation} isLoading={explanationQ.isLoading} />
          </Section>
          <AuditTimeline audit={record.audit} />
        </div>
        <div className="space-y-4">
          <Section title="Signals and fusion">
            <div className="pb-3">
              <SignalPanel a={a} />
            </div>
          </Section>
          <ScoreBreakdown a={a} />
          <JudgementPanels a={a} />
        </div>
      </div>
    </div>
  );
}
