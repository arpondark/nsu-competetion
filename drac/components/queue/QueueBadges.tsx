"use client";

import React from "react";
import { AlertCircle, CheckCircle2, Clock, MinusCircle, WifiOff } from "lucide-react";
import type { CaseStatus, ConfidenceLevel, FeedState, RiskType } from "@/lib/types";
import { CASE_STATUS_LABELS, CONFIDENCE_LEVEL_LABELS, formatRiskType } from "@/lib/wording";
import { formatDhakaTimeOnly, formatUtcTooltip } from "@/lib/time";
import { InfoTooltip } from "@/components/ui/primitives";

const RISK_TONE: Record<RiskType, string> = {
  suspected_leak: "badge-warning",
  unusual_pattern: "badge-warning",
  reports_need_verification: "badge-error",
  report_driven_suspicion: "badge-error",
  pressure_issue: "badge-info",
  likely_data_artifact: "badge-secondary",
  data_artifact: "badge-secondary",
  suspected_leak_with_demand: "badge-warning",
  unclassified: "badge-error",
  demand_surge: "badge-secondary",
  normal: "badge-success",
};

export function RiskTypeBadge({ riskType }: { riskType: RiskType }) {
  return (
    <span className={`badge badge-sm badge-outline whitespace-nowrap font-bold ${RISK_TONE[riskType] ?? "badge-warning"}`}>
      {formatRiskType(riskType)}
    </span>
  );
}

export function CaseStatusBadge({ status }: { status: CaseStatus }) {
  const tone =
    status === "escalated" ? "badge-error" : status === "closed" ? "badge-success" : status === "open" ? "badge-warning" : "badge-info";
  return <span className={`badge badge-sm badge-outline whitespace-nowrap font-bold ${tone}`}>{CASE_STATUS_LABELS[status]}</span>;
}

export function ConfidenceMeter({
  confidence,
  level,
  feedState,
  reasons,
}: {
  confidence: number | null;
  level: ConfidenceLevel;
  feedState: FeedState;
  reasons?: string[];
}) {
  // Never show high-confidence styling on stale, offline or missing sensor data.
  const tone =
    feedState !== "live" ? "progress-warning" : level === "high" ? "progress-success" : level === "medium" ? "progress-info" : "progress-error";
  const label = CONFIDENCE_LEVEL_LABELS[level];
  if (confidence == null) {
    return (
      <InfoTooltip content={reasons?.length ? reasons.join(" · ") : label}>
        <span tabIndex={0} className={level === "unavailable" ? "text-secondary" : "font-bold text-warning"}>{label}</span>
      </InfoTooltip>
    );
  }
  const pct = Math.max(0, Math.min(100, Math.round(confidence * 100)));

  return (
    <InfoTooltip content={reasons?.length ? reasons.join(" · ") : `${label} (${pct}%)`}>
      <div tabIndex={0} className="w-[104px]">
        <div className="flex justify-between text-[13px]">
          <span className="font-bold capitalize">{level}</span>
          <span className="text-secondary">{pct}%</span>
        </div>
        <progress className={`progress h-1.5 w-full ${tone}`} value={pct} max={100} aria-label={label} />
      </div>
    </InfoTooltip>
  );
}

export function FreshnessBadge({ feedState, lastLiveAt }: { feedState: FeedState; lastLiveAt?: string }) {
  const look = {
    live: { Icon: CheckCircle2, tone: "text-success", text: "Pressure live" },
    stale: { Icon: Clock, tone: "text-warning", text: "Pressure stale" },
    offline: { Icon: WifiOff, tone: "text-error", text: "Pressure offline" },
    none: { Icon: MinusCircle, tone: "text-secondary", text: "No sensor" },
  }[feedState];
  const since = (feedState === "stale" || feedState === "offline") && lastLiveAt;
  const tip =
    feedState === "none"
      ? "No pressure sensor in this area; hydraulic evidence is not available."
      : lastLiveAt
        ? `Last live reading: ${formatUtcTooltip(lastLiveAt)}`
        : "Last live reading time not reported";
  return (
    <InfoTooltip content={tip}>
      <span tabIndex={0} className={`inline-flex items-center gap-1 whitespace-nowrap text-[13px] font-bold ${look.tone}`}>
        <look.Icon className="size-3.5" aria-hidden="true" />
        {look.text}
        {since ? ` since ${formatDhakaTimeOnly(lastLiveAt)}` : ""}
      </span>
    </InfoTooltip>
  );
}

export function ReviewRequiredTag({ required, reasons }: { required: boolean; reasons?: string[] }) {
  if (!required) return <span className="text-[13px] text-secondary">No review flag</span>;
  return (
    <InfoTooltip content={reasons?.length ? reasons.join(" ") : "A person must verify this before any dispatch."}>
      <span tabIndex={0} className="inline-flex items-center gap-1 whitespace-nowrap text-[13px] font-bold text-error">
        <AlertCircle className="size-3.5" aria-hidden="true" />
        Human review
      </span>
    </InfoTooltip>
  );
}
