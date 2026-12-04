"use client";

import React, { useState } from "react";
import MenuItem from "@mui/material/MenuItem";
import Table from "@mui/material/Table";
import TableBody from "@mui/material/TableBody";
import TableCell from "@mui/material/TableCell";
import TableContainer from "@mui/material/TableContainer";
import TableHead from "@mui/material/TableHead";
import TableRow from "@mui/material/TableRow";
import TextField from "@mui/material/TextField";
import ToggleButton from "@mui/material/ToggleButton";
import ToggleButtonGroup from "@mui/material/ToggleButtonGroup";
import type { CaseRecord, DmaAssessment } from "@/lib/types";
import { keyedItems } from "@/lib/listKeys";
import { formatRiskType } from "@/lib/wording";
import { criticalSites, formatCode, formatScore, slaHoursLeft } from "@/lib/assessment";
import { formatDhakaTimeOnly } from "@/lib/time";
import { CaseStatusBadge, ConfidenceMeter, FreshnessBadge, ReviewRequiredTag, RiskTypeBadge } from "@/components/queue/QueueBadges";
import { CrewSuggestion, FactorBreakdown } from "@/components/queue/FactorBreakdown";
import { Empty, Section } from "@/components/ui/primitives";

type View = "all" | "review" | "degraded";

