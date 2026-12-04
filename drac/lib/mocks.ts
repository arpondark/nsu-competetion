import type {
  CaseRecord,
  DmaAssessment,
  DmaDetailResponse,
  NightFlowPoint,
  ApparentLossPoint,
  PrioritiesResponse,
  RejectRow,
  SystemStatusResponse,
} from "./types";

export const SIM_CLOCK_UTC = "2025-12-01T18:00:00Z";

function generateNightFlowSeries(
  baseMedian: number,
  spread: number,
  recentValues: number[]
): NightFlowPoint[] {
  const points: NightFlowPoint[] = [];
  const startMs = Date.parse("2025-11-04T00:00:00Z");
  for (let i = 0; i < 28; i++) {
    const dayMs = startMs + i * 86400000;
    const d = new Date(dayMs);
    const isoDate = d.toISOString().slice(0, 10);
    const synthetic = i < 21;
    const wave = Math.sin(i * 0.7) * (spread * 0.35);
    const val =
      i >= 28 - recentValues.length
        ? recentValues[i - (28 - recentValues.length)]
        : Number((baseMedian + wave).toFixed(1));
    points.push({
      date: isoDate,
      observed_at: `${isoDate}T00:00:00Z`,
      night_flow_kl_h: val,
      baseline_median_kl_h: baseMedian,
      baseline_low_kl_h: Number((baseMedian - spread).toFixed(1)),
      baseline_high_kl_h: Number((baseMedian + spread).toFixed(1)),
      synthetic,
    });
  }
  return points;
}

function generateLossSeries(
  baseline: number,
  recentValues: number[],
  billingIndices: number[] = []
): ApparentLossPoint[] {
  const points: ApparentLossPoint[] = [];
  const startMs = Date.parse("2025-11-04T00:00:00Z");
  for (let i = 0; i < 28; i++) {
    const dayMs = startMs + i * 86400000;
    const isoDate = new Date(dayMs).toISOString().slice(0, 10);
    const synthetic = i < 21;
    const val =
      i >= 28 - recentValues.length
        ? recentValues[i - (28 - recentValues.length)]
        : Math.round(baseline + Math.cos(i * 0.6) * 4);
    points.push({
      date: isoDate,
      apparent_loss_kl: val,
      baseline_kl: baseline,
      billing_batch: billingIndices.includes(i),
      synthetic,
    });
  }
  return points;
}

