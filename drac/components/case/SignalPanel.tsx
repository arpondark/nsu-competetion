"use client";

import React from "react";
import type { ConfidenceLane, DmaAssessment, EngineRoleName, PythonRole } from "@/lib/types";
import { keyedItems } from "@/lib/listKeys";
import { formatCode, formatScore } from "@/lib/assessment";
import { formatDhakaDateTime, formatUtcTooltip } from "@/lib/time";
import { CONFIDENCE_LEVEL_LABELS, ENGINE_ROLE_NAMES, ENGINE_ROLE_STATUS_LABELS } from "@/lib/wording";

const ROLE_KEYS: Record<EngineRoleName, PythonRole> = { temporal: "temporal", hydraulic: "hydraulic", reports: "citizen" };
const LANE_LABELS: Record<ConfidenceLane, string> = { physical_loss: "Physical-loss suspicion", service_concern: "Service concern" };

export function SignalPanel({ a }: { a: DmaAssessment }) {
  const python = a.python_assessment;
  const counts = python?.intelligence.source_assessments?.citizen?.details;
  const retained = python?.intelligence.retained_after_role_failure;

  return (
    <div>
      <table className="table table-xs">
        <thead><tr><th>Role</th><th>State</th><th className="text-right">Role score</th></tr></thead>
        <tbody>
          {(Object.keys(ENGINE_ROLE_NAMES) as EngineRoleName[]).map((key) => {
            const role = a.roles[key];
            const source = python?.intelligence.source_assessments?.[ROLE_KEYS[key]];
            const score = source ? (source.data_status === "no_reports" ? source.original_score : source.current_score) : role.score;
            const historical = source?.evidence_scope === "historical";
            return (
              <tr key={key}>
                <td>{ENGINE_ROLE_NAMES[key]}</td>
                <td>
                  <div className="capitalize">
                    {historical && source.data_status === "current" ? "Historical observation" :
                      source ? formatCode(source.data_status) : ENGINE_ROLE_STATUS_LABELS[role.status]}
                  </div>
                  {source?.observed_at && <time className="text-secondary" title={formatUtcTooltip(source.observed_at)}>
                    {formatDhakaDateTime(source.observed_at)}
                  </time>}
                </td>
                <td className="text-right font-bold">{formatScore(score)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {counts?.raw_report_count != null && (
        <p className="px-2 py-2 text-[13px]">
          Raw reports {formatScore(counts.raw_report_count)} · Explicit duplicates {formatScore(counts.explicit_duplicate_count)} ·
          Effective reports {formatScore(counts.effective_report_count)} · Scored reports {formatScore(counts.scorable_effective_report_count)}
        </p>
      )}
      <div className="mt-2 space-y-2 px-2">
        {python ? (["physical_loss", "service_concern"] as const).map((lane) => (
          <div key={lane}>
            <div className="text-[13px] font-bold">{LANE_LABELS[lane]} {formatScore(python[lane === "physical_loss" ? "physical_loss_score" : "service_concern_score"])}</div>
            <div className="text-[13px]">{CONFIDENCE_LEVEL_LABELS[python.confidence[lane]]}</div>
            <ul className="list-disc pl-5 text-[13px]">
              {keyedItems(python.confidence_reasons[lane], (reason) => reason).map(({ item, key }) => <li key={key}>{formatCode(item)}</li>)}
            </ul>
          </div>
        )) : (
          <div>
            <div className="text-[13px] font-bold">{CONFIDENCE_LEVEL_LABELS[a.confidence_level]}</div>
            <ul className="list-disc pl-5 text-[13px]">
              {keyedItems(a.confidence_reasons, (reason) => reason).map(({ item, key }) => <li key={key}>{formatCode(item)}</li>)}
            </ul>
          </div>
        )}
        {(python?.historical_evidence.length ?? 0) > 0 && (
          <div className="space-y-1">
            <h3 className="text-[13px] font-bold">Historical evidence</h3>
            {python && keyedItems(python.historical_evidence, (entry) => [
              entry.source, entry.basis, entry.replay_at, entry.observed_at, entry.risk_score,
            ]).map(({ item: entry, key }) => (
              <details key={key} className="rounded border border-base-300 px-2 py-1 text-[13px]">
                <summary className="cursor-pointer capitalize">
                  {entry.source} historical score {formatScore(entry.risk_score)} · {formatDhakaDateTime(entry.observed_at)}
                </summary>
                <div title={formatUtcTooltip(entry.replay_at)}>Assessment as of {formatDhakaDateTime(entry.replay_at)}</div>
                <ul className="list-disc pl-5">
                  {keyedItems(entry.evidence, (item) => [
                    item.source_id, item.measurement, item.observed_at, item.value, item.unit,
                  ]).map(({ item, key }) => (
                    <li key={key}>
                      {formatCode(item.measurement)} · {item.value == null ? "Unavailable" : String(item.value)} {item.unit}
                      {item.observed_at && <span title={formatUtcTooltip(item.observed_at)}> · {formatDhakaDateTime(item.observed_at)}</span>}
                      <span className="text-secondary"> · {item.source_id}</span>
                    </li>
                  ))}
                </ul>
              </details>
            ))}
          </div>
        )}
        {retained && Object.entries(retained).map(([role, entry]) => (
          <p key={role} className="text-[13px] capitalize">
            {role} retained historical score {formatScore(entry.original_score)} · {formatDhakaDateTime(entry.observed_at)}
          </p>
        ))}
        {a.fallback_used && <p className="text-[13px] font-bold text-error">Ranked by the fallback ranker. Review manually.</p>}
      </div>
    </div>
  );
}
