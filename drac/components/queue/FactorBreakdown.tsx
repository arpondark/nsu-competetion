"use client";

import React from "react";
import type { ComponentScores, CrewSuggestion as CrewSuggestionType } from "@/lib/types";
import { InfoTooltip } from "@/components/ui/primitives";

/** The five ranking factors with the policy weights from the backend's application.yaml (fusion-v1). */
export const FACTORS: { key: keyof ComponentScores; label: string; short: string; weight: number; color: string }[] = [
  { key: "water_anomaly", label: "Water anomaly", short: "Flow", weight: 30, color: "#1e6f86" },
  { key: "hydraulic", label: "Hydraulic stress", short: "Pres", weight: 25, color: "#8f4f0f" },
  { key: "impact", label: "Area impact", short: "Impt", weight: 20, color: "#1f2b31" },
  { key: "complaint", label: "Citizen reports", short: "Rept", weight: 15, color: "#9b2f2f" },
  { key: "urgency", label: "Urgency (SLA)", short: "SLA", weight: 10, color: "#2f6b40" },
];

/** Compact columns, one per factor, each 0–100. A missing score is drawn hatched, never as zero. */
export function FactorBreakdown({ scores }: { scores: ComponentScores }) {
  const summary = FACTORS.map((f) => `${f.label} ${scores[f.key] ?? "no data"}`).join(" · ");
  return (
    <InfoTooltip content={summary}>
      <div tabIndex={0} className="flex gap-0.5" aria-label={`Ranking factors: ${summary}`}>
        {FACTORS.map((f) => {
          const v = scores[f.key];
          return (
            <div key={f.key} className="w-[26px] text-center">
              <div
                className="flex h-7 items-end rounded-sm bg-base-200"
                style={v == null ? { background: "repeating-linear-gradient(45deg,#d6ddd8 0 2px,transparent 2px 5px)" } : undefined}
              >
                {v != null && <div className="w-full rounded-sm" style={{ height: `${Math.max(4, Math.min(100, v))}%`, background: f.color }} />}
              </div>
              <div className="text-[10.5px] leading-tight text-secondary">{f.short}</div>
            </div>
          );
        })}
      </div>
    </InfoTooltip>
  );
}

export function CrewSuggestion({ suggestion }: { suggestion: CrewSuggestionType | null }) {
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