export const MOCK_ASSESSMENTS: DmaAssessment[] = [
  {
    dma_id: "DMA-GUL-014",
    dma_name: "Gulshan North",
    zone: "Zone 04 — Gulshan",
    case_id: "CASE-1014",
    rank: 1,
    priority_score: 63,
    confidence: 0.67,
    confidence_level: "medium",
    confidence_reasons: [
      "Pressure feed stale since 2025-12-01 14:32 UTC (x0.7 weight)",
    ],
    risk_type: "suspected_leak",
    review_required: true,
    recommended_action: "Acoustic survey — verify before excavation",
    crew_suggestion: {
      crew_id: "CREW-N1",
      reason: "Acoustic crew on night shift, 2 jobs free",
    },
    scores: {
      water_anomaly: 50,
      hydraulic: 70,
      complaint: 30,
      impact: 77,
      urgency: 88,
    },
    roles: {
      temporal: { status: "OK", pattern: "suspected_leak", score: 50 },
      hydraulic: { status: "DEGRADED", sensor_reliability: 0.6, score: 70 },
      reports: { status: "OK", distinct_themes: 1, total_reports: 3, score: 30 },
    },
    evidence: [
      {
        code: "NIGHT_FLOW_UP",
        text: "Night flow 21.5 kL/h, +17.1% vs 28-day median 18.4 kL/h",
        metric: "night_flow_kl_h",
        value: 21.5,
        baseline: 18.4,
        change_pct: 17.1,
        unit: "kL/h",
        source_ids: ["dma_metrics:DMA-GUL-014:2025-12-01"],
        observed_at: "2025-12-01T00:00:00Z",
      },
      {
        code: "LOSS_UP",
        text: "Apparent loss 72 kL/day vs baseline 35 kL/day",
        metric: "apparent_loss_kl",
        value: 72,
        baseline: 35,
        change_pct: 105.7,
        unit: "kL/day",
        source_ids: ["dma_metrics:DMA-GUL-014:2025-12-01"],
        observed_at: "2025-12-01T00:00:00Z",
      },
      {
        code: "PRESSURE_EVENT",
        text: "PE-4401 medium drop, 142 kPa, open since 14:00 UTC",
        source_ids: ["PE-4401"],
        observed_at: "2025-12-01T14:00:00Z",
      },
      {
        code: "REPORT_CLUSTER",
        text: "3 reports, 1 distinct complaint (2 duplicates), social + app",
        source_ids: ["RPT-1001", "RPT-1002", "RPT-1003"],
        observed_at: "2025-12-01T15:10:00Z",
      },
      {
        code: "WO_OPEN",
        text: "WO-8831 suspected leak open 13 days, 36 SLA hours left",
        source_ids: ["WO-8831"],
        observed_at: "2025-11-18T09:00:00Z",
      },
      {
        code: "CRITICAL_SITES",
        text: "Clinic and primary school inside DMA boundary",
        source_ids: ["SITE-001", "SITE-002"],
      },
    ],
    alternatives_considered: [
      {
        type: "billing_artifact",
        ruled_out: "Inflow rose with consumption flat; no billing_batch flag",
      },
      {
        type: "demand_surge",
        ruled_out: "Daytime consumption change remains below 5%",
      },
    ],
    caveats: [
      "Pressure feed stale since 14:32 UTC; rank based on data up to then",
    ],
    human_decides: [
      "Whether to excavate after the acoustic survey result",
      "Whether to dispatch CREW-N1 ahead of other zone checks",
    ],
    data_freshness: {
      metrics_observed_at: "2025-12-01T00:00:00Z",
      pressure_feed: "stale",
      pressure_last_live_at: "2025-12-01T14:32:00Z",
    },
    rank_basis_as_of: "2025-12-01T14:32:00Z",
    explanation: {
      en: "Night flow in DMA-GUL-014 reached 21.5 kL/h (+17.1% above the 18.4 kL/h 28-day median), while apparent loss rose to 72 kL/day from a 35 kL/day baseline. An open medium pressure event (PE-4401 at 142 kPa) and 3 citizen reports (1 distinct cluster) align with a suspected leak, though the pressure feed has been stale since 14:32 UTC so verification is required.",
      bn: "DMA-GUL-014 এলাকায় রাতের পানি প্রবাহ 21.5 kL/h হয়েছে, যা 28 দিনের গড় 18.4 kL/h এর তুলনায় +17.1% বেশি। অনুমিত ক্ষতি 35 kL/day থেকে বেড়ে 72 kL/day হয়েছে। PE-4401 চাপ ইভেন্ট (142 kPa) এবং 3টি নাগরিক অভিযোগ (1টি মূল বিষয়) সম্ভাব্য লিকের ইঙ্গিত দেয়; তবে চাপ ফিড 14:32 UTC থেকে পুরনো হওয়ায় যাচাই প্রয়োজন।",
      source: "template",
      generated_at: "2025-12-01T18:00:00Z",
    },
    fallback_used: false,
    policy_version: "fusion-v1",
    computed_at: SIM_CLOCK_UTC,
  },
  {
    dma_id: "DMA-MDP-007",
    dma_name: "Mohammadpur Ring",
    zone: "Zone 03 — Mohammadpur",
    case_id: "CASE-1007",
    rank: 2,
    priority_score: 58,
    confidence: 0.84,
    confidence_level: "high",
    confidence_reasons: ["All three sensor and report feeds live"],
    risk_type: "suspected_leak",
    review_required: false,
    recommended_action: "Step-test sub-valves during 01:00–03:00 Dhaka window",
    crew_suggestion: {
      crew_id: "CREW-N2",
      reason: "Valve crew stationed 2.4 km away, available",
    },
    scores: {
      water_anomaly: 68,
      hydraulic: 62,
      complaint: 44,
      impact: 55,
      urgency: 60,
    },
    roles: {
      temporal: { status: "OK", pattern: "suspected_leak", score: 68 },
      hydraulic: { status: "OK", sensor_reliability: 0.94, score: 62 },
      reports: { status: "OK", distinct_themes: 2, total_reports: 4, score: 44 },
    },
    evidence: [
      {
        code: "NIGHT_FLOW_UP",
        text: "Night flow 19.8 kL/h, +13.8% vs 28-day median 17.4 kL/h",
        metric: "night_flow_kl_h",
        value: 19.8,
        baseline: 17.4,
        change_pct: 13.8,
        unit: "kL/h",
        source_ids: ["dma_metrics:DMA-MDP-007:2025-12-01"],
        observed_at: "2025-12-01T00:00:00Z",
      },
      {
        code: "PRESSURE_EVENT",
        text: "PE-4389 low-pressure pocket 156 kPa on Tajmahal Rd feeder",
        source_ids: ["PE-4389"],
        observed_at: "2025-12-01T16:15:00Z",
      },
    ],
    alternatives_considered: [
      {
        type: "demand_surge",
        ruled_out: "Night-only elevation while evening peak stayed flat",
      },
    ],
    caveats: [],
    human_decides: ["Confirm valve isolation window with local depot"],
    data_freshness: {
      metrics_observed_at: "2025-12-01T00:00:00Z",
      pressure_feed: "live",
      pressure_last_live_at: "2025-12-01T17:55:00Z",
    },
    rank_basis_as_of: "2025-12-01T17:55:00Z",
    explanation: {
      en: "Night flow rose to 19.8 kL/h (+13.8% above the 17.4 kL/h median) alongside pressure drop PE-4389 at 156 kPa. All feeds are live.",
      bn: "রাতের প্রবাহ 17.4 kL/h থেকে +13.8% বেড়ে 19.8 kL/h হয়েছে এবং PE-4389 চাপ 156 kPa-তে নেমেছে। সব ফিড সচল রয়েছে।",
      source: "template",
      generated_at: "2025-12-01T18:00:00Z",
    },
    fallback_used: false,
    policy_version: "fusion-v1",
    computed_at: SIM_CLOCK_UTC,
  },
  {
    dma_id: "DMA-DHN-003",
    dma_name: "Dhanmondi Central",
    zone: "Zone 01 — Dhanmondi",
    case_id: "CASE-1003",
    rank: 3,
    priority_score: 51,
    confidence: 0.48,
    confidence_level: "low",
    confidence_reasons: [
      "Pressure feed offline since 2025-12-01 09:10 UTC",
      "Citizen reports conflict with flat night-flow telemetry",
    ],
    risk_type: "reports_need_verification",
    review_required: true,
    recommended_action: "Call back 2 clustered complainants before dispatching crew",
    crew_suggestion: {
      crew_id: null,
      reason: "No crew assigned until report cluster is verified by phone",
    },
    scores: {
      water_anomaly: 18,
      hydraulic: 32,
      complaint: 86,
      impact: 64,
      urgency: 52,
    },
    roles: {
      temporal: { status: "OK", pattern: "normal", score: 18 },
      hydraulic: { status: "UNAVAILABLE", sensor_reliability: 0.0, score: 32 },
      reports: { status: "OK", distinct_themes: 3, total_reports: 7, score: 86 },
    },
    evidence: [
      {
        code: "REPORT_CLUSTER",
        text: "7 citizen reports across 3 themes mentioning low tap pressure",
        source_ids: ["RPT-1041", "RPT-1042", "RPT-1045"],
        observed_at: "2025-12-01T16:40:00Z",
      },
      {
        code: "NIGHT_FLOW_FLAT",
        text: "Night flow 14.2 kL/h, +1.4% vs 28-day median 14.0 kL/h",
        metric: "night_flow_kl_h",
        value: 14.2,
        baseline: 14.0,
        change_pct: 1.4,
        unit: "kL/h",
        source_ids: ["dma_metrics:DMA-DHN-003:2025-12-01"],
        observed_at: "2025-12-01T00:00:00Z",
      },
    ],
    alternatives_considered: [
      {
        type: "suspected_leak",
        ruled_out: "Night flow stayed within 2% of 28-day median",
      },
    ],
    caveats: [
      "Pressure logger offline since 09:10 UTC; hydraulic check unavailable",
    ],
    human_decides: [
      "Whether citizen complaints reflect a localized valve closure rather than a leak",
    ],
    data_freshness: {
      metrics_observed_at: "2025-12-01T00:00:00Z",
      pressure_feed: "offline",
      pressure_last_live_at: "2025-12-01T09:10:00Z",
    },
    rank_basis_as_of: "2025-12-01T09:10:00Z",
    explanation: {
      en: "7 citizen reports across 3 themes were logged, but night flow is 14.2 kL/h (+1.4% vs 14.0 kL/h median) and the pressure feed is offline since 09:10 UTC.",
      bn: "৭টি নাগরিক অভিযোগ পাওয়া গেছে, তবে রাতের প্রবাহ 14.2 kL/h (গড় 14.0 kL/h থেকে +1.4%) এবং চাপ ফিড 09:10 UTC থেকে অফলাইন।",
      source: "template",
      generated_at: "2025-12-01T18:00:00Z",
    },
    fallback_used: false,
    policy_version: "fusion-v1",
    computed_at: SIM_CLOCK_UTC,
  },
  {
    dma_id: "DMA-MIR-011",
    dma_name: "Mirpur Section 10",
    zone: "Zone 05 — Mirpur",
    case_id: "CASE-1011",
    rank: 4,
    priority_score: 46,
    confidence: 0.76,
    confidence_level: "medium",
    confidence_reasons: ["Hydraulic model shows localized headloss"],
    risk_type: "pressure_issue",
    review_required: false,
    recommended_action: "Inspect PRV-10B bypass setting at morning shift",
    crew_suggestion: {
      crew_id: "CREW-D3",
      reason: "Day shift pressure technician queued",
    },
    scores: {
      water_anomaly: 30,
      hydraulic: 74,
      complaint: 38,
      impact: 48,
      urgency: 41,
    },
    roles: {
      temporal: { status: "OK", pattern: "pressure_issue", score: 30 },
      hydraulic: { status: "OK", sensor_reliability: 0.91, score: 74 },
      reports: { status: "OK", distinct_themes: 1, total_reports: 2, score: 38 },
    },
    evidence: [
      {
        code: "PRESSURE_EVENT",
        text: "PE-4410 oscillating 128–178 kPa downstream of PRV-10B",
        source_ids: ["PE-4410"],
        observed_at: "2025-12-01T13:20:00Z",
      },
    ],
    alternatives_considered: [
      {
        type: "suspected_leak",
        ruled_out: "Mean night flow unchanged; pressure oscillates with pump cycle",
      },
    ],
    caveats: [],
    human_decides: ["Schedule PRV calibration during low-demand hour"],
    data_freshness: {
      metrics_observed_at: "2025-12-01T00:00:00Z",
      pressure_feed: "live",
      pressure_last_live_at: "2025-12-01T17:58:00Z",
    },
    rank_basis_as_of: "2025-12-01T17:58:00Z",
    fallback_used: false,
    policy_version: "fusion-v1",
    computed_at: SIM_CLOCK_UTC,
  },
  {
    dma_id: "DMA-UTT-005",
    dma_name: "Uttara Sector 7",
    zone: "Zone 09 — Uttara",
    case_id: "CASE-1005",
    rank: 5,
    priority_score: 34,
    confidence: 0.72,
    confidence_level: "medium",
    confidence_reasons: ["Apparent loss spike coincides with billing_batch flag"],
    risk_type: "likely_data_artifact",
    review_required: true,
    recommended_action: "Hold field crew; verify billing batch reconciliation",
    crew_suggestion: {
      crew_id: null,
      reason: "Likely billing artifact — field dispatch not warranted",
    },
    scores: {
      water_anomaly: 42,
      hydraulic: 14,
      complaint: 10,
      impact: 40,
      urgency: 22,
    },
    roles: {
      temporal: { status: "OK", pattern: "likely_data_artifact", score: 42 },
      hydraulic: { status: "OK", sensor_reliability: 0.96, score: 14 },
      reports: { status: "OK", distinct_themes: 0, total_reports: 0, score: 10 },
    },
    evidence: [
      {
        code: "BILLING_BATCH",
        text: "Apparent loss jumped 64 kL/day on billing_batch reconciliation day",
        metric: "apparent_loss_kl",
        value: 64,
        baseline: 28,
        change_pct: 128.6,
        unit: "kL/day",
        source_ids: ["dma_metrics:DMA-UTT-005:2025-12-01"],
        observed_at: "2025-12-01T00:00:00Z",
      },
    ],
    alternatives_considered: [
      {
        type: "suspected_leak",
        ruled_out: "Night flow steady at 11.2 kL/h vs 11.0 kL/h median",
      },
    ],
    caveats: ["Billing batch adjustment flagged on 2025-12-01"],
    human_decides: ["Confirm with billing ops before closing case"],
    data_freshness: {
      metrics_observed_at: "2025-12-01T00:00:00Z",
      pressure_feed: "live",
      pressure_last_live_at: "2025-12-01T17:59:00Z",
    },
    rank_basis_as_of: "2025-12-01T17:59:00Z",
    fallback_used: false,
    policy_version: "fusion-v1",
    computed_at: SIM_CLOCK_UTC,
  },
  {
    dma_id: "DMA-BAN-009",
    dma_name: "Banani South",
    zone: "Zone 04 — Gulshan",
    case_id: "CASE-1009",
    rank: 6,
    priority_score: 28,
    confidence: 0.79,
    confidence_level: "medium",
    confidence_reasons: ["Consumption and inflow rose together"],
    risk_type: "demand_surge",
    review_required: false,
    recommended_action: "Monitor through next 24 h cycle",
    crew_suggestion: {
      crew_id: null,
      reason: "Normal monitoring; no crew needed",
    },
    scores: {
      water_anomaly: 26,
      hydraulic: 25,
      complaint: 15,
      impact: 34,
      urgency: 20,
    },
    roles: {
      temporal: { status: "OK", pattern: "demand_surge", score: 26 },
      hydraulic: { status: "OK", sensor_reliability: 0.92, score: 25 },
      reports: { status: "OK", distinct_themes: 0, total_reports: 1, score: 15 },
    },
    evidence: [
      {
        code: "CONSUMPTION_MATCHED",
        text: "Night flow +8.1% matched by +7.8% metered consumption",
        metric: "night_flow_kl_h",
        value: 16.0,
        baseline: 14.8,
        change_pct: 8.1,
        unit: "kL/h",
        source_ids: ["dma_metrics:DMA-BAN-009:2025-12-01"],
        observed_at: "2025-12-01T00:00:00Z",
      },
    ],
    alternatives_considered: [],
    caveats: [],
    human_decides: ["Close or keep on 24 h watch"],
    data_freshness: {
      metrics_observed_at: "2025-12-01T00:00:00Z",
      pressure_feed: "live",
      pressure_last_live_at: "2025-12-01T17:57:00Z",
    },
    rank_basis_as_of: "2025-12-01T17:57:00Z",
    fallback_used: false,
    policy_version: "fusion-v1",
    computed_at: SIM_CLOCK_UTC,
  },
  {
    dma_id: "DMA-MOT-002",
    dma_name: "Motijheel Commercial",
    zone: "Zone 06 — Motijheel",
    case_id: "CASE-1002",
    rank: 7,
    priority_score: 21,
    confidence: 0.65,
    confidence_level: "medium",
    confidence_reasons: ["Minor irregular nocturnal draw"],
    risk_type: "unusual_pattern",
    review_required: false,
    recommended_action: "Review commercial meter logs next shift",
    crew_suggestion: {
      crew_id: null,
      reason: "Low urgency; review during daytime",
    },
    scores: {
      water_anomaly: 24,
      hydraulic: 18,
      complaint: 12,
      impact: 28,
      urgency: 16,
    },
    roles: {
      temporal: { status: "OK", pattern: "unusual_pattern", score: 24 },
      hydraulic: { status: "OK", sensor_reliability: 0.89, score: 18 },
      reports: { status: "OK", distinct_themes: 0, total_reports: 0, score: 12 },
    },
    evidence: [
      {
        code: "NIGHT_FLOW_VARIANCE",
        text: "Night flow 12.6 kL/h vs 11.9 kL/h median (+5.9%)",
        metric: "night_flow_kl_h",
        value: 12.6,
        baseline: 11.9,
        change_pct: 5.9,
        unit: "kL/h",
        source_ids: ["dma_metrics:DMA-MOT-002:2025-12-01"],
        observed_at: "2025-12-01T00:00:00Z",
      },
    ],
    alternatives_considered: [],
    caveats: [],
    human_decides: ["Confirm commercial shift schedule"],
    data_freshness: {
      metrics_observed_at: "2025-12-01T00:00:00Z",
      pressure_feed: "live",
      pressure_last_live_at: "2025-12-01T17:56:00Z",
    },
    rank_basis_as_of: "2025-12-01T17:56:00Z",
    fallback_used: false,
    policy_version: "fusion-v1",
    computed_at: SIM_CLOCK_UTC,
  },
  {
    dma_id: "DMA-WAR-006",
    dma_name: "Wari East",
    zone: "Zone 02 — Old Dhaka",
    case_id: "CASE-1006",
    rank: 8,
    priority_score: 11,
    confidence: 0.91,
    confidence_level: "high",
    confidence_reasons: ["All signals within 28-day normal band"],
    risk_type: "normal",
    review_required: false,
    recommended_action: "No action required",
    crew_suggestion: {
      crew_id: null,
      reason: "Operating within normal band",
    },
    scores: {
      water_anomaly: 8,
      hydraulic: 10,
      complaint: 5,
      impact: 15,
      urgency: 8,
    },
    roles: {
      temporal: { status: "OK", pattern: "normal", score: 8 },
      hydraulic: { status: "OK", sensor_reliability: 0.98, score: 10 },
      reports: { status: "OK", distinct_themes: 0, total_reports: 0, score: 5 },
    },
    evidence: [
      {
        code: "NORMAL_BAND",
        text: "Night flow 9.4 kL/h vs 9.3 kL/h median (+1.1%)",
        metric: "night_flow_kl_h",
        value: 9.4,
        baseline: 9.3,
        change_pct: 1.1,
        unit: "kL/h",
        source_ids: ["dma_metrics:DMA-WAR-006:2025-12-01"],
        observed_at: "2025-12-01T00:00:00Z",
      },
    ],
    alternatives_considered: [],
    caveats: [],
    human_decides: [],
    data_freshness: {
      metrics_observed_at: "2025-12-01T00:00:00Z",
      pressure_feed: "live",
      pressure_last_live_at: "2025-12-01T17:59:00Z",
    },
    rank_basis_as_of: "2025-12-01T17:59:00Z",
    fallback_used: false,
    policy_version: "fusion-v1",
    computed_at: SIM_CLOCK_UTC,
  },
];