export function QueueTable({
  items,
  cases,
  selectedId,
  onSelect,
}: {
  items: DmaAssessment[];
  cases: CaseRecord[];
  selectedId?: string;
  onSelect: (id: string) => void;
}) {
  const [view, setView] = useState<View>("all");
  const [risk, setRisk] = useState("all");

  const rows = items.filter((a) => {
    if (view === "review" && !a.review_required) return false;
    if (view === "degraded" && !["stale", "offline"].includes(a.data_freshness.pressure_feed)) return false;
    return risk === "all" || a.risk_type === risk;
  });

  return (
    <Section
      title="Investigate first"
      note="Operational priority uses the ranking factors. Role scores and confidence are shown separately."
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <ToggleButtonGroup size="small" exclusive value={view} onChange={(_, v) => v && setView(v)} aria-label="Queue view">
            <ToggleButton value="all" sx={{ py: 0.4, textTransform: "none" }}>All {items.length}</ToggleButton>
            <ToggleButton value="review" sx={{ py: 0.4, textTransform: "none" }}>Needs review</ToggleButton>
            <ToggleButton value="degraded" sx={{ py: 0.4, textTransform: "none" }}>Late or missing data</ToggleButton>
          </ToggleButtonGroup>
          <TextField select label="Pattern" value={risk} onChange={(e) => setRisk(e.target.value)} sx={{ width: 190 }} fullWidth={false}>
            <MenuItem value="all">All patterns</MenuItem>
            {[...new Set(items.map((a) => a.risk_type))].map((k) => (
              <MenuItem key={k} value={k}>{formatRiskType(k)}</MenuItem>
            ))}
          </TextField>
        </div>
      }
    >
      <TableContainer>
        <Table size="small" aria-label="Ranked investigation queue">
          <TableHead>
            <TableRow>
              <TableCell>#</TableCell>
              <TableCell>Area and pattern</TableCell>
              <TableCell>Priority and factors</TableCell>
              <TableCell>Confidence and data</TableCell>
              <TableCell>SLA, sites, case</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((a) => {
              const sla = slaHoursLeft(a);
              const sites = criticalSites(a);
              const c = cases.find((x) => x.dma_id === a.dma_id && x.status !== "closed");
              const selected = a.dma_id === selectedId;
              const python = a.python_assessment;
              const sources = python?.intelligence.source_assessments;
              return (
                <TableRow
                  key={a.dma_id}
                  hover
                  selected={selected}
                  tabIndex={0}
                  aria-selected={selected}
                  onClick={() => onSelect(a.dma_id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onSelect(a.dma_id);
                    }
                  }}
                  sx={{ cursor: "pointer" }}
                >
                  <TableCell sx={{ fontSize: 20, fontWeight: 700, borderLeft: selected ? "3px solid #1e6f86" : "3px solid transparent" }}>
                    {a.rank}
                  </TableCell>
                  <TableCell sx={{ minWidth: 160 }}>
                    <div className="font-bold">{a.dma_name ?? a.dma_id}</div>
                    <div className="mb-1 text-[12.5px] text-secondary">{a.dma_id}</div>
                    <div className="flex flex-wrap items-center gap-2">
                      <RiskTypeBadge riskType={a.risk_type} />
                      {a.historical && <span className="text-warning">Historical</span>}
                      {a.review_required && <ReviewRequiredTag required reasons={a.caveats} />}
                    </div>
                      {python && keyedItems(python.risk_patterns, (pattern) => [pattern.code, pattern.explanation]).map(({ item: pattern, key }) => (
                      <div key={key} className="text-[12px] capitalize" title={pattern.explanation}>{formatCode(pattern.code)}</div>
                    ))}
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap items-start gap-2">
                      <span className="text-[18px] font-bold">{formatScore(a.priority_score)}</span>
                      <FactorBreakdown assessment={a} />
                    </div>
                    {python && (
                      <div className="mt-1 space-y-1 text-[12px] text-secondary">
                        <div>Temporal {formatScore(a.roles.temporal.score)} · Hydraulic {formatScore(a.roles.hydraulic.score)} · Citizen {formatScore(sources?.citizen?.data_status === "no_reports" ? sources.citizen.original_score : a.roles.reports.score)}</div>
                        <div>Physical-loss suspicion {formatScore(python.physical_loss_score)} · Service concern {formatScore(python.service_concern_score)}</div>
                      </div>
                    )}
                  </TableCell>
                  <TableCell>
                    <ConfidenceMeter confidence={a.confidence} level={a.confidence_level} feedState={a.data_freshness.pressure_feed} reasons={a.confidence_reasons.map(formatCode)} />
                    <div className="mt-1">
                      <FreshnessBadge feedState={a.data_freshness.pressure_feed} lastLiveAt={a.data_freshness.pressure_last_live_at} />
                    </div>
                    {["stale", "offline"].includes(a.data_freshness.pressure_feed) && (
                      <div className="text-[12px] text-secondary">Rank uses data to {formatDhakaTimeOnly(a.rank_basis_as_of)}</div>
                    )}
                  </TableCell>
                  <TableCell sx={{ minWidth: 125 }}>
                    <div className={`text-[13px] font-bold ${sla && sla.hours <= 48 ? "text-error" : ""}`}>
                      {sla ? `${sla.hours} h SLA left` : python?.work_order_context.active_count
                        ? "SLA unavailable" : python?.work_order_context.availability === "unavailable"
                          ? "Work orders unavailable" : "No open work order"}
                    </div>
                    {sla && <div className="text-[12px] text-secondary">{sla.wo}</div>}
                    {sites.length > 0 && (
                      <div className="text-[12.5px]" title={sites.join(", ")}>
                        {sites.length} critical site{sites.length > 1 ? "s" : ""}
                      </div>
                    )}
                    <div className="mt-1.5">
                    {c ? (
                      <>
                        <CaseStatusBadge status={c.status} />
                        <div className="mt-1 text-[12.5px]">{c.owner ?? "No owner yet"}</div>
                      </>
                    ) : (
                      <span className="text-[13px] text-secondary">No open case</span>
                    )}
                    </div>
                    {python && (
                      <div className="mt-1.5">
                        <div className="text-[12.5px]">{a.recommended_action}</div>
                        <CrewSuggestion suggestion={a.crew_suggestion} assessment={a} />
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </TableContainer>
      {rows.length === 0 && <Empty>No areas match this view.</Empty>}
    </Section>
  );
}
