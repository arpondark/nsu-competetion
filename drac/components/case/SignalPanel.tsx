"use client";

import React from "react";
import type { DmaAssessment, EngineRoleName } from "@/lib/types";
import { ENGINE_ROLE_NAMES, ENGINE_ROLE_STATUS_LABELS, formatRiskType } from "@/lib/wording";

function roleDetail(a: DmaAssessment, k: EngineRoleName): string {
  if (k === "temporal") return a.roles.temporal.pattern ? formatRiskType(a.roles.temporal.pattern) : "Against the area's own baseline";
  if (k === "hydraulic") {
    const r = a.roles.hydraulic.sensor_reliability;
    return r === undefined ? "Pressure events and work-order age" : `Sensor reliability ${Math.round(r * 100)}%`;
  }
  const r = a.roles.reports;
  return `${r.total_reports ?? 0} reports, ${r.distinct_themes ?? 0} distinct complaints`;
}

/** The three intelligence roles side by side, then how fusion arrived at the confidence value. */
export function SignalPanel({ a }: { a: DmaAssessment }) {
  return (
    <div>
      <table className="table table-xs">
        <thead>
          <tr>
            <th>Role</th>
            <th>State</th>
            <th className="text-right">Score</th>
          </tr>
        </thead>
        <tbody>
          {(Object.keys(ENGINE_ROLE_NAMES) as EngineRoleName[]).map((k) => {
            const r = a.roles[k];
            return (
              <tr key={k}>
                <td>
                  <div className="font-bold">{ENGINE_ROLE_NAMES[k]}</div>
                  <div className="text-secondary">{roleDetail(a, k)}</div>
                </td>
                <td className={r.status === "OK" ? "text-success" : r.status === "DEGRADED" ? "text-warning" : "text-error"}>
                  {ENGINE_ROLE_STATUS_LABELS[r.status]}
                </td>
                <td className="text-right font-bold">{r.score == null ? "no score" : Math.round(r.score)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <div className="mt-2 px-2">
        <div className="text-[13px] font-bold">
          How fusion reached {Math.round(a.confidence * 100)}% confidence
          {a.review_required ? " (review_required)" : ""}
        </div>
        <ol className="list-decimal pl-5 text-[13px]">
          {a.confidence_reasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ol>
        {a.fallback_used && <p className="text-[13px] font-bold text-error">Ranked by the fallback ranker. Review manually.</p>}
      </div>
    </div>
  );
}
