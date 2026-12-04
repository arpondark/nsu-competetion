"use client";

import React from "react";
import type { ComponentScores, DmaAssessment, CrewSuggestion as CrewSuggestionType } from "@/lib/types";
import { formatCode, formatScore } from "@/lib/assessment";
import { InfoTooltip } from "@/components/ui/primitives";

/** The five ranking factors with the policy weights from the backend's application.yaml (fusion-v1). */
const LEGACY_FACTORS: { key: keyof ComponentScores; label: string; short: string; weight: number; color: string }[] = [
  { key: "water_anomaly", label: "Water anomaly", short: "Flow", weight: 30, color: "#1e6f86" },
  { key: "hydraulic", label: "Hydraulic stress", short: "Pres", weight: 25, color: "#8f4f0f" },
  { key: "impact", label: "Area impact", short: "Impt", weight: 20, color: "#1f2b31" },
  { key: "complaint", label: "Citizen reports", short: "Rept", weight: 15, color: "#9b2f2f" },
  { key: "urgency", label: "Urgency (SLA)", short: "SLA", weight: 10, color: "#2f6b40" },
];

const PYTHON_FACTORS: Record<string, { label: string; short: string; color: string }> = {
  intelligence_urgency: { label: "Action urgency", short: "Action", color: "#1e6f86" },
  work_order_urgency: { label: "Work-order and SLA urgency", short: "SLA", color: "#8f4f0f" },
  potential_impact: { label: "Potential impact", short: "Impact", color: "#1f2b31" },
};

export function rankingFactors(a: DmaAssessment) {
  if (a.pending) return [];
  if (a.python_assessment) {
    return Object.entries(a.python_assessment.priority_components).map(([key, factor]) => ({
      key,
      ...(PYTHON_FACTORS[key] ?? { label: formatCode(key), short: formatCode(key), color: "#1f2b31" }),
      ...factor,
      weight: Number((factor.weight * 100).toFixed(6)),
    }));
  }
  return LEGACY_FACTORS.map((f) => ({ ...f, score: a.scores[f.key], contribution: null }));
}

/** Compact score columns. Exact weights and contributions are shown in the accessible description. */
export function FactorBreakdown({ assessment }: { assessment: DmaAssessment }) {
  const factors = rankingFactors(assessment);
  const summary = factors.map((f) =>
    `${f.label} ${f.weight}% · score ${formatScore(f.score)}${assessment.python_assessment ? ` · contribution ${formatScore(f.contribution)}` : ""}`
  ).join("\n");
  return (
    <InfoTooltip content={summary}>
      <div tabIndex={0} className="flex gap-0.5" aria-label={`Ranking factors: ${summary}`}>
        {factors.map((f) => {
          const v = f.score;
          return (
            <div key={f.key} className="min-w-[32px] text-center">
              <div
                className="flex h-7 items-end rounded-sm bg-base-200"
                style={v == null ? { background: "repeating-linear-gradient(45deg,#d6ddd8 0 2px,transparent 2px 5px)" } : undefined}
              >
                {v != null && <div className="w-full rounded-sm" style={{ height: `${Math.min(100, v)}%`, background: f.color }} />}
              </div>
              <div className="text-[10.5px] leading-tight text-secondary">{f.short}</div>
              <div className="text-[10px] text-secondary">{f.weight}%</div>
            </div>
          );
        })}
      </div>
    </InfoTooltip>
  );
}

export function CrewSuggestion({ suggestion, assessment }: { suggestion: CrewSuggestionType | null; assessment?: DmaAssessment }) {
  const python = assessment?.python_assessment;
  if (assessment?.pending) return <span className="text-[13px] text-secondary">Crew recommendation unavailable</span>;
  if (python) {
    const candidate = python.crew_eligibility.candidates.find((item) => item.crew_id === python.suggested_crew_id);
    const conditional = python.assignment_status === "conditional" || candidate?.conditional;
    return (
      <div className="text-[13px]">
        <strong className="capitalize">
          {python.suggested_crew_id
            ? `${conditional ? "Conditional crew suggestion" : "Suggested crew"} · ${python.suggested_crew_id}`
            : formatCode(python.assignment_status)}
        </strong>
        <div className="text-secondary">{python.crew_recommendation_reason}</div>
        {candidate?.known_remaining_jobs_before != null && (
          <div className="text-secondary">Known remaining jobs {candidate.known_remaining_jobs_before}</div>
        )}
      </div>
    );
  }
  if (!suggestion) return <span className="text-[13px] text-secondary">No crew needed</span>;
  if (suggestion.crew_id) {
    return (
      <InfoTooltip content={suggestion.reason}>
        <span tabIndex={0} className="text-[13px] font-bold text-primary">
          {suggestion.crew_id} suggested
        </span>
      </InfoTooltip>
    );
  }
  return <span className="text-[13px] text-warning">{suggestion.reason}</span>;
}
