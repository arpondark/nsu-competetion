"use client";

import React from "react";
import Table from "@mui/material/Table";
import TableBody from "@mui/material/TableBody";
import TableCell from "@mui/material/TableCell";
import TableContainer from "@mui/material/TableContainer";
import TableHead from "@mui/material/TableHead";
import TableRow from "@mui/material/TableRow";
import { CREWS, onShift } from "@/lib/crews";
import type { DmaAssessment } from "@/lib/types";
import { formatDhakaDateTime, formatDhakaTimeOnly } from "@/lib/time";
import { Section } from "@/components/ui/primitives";

export function CrewBoard({ now, items }: { now: string; items: DmaAssessment[] }) {
  return (
    <Section title="Crew limits" note={`Roster from Data_Pack crews.csv, checked at ${formatDhakaDateTime(now)}. Suggestions never assign anyone.`}>
      <TableContainer>
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>Crew</TableCell>
              <TableCell>Skill</TableCell>
              <TableCell>Shift (Dhaka)</TableCell>
              <TableCell>Now</TableCell>
              <TableCell>Suggested for</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {CREWS.map((c) => {
              const shift = onShift(c, now);
              const state = !shift ? "Off shift" : c.status === "available" ? "Available" : "Busy";
              const suggested = items.filter((a) => a.crew_suggestion?.crew_id === c.id).map((a) => a.dma_id);
              return (
                <TableRow key={c.id}>
                  <TableCell>
                    <strong>{c.id}</strong> <span className="text-secondary">{c.name}</span>
                  </TableCell>
                  <TableCell className="capitalize">{c.type.replace(/_/g, " ")}</TableCell>
                  <TableCell>
                    {formatDhakaTimeOnly(c.shiftStart)}–{formatDhakaTimeOnly(c.shiftEnd)}, max {c.maxJobs} jobs
                  </TableCell>
                  <TableCell className={state === "Available" ? "!font-bold !text-success" : ""}>{state}</TableCell>
                  <TableCell>{suggested.join(", ") || "none"}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </TableContainer>
    </Section>
  );
}
