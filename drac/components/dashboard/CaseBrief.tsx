"use client";

import React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import type { CaseRecord, DmaAssessment } from "@/lib/types";
import { createCase } from "@/lib/api";
import { queryKeys } from "@/lib/queries";
import { impactLines, keyedEvidence, patternSignals, signalEvidence } from "@/lib/assessment";
import { keyedItems } from "@/lib/listKeys";
import { formatDhakaDateTime } from "@/lib/time";
import { CASE_STATUS_LABELS } from "@/lib/wording";
import { useOperatorRole } from "@/components/Providers";
import { Section } from "@/components/ui/primitives";
import { SignalPanel } from "@/components/case/SignalPanel";
import { ExplanationBody } from "@/components/case/ExplanationPanel";
import { CrewSuggestion } from "@/components/queue/FactorBreakdown";
import { ReviewRequiredTag, RiskTypeBadge } from "@/components/queue/QueueBadges";

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[84px_1fr] gap-2 border-b border-base-300 px-4 py-2">
      <dt className="text-[13px] font-bold text-secondary">{label}</dt>
      <dd className="min-w-0 text-[14px]">{children}</dd>
    </div>
  );
}

function Sub({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <details className="border-b border-base-300 last:border-b-0">
      <summary className="cursor-pointer px-4 py-2 text-[13.5px] font-bold">{title}</summary>
      <div className="pb-2">{children}</div>
    </details>
  );
}

/** The selected area in the problem statement's priority-case form: pattern, evidence, impact, next step, caveat. */
export function CaseBrief({ a, record }: { a: DmaAssessment; record?: CaseRecord }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { role } = useOperatorRole();
  const open = useMutation({
    mutationFn: () => createCase(a.dma_id, `Opened from the dashboard at rank ${a.rank}`, role),
    onSuccess: (c) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.cases });
      queryClient.invalidateQueries({ queryKey: queryKeys.priorities });
      router.push(`/cases/${encodeURIComponent(c.case_id)}`);
    },
  });

  const evidence = keyedEvidence(signalEvidence(a));

  return (
    <Section
      title={`Priority case · ${a.dma_id} · rank ${a.rank}`}
      note={a.historical ? `${a.dma_name ?? a.dma_id} · Historical ranking` : a.dma_name}
      actions={<ReviewRequiredTag required={a.review_required} reasons={a.caveats} />}
    >
      <dl>
        <Row label="Pattern">
          <div className="mb-1">
            <RiskTypeBadge riskType={a.risk_type} />
          </div>
          {patternSignals(a)}
        </Row>
        <Row label="Evidence">
          <details>
            <summary className="cursor-pointer">{evidence.length} source observations</summary>
            <ul className="space-y-1">
              {evidence.map(({ item: e, key }) => (
                <li key={key}>
                  {e.text}
                  {e.source_ids.length > 0 && (
                    <span className="ml-1 text-[11.5px] text-secondary">[{e.source_ids.join(", ")}]</span>
                  )}
                </li>
              ))}
            </ul>
          </details>
        </Row>
        <Row label="Impact">
          <ul>
            {keyedItems(impactLines(a), (line) => line).map(({ item, key }) => (
              <li key={key}>{item}</li>
            ))}
          </ul>
        </Row>
        <Row label="Next step">
          <div className="font-bold">{a.recommended_action}</div>
          <CrewSuggestion suggestion={a.crew_suggestion} assessment={a} />
        </Row>
        <Row label="Caveat">
          {a.caveats.length ? (
            <ul className="space-y-1 text-warning">
              {keyedItems(a.caveats, (line) => line).map(({ item, key }) => (
                <li key={key}>{item}</li>
              ))}
            </ul>
          ) : (
            "None reported"
          )}
          <div className="text-[12px] text-secondary">Data basis: {formatDhakaDateTime(a.rank_basis_as_of)}</div>
        </Row>
        <Row label="Ownership">
          {record ? (
            <div className="grid grid-cols-2 gap-x-3 text-[13.5px]">
              <span>Status: <strong>{CASE_STATUS_LABELS[record.status]}</strong></span>
              <span>Owner: <strong>{record.owner ?? "none yet"}</strong></span>
              <span>Sent to: <strong>{record.sent_to ?? "not sent"}</strong></span>
              <span className="col-span-2">Case step: {record.next_step}</span>
            </div>
          ) : (
            "No open case for this area."
          )}
        </Row>
      </dl>

      <div className="flex flex-wrap gap-2 border-b border-base-300 px-4 py-3">
        {a.historical ? null : record ? (
          <Button variant="contained" component={Link} href={`/cases/${encodeURIComponent(record.case_id)}`}>
            Work case {record.case_id}
          </Button>
        ) : (
          <Button variant="contained" disabled={open.isPending} onClick={() => open.mutate()}>
            Open a case
          </Button>
        )}
        <Button variant="outlined" component={Link} href={`/dma/${encodeURIComponent(a.dma_id)}`}>
          Charts and reports
        </Button>
      </div>
      {open.isError && <Alert severity="error">Case not opened: {open.error.message}</Alert>}

      <details open className="border-b border-base-300">
        <summary className="cursor-pointer px-4 py-2 text-[13.5px] font-bold">Signals and fusion</summary>
        <div className="pb-2"><SignalPanel a={a} /></div>
      </details>
      <Sub title="Alternatives considered">
        <ul className="space-y-1 px-4 text-[13.5px]">
          {keyedItems(a.alternatives_considered, (x) => [x.type, x.supported, x.ruled_out]).map(({ item: x, key }) => (
            <li key={key}>
              <strong className="capitalize">{x.type.replace(/_/g, " ")}</strong>:{" "}
              {x.supported ? `supported, ${x.supported}` : `ruled out, ${x.ruled_out}`}
            </li>
          ))}
          {!a.alternatives_considered.length && <li>None recorded.</li>}
        </ul>
      </Sub>
      <Sub title="Left for people to decide">
        <ul className="list-disc pl-9 text-[13.5px]">
          {keyedItems(a.human_decides, (line) => line).map(({ item, key }) => (
            <li key={key}>{item}</li>
          ))}
          {!a.human_decides.length && <li>Whether any field action is needed.</li>}
        </ul>
      </Sub>
      <Sub title="Alert text (English / Bangla)">
        <ExplanationBody explanation={a.explanation} />
      </Sub>
    </Section>
  );
}
