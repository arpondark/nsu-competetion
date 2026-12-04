"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import Alert from "@mui/material/Alert";
import Tab from "@mui/material/Tab";
import Table from "@mui/material/Table";
import TableBody from "@mui/material/TableBody";
import TableCell from "@mui/material/TableCell";
import TableContainer from "@mui/material/TableContainer";
import TableHead from "@mui/material/TableHead";
import TableRow from "@mui/material/TableRow";
import Tabs from "@mui/material/Tabs";
import { fetchCases } from "@/lib/api";
import { POLL_INTERVAL_MS, queryKeys } from "@/lib/queries";
import { formatDhakaDateTime } from "@/lib/time";
import type { CaseRecord } from "@/lib/types";
import { CaseStatusBadge, ReviewRequiredTag, RiskTypeBadge } from "@/components/queue/QueueBadges";
import { Empty, PageHead, Panel, SkeletonRows } from "@/components/ui/primitives";

const FILTERS: { key: string; label: string; match: (c: CaseRecord) => boolean }[] = [
  { key: "active", label: "Active", match: (c) => c.status !== "closed" },
  { key: "unassigned", label: "Waiting for assignment", match: (c) => c.status === "open" },
  { key: "escalated", label: "Escalated", match: (c) => c.status === "escalated" },
  { key: "closed", label: "Closed", match: (c) => c.status === "closed" },
  { key: "all", label: "All", match: () => true },
];

export default function CasesPage() {
  const [filter, setFilter] = useState("active");
  const { data, isError } = useQuery({ queryKey: queryKeys.cases, queryFn: fetchCases, refetchInterval: POLL_INTERVAL_MS });

  const rows = (data ?? [])
    .filter(FILTERS.find((f) => f.key === filter)!.match)
    .sort((x, y) => (x.assessment.rank || 999) - (y.assessment.rank || 999));

  return (
    <div className="space-y-4">
      <PageHead title="Cases" note="Every case is owned by a person. Status changes are kept in the audit history." />
      {isError && <Alert severity="error">{data ? "Stale view: the last refresh failed." : "Couldn't load cases. Retrying every 10 s."}</Alert>}
      <Panel>
        <Tabs value={filter} onChange={(_, v) => setFilter(v)} variant="scrollable" sx={{ borderBottom: 1, borderColor: "divider" }}>
          {FILTERS.map((f) => (
            <Tab key={f.key} value={f.key} label={data ? `${f.label} (${data.filter(f.match).length})` : f.label} />
          ))}
        </Tabs>
        {!data ? (
          !isError && <SkeletonRows />
        ) : rows.length === 0 ? (
          <Empty>No cases in this view.</Empty>
        ) : (
          <TableContainer>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Case</TableCell>
                  <TableCell>Rank</TableCell>
                  <TableCell>Area</TableCell>
                  <TableCell>Status</TableCell>
                  <TableCell>Pattern</TableCell>
                  <TableCell>Owner / sent to</TableCell>
                  <TableCell>Next step</TableCell>
                  <TableCell>Updated</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((c) => (
                  <TableRow key={c.case_id} hover>
                    <TableCell sx={{ whiteSpace: "nowrap" }}>
                      <Link className="font-bold text-primary underline" href={`/cases/${encodeURIComponent(c.case_id)}`}>{c.case_id}</Link>
                      <div className="text-[12px] text-secondary">{c.wo_id}</div>
                    </TableCell>
                    <TableCell sx={{ fontWeight: 700 }}>{c.assessment.pending ? "–" : c.assessment.rank}</TableCell>
                    <TableCell>
                      <div className="font-bold">{c.dma_name}</div>
                      <div className="text-[12px] text-secondary">{c.dma_id}</div>
                    </TableCell>
                    <TableCell><CaseStatusBadge status={c.status} /></TableCell>
                    <TableCell>
                      <RiskTypeBadge riskType={c.assessment.risk_type} />
                      {c.assessment.review_required && <div className="mt-1"><ReviewRequiredTag required reasons={c.assessment.caveats} /></div>}
                    </TableCell>
                    <TableCell>
                      <div className="font-bold">{c.owner ?? "No owner yet"}</div>
                      <div className="text-[12px] text-secondary">{c.sent_to ? `Sent to ${c.sent_to}` : "Not sent"}</div>
                    </TableCell>
                    <TableCell sx={{ minWidth: 220 }}>{c.next_step}</TableCell>
                    <TableCell sx={{ whiteSpace: "nowrap" }}>{formatDhakaDateTime(c.updated_at)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </Panel>
    </div>
  );
}
