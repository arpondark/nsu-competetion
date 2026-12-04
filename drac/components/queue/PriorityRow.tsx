"use client";

import React from "react";
import Link from "next/link";
import type { DmaAssessment } from "@/lib/types";
import { CONFIDENCE_LEVEL_LABELS } from "@/lib/wording";
import { formatScore } from "@/lib/assessment";
import { ReviewRequiredTag, RiskTypeBadge } from "./QueueBadges";

/** One-line summary of a ranked area, used on the overview page. */
export function PriorityRow({ item }: { item: DmaAssessment }) {
  return (
    <Link
      href={item.case_id ? `/cases/${encodeURIComponent(item.case_id)}` : `/dma/${encodeURIComponent(item.dma_id)}`}
      className="block border-b border-base-300 px-2 py-2.5 last:border-b-0 hover:bg-base-200"
    >
      <div className="flex items-baseline justify-between gap-3">
        <span className="truncate font-bold">
          {item.rank}. {item.dma_name ?? item.dma_id}
        </span>
        <span className="text-[13px] text-secondary">priority {formatScore(item.priority_score)}</span>
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-2">
        <RiskTypeBadge riskType={item.risk_type} />
        <span className="text-[13px] text-secondary">
          {CONFIDENCE_LEVEL_LABELS[item.confidence_level]}
        </span>
        {item.review_required && <ReviewRequiredTag required reasons={item.caveats} />}
      </div>
    </Link>
  );
}