export const MOCK_PRIORITIES: PrioritiesResponse = {
  items: MOCK_ASSESSMENTS,
  as_of: SIM_CLOCK_UTC,
  policy_version: "fusion-v1",
  fallback_used: false,
  total_dmas: MOCK_ASSESSMENTS.length,
};

export const MOCK_CASES: CaseRecord[] = MOCK_ASSESSMENTS.map((a, idx) => ({
  case_id: a.case_id ?? `CASE-${1000 + idx}`,
  dma_id: a.dma_id,
  dma_name: a.dma_name ?? a.dma_id,
  status: idx === 1 ? "assigned" : idx === 3 ? "acknowledged" : "open",
  owner: idx === 1 ? "CREW-N2" : idx === 3 ? "CREW-D3" : null,
  sent_to: idx === 1 ? "CREW-N2 (Mohammadpur Depot)" : idx === 3 ? "CREW-D3 (Mirpur Depot)" : null,
  next_step: a.recommended_action,
  created_at: "2025-12-01T12:00:00Z",
  updated_at: "2025-12-01T16:30:00Z",
  resolution_code: null,
  assessment: a,
  audit: [
    {
      id: `AUD-${idx}-1`,
      case_id: a.case_id ?? `CASE-${1000 + idx}`,
      actor: "Fusion Engine (fusion-v1)",
      role: "coordinator",
      from_status: "new",
      to_status: "open",
      action: "create",
      note: `Ranked #${a.rank} (${a.priority_score})`,
      timestamp: "2025-12-01T12:00:00Z",
    },
    ...(idx === 1
      ? [
          {
            id: `AUD-${idx}-2`,
            case_id: a.case_id ?? `CASE-${1000 + idx}`,
            actor: "Night Coordinator",
            role: "coordinator" as const,
            from_status: "open" as const,
            to_status: "assigned" as const,
            action: "assign" as const,
            note: "Assigned CREW-N2 for 01:00 Dhaka step-test",
            timestamp: "2025-12-01T16:30:00Z",
          },
        ]
      : []),
  ],
}));

