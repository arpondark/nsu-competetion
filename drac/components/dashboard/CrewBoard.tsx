"use client";

import React from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import Table from "@mui/material/Table";
import TableBody from "@mui/material/TableBody";
import TableCell from "@mui/material/TableCell";
import TableContainer from "@mui/material/TableContainer";
import TableHead from "@mui/material/TableHead";
import TableRow from "@mui/material/TableRow";
import { fetchCrews } from "@/lib/api";
import { CREW_STATE_LABEL, crewTypeLabel, type CrewState } from "@/lib/crews";
import { POLL_INTERVAL_MS, queryKeys } from "@/lib/queries";
import type { DmaAssessment } from "@/lib/types";
import { formatDhakaTimeOnly } from "@/lib/time";
import { InfoTooltip, Section, SkeletonRows } from "@/components/ui/primitives";

const TONE: Record<CrewState, string> = {
  available: "badge-success",
  busy: "badge-warning",
  off_shift: "badge-ghost",
};

export function CrewBoard({ items }: { items: DmaAssessment[] }) {
  const crewsQ = useQuery({ queryKey: queryKeys.crews, queryFn: fetchCrews, refetchInterval: POLL_INTERVAL_MS });

  return (
    <Section
      title="Crews"
      note="Live. A crew is busy while it holds its maximum number of open cases, and is free again as soon as a case is closed or escalated."
    >
      {!crewsQ.data ? (
        <div className="px-4 py-3">
          {crewsQ.isError ? <span className="text-error">Couldn&apos;t load crews: {crewsQ.error.message}</span> : <SkeletonRows rows={4} />}
        </div>
      ) : (
        <TableContainer>
          <Table size="small" aria-label="Crew availability">
            <TableHead>
              <TableRow>
                <TableCell>Crew</TableCell>
                <TableCell>Skill</TableCell>
                <TableCell>Shift (Dhaka)</TableCell>
                <TableCell>Status</TableCell>
                <TableCell>Job slots</TableCell>
                <TableCell>Working on</TableCell>
                <TableCell>Suggested next</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {crewsQ.data.crews.map((c) => {
                const suggested = items.filter((a) => a.crew_suggestion?.crew_id === c.crew_id).map((a) => a.dma_id);
                return (
                  <TableRow key={c.crew_id}>
                    <TableCell>
                      <div className="font-bold">{c.crew_id}</div>
                      <div className="text-[12.5px] text-secondary">{c.crew_name}</div>
                    </TableCell>
                    <TableCell className="capitalize">{crewTypeLabel(c.crew_type)}</TableCell>
                    <TableCell className="whitespace-nowrap">
                      {formatDhakaTimeOnly(c.shift_start)}–{formatDhakaTimeOnly(c.shift_end)}
                    </TableCell>
                    <TableCell>
                      <InfoTooltip content={c.reason}>
                        <span tabIndex={0} className={`badge badge-sm badge-outline whitespace-nowrap font-bold ${TONE[c.status]}`}>
                          {CREW_STATE_LABEL[c.status]}
                        </span>
                      </InfoTooltip>
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2" aria-label={`${c.active_jobs} of ${c.max_jobs} job slots used`}>
                        <div className="flex gap-0.5">
                          {Array.from({ length: c.max_jobs }, (_, i) => (
                            <span
                              key={i}
                              className={`inline-block h-2.5 w-4 rounded-sm ${i < c.active_jobs ? "bg-warning" : "bg-base-300"}`}
                            />
                          ))}
                        </div>
                        <span className="whitespace-nowrap text-[12.5px] text-secondary">
                          {c.active_jobs}/{c.max_jobs} used
                        </span>
                      </div>
                    </TableCell>
                    <TableCell>
                      {c.jobs.length === 0 ? (
                        <span className="text-secondary">nothing</span>
                      ) : (
                        <div className="flex flex-col">
                          {c.jobs.map((j) => (
                            <Link key={j.case_id} href={`/cases/${j.case_id}`} className="link link-primary text-[13px]">
                              {j.case_id} · {j.dma_id.replace("DMA-", "")}
                            </Link>
                          ))}
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="text-[13px]">{suggested.join(", ") || <span className="text-secondary">none</span>}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </Section>
  );
}
