"use client";

import React from "react";
import Table from "@mui/material/Table";
import TableBody from "@mui/material/TableBody";
import TableCell from "@mui/material/TableCell";
import TableContainer from "@mui/material/TableContainer";
import TableHead from "@mui/material/TableHead";
import TableRow from "@mui/material/TableRow";
import type { DmaAssessment, EvidenceEntry } from "@/lib/types";
import { formatDhakaDateTime, formatUtcTooltip } from "@/lib/time";
import { FACTORS } from "@/components/queue/FactorBreakdown";
import { Empty, Section } from "@/components/ui/primitives";

export function EvidenceList({ evidence }: { evidence: EvidenceEntry[] }) {
  return (
    <Section title="Evidence" note="Every number used in this rank, with its source record.">
      {evidence.length === 0 ? (
        <Empty>No evidence recorded for this area.</Empty>
      ) : (
        <TableContainer>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Finding</TableCell>
                <TableCell align="right">Observed</TableCell>
                <TableCell align="right">Baseline</TableCell>
                <TableCell>Source</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {evidence.map((e, i) => (
                <TableRow key={`${e.code}-${i}`}>
                  <TableCell>
                    {e.text}
                    {e.observed_at && (
                      <div className="text-[12px] text-secondary" title={formatUtcTooltip(e.observed_at)}>
                        {formatDhakaDateTime(e.observed_at)}
                      </div>
                    )}
                  </TableCell>
                  <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                    {e.value == null ? "" : `${e.value} ${e.unit ?? ""}`}
                    {e.change_pct != null && <div className="text-[12px] font-bold">{e.change_pct > 0 ? "+" : ""}{e.change_pct}%</div>}
                  </TableCell>
                  <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                    {e.baseline == null ? "" : `${e.baseline} ${e.unit ?? ""}`}
                  </TableCell>
                  <TableCell sx={{ fontSize: 12, color: "text.secondary", maxWidth: 200, overflowWrap: "anywhere" }}>
                    {e.source_ids.join(", ")}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </Section>
  );
}

export function ScoreBreakdown({ a }: { a: DmaAssessment }) {
  return (
    <Section title="Ranking factors" actions={<span className="font-bold">Priority {Math.round(a.priority_score)} / 100</span>}>
      <div className="space-y-2 px-4 py-3">
        {FACTORS.map((f) => {
          const v = a.scores[f.key];
          return (
            <div key={f.key} className="grid grid-cols-[130px_1fr_64px] items-center gap-2 text-[13.5px]">
              <span>
                {f.label} <span className="text-secondary">{f.weight}%</span>
              </span>
              <div className="h-2 rounded-sm bg-base-200">
                {v != null && <div className="h-2 rounded-sm" style={{ width: `${Math.min(100, v)}%`, background: f.color }} />}
              </div>
              <span className="text-right font-bold">{v == null ? "no data" : Math.round(v)}</span>
            </div>
          );
        })}
      </div>
    </Section>
  );
}

function Bullets({ title, items, empty }: { title: string; items: string[]; empty: string }) {
  return (
    <Section title={title}>
      {items.length ? (
        <ul className="list-disc space-y-1 py-3 pl-9 pr-4 text-[14px]">
          {items.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      ) : (
        <Empty>{empty}</Empty>
      )}
    </Section>
  );
}

export function JudgementPanels({ a }: { a: DmaAssessment }) {
  return (
    <>
      <Bullets title="Caveats" items={a.caveats} empty="None reported." />
      <Bullets title="Left for people to decide" items={a.human_decides} empty="Whether any field action is needed." />
      <Bullets
        title="Alternatives considered"
        items={a.alternatives_considered.map(
          (x) => `${x.type.replace(/_/g, " ")}: ${x.supported ? `supported, ${x.supported}` : `ruled out, ${x.ruled_out}`}`
        )}
        empty="No competing explanation recorded."
      />
    </>
  );
}