export const DMA_COORDS: Record<string, { lat: number; lng: number }> = {
  "DMA-GUL-014": { lat: 23.7979, lng: 90.4143 },
  "DMA-MDP-007": { lat: 23.7662, lng: 90.3589 },
  "DMA-DHN-003": { lat: 23.7461, lng: 90.3742 },
  "DMA-MIR-011": { lat: 23.8069, lng: 90.3687 },
  "DMA-UTT-005": { lat: 23.8759, lng: 90.3965 },
  "DMA-BAN-009": { lat: 23.7937, lng: 90.4066 },
  "DMA-MOT-002": { lat: 23.733, lng: 90.4172 },
  "DMA-WAR-006": { lat: 23.7176, lng: 90.4184 },
};

export function getMockDmaDetail(dmaId: string): DmaDetailResponse {
  const assessment =
    MOCK_ASSESSMENTS.find((a) => a.dma_id === dmaId) ?? MOCK_ASSESSMENTS[0];
  const isGul = assessment.dma_id === "DMA-GUL-014";
  const isUtt = assessment.dma_id === "DMA-UTT-005";

  return {
    dma_id: assessment.dma_id,
    dma_name: assessment.dma_name ?? assessment.dma_id,
    zone: assessment.zone ?? "Dhaka WASA",
    coordinates: DMA_COORDS[assessment.dma_id] ?? { lat: 23.78, lng: 90.4 },
    assessment,
    night_flow_series: isGul
      ? generateNightFlowSeries(18.4, 1.1, [18.5, 18.7, 19.2, 20.1, 20.8, 21.2, 21.5])
      : generateNightFlowSeries(14.0, 0.9, [14.1, 14.3, 14.2, 14.5, 14.8, 15.1, 15.3]),
    apparent_loss_series: isGul
      ? generateLossSeries(35, [36, 38, 44, 53, 61, 68, 72], [])
      : generateLossSeries(28, [29, 27, 30, 31, 29, 32, isUtt ? 64 : 33], isUtt ? [27] : []),
    report_themes: isGul
      ? [
          {
            theme_id: "THM-01",
            label: "Water pooling near Road 94 culvert",
            member_count: 3,
            duplicates_collapsed: 2,
            channels: ["Citizen App", "Social"],
            needs_review: true,
            sample_ids: ["RPT-1001", "RPT-1002", "RPT-1003"],
          },
        ]
      : [
          {
            theme_id: "THM-02",
            label: "Low tap pressure on upper floors",
            member_count: assessment.roles.reports.total_reports ?? 1,
            duplicates_collapsed: 1,
            channels: ["Hotline", "Citizen App"],
            needs_review: assessment.review_required,
            sample_ids: ["RPT-1041"],
          },
        ],
    pressure_events: isGul
      ? [
          {
            event_id: "PE-4401",
            severity: "medium",
            pressure_kpa: 142,
            started_at: "2025-12-01T14:00:00Z",
            status: "open",
            summary: "Sustained pressure dip on Gulshan-2 ring feeder",
          },
        ]
      : [],
    work_orders: isGul
      ? [
          {
            wo_id: "WO-8831",
            category: "suspected_leak",
            status: "open",
            opened_at: "2025-11-18T09:00:00Z",
            sla_hours_left: 36,
            summary: "Acoustic sweep requested near Road 94",
          },
          {
            wo_id: "WO-8840",
            category: "illegal_connection_review",
            status: "in_progress",
            opened_at: "2025-11-28T11:00:00Z",
            sla_hours_left: 72,
            summary: "Routine service-line audit on Link 4",
          },
        ]
      : [],
  };
}

export const MOCK_SYSTEM_STATUS: SystemStatusResponse = {
  status: "degraded",
  sim_clock_utc: SIM_CLOCK_UTC,
  policy_version: "fusion-v1",
  fallback_used: false,
  degraded_dmas: ["DMA-GUL-014", "DMA-DHN-003"],
  roles: {
    temporal: {
      status: "OK",
      enabled: true,
      last_run_at: SIM_CLOCK_UTC,
      note: "28-day rolling median active",
    },
    hydraulic: {
      status: "DEGRADED",
      enabled: true,
      last_run_at: "2025-12-01T14:32:00Z",
      note: "1 stale feed (DMA-GUL-014), 1 offline (DMA-DHN-003)",
    },
    reports: {
      status: "OK",
      enabled: true,
      last_run_at: SIM_CLOCK_UTC,
      note: "Deduplication active",
    },
  },
  feeds: MOCK_ASSESSMENTS.map((a) => ({
    dma_id: a.dma_id,
    dma_name: a.dma_name ?? a.dma_id,
    flow_feed: "live",
    flow_last_live_at: "2025-12-01T17:59:00Z",
    pressure_feed: a.data_freshness.pressure_feed,
    pressure_last_live_at:
      a.data_freshness.pressure_last_live_at ?? "2025-12-01T17:59:00Z",
    reports_feed: "live",
    reports_last_live_at: "2025-12-01T17:55:00Z",
  })),
};

export const MOCK_REJECTS: RejectRow[] = [
  {
    id: "REJ-001",
    filename: "dma_metrics_batch_b.csv",
    row_number: 14,
    reason: "Negative night_flow_kl_h (-4.2) rejected by schema validator",
    raw_row: "DMA-GUL-014,2025-12-01,-4.2,18.4,72",
    rejected_at: "2025-12-01T17:45:00Z",
  },
  {
    id: "REJ-002",
    filename: "citizen_reports_b.json",
    row_number: 8,
    reason: "Missing dma_id and invalid ISO timestamp",
    raw_row: "{\"id\":\"RPT-998\",\"text\":\"Low pressure\",\"ts\":\"bad\"}",
    rejected_at: "2025-12-01T17:45:02Z",
  },
];
