"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { Button, Dialog, DialogActions, DialogContent, DialogTitle, TextField } from "@mui/material";
import { createCase, fetchCases } from "@/lib/api";
import { formatDhakaDateTime } from "@/lib/time";
import { actionLabel, humanize, number } from "@/lib/operations";
import { CASE_STATUS_LABELS } from "@/lib/wording";
import { SkeletonRows } from "@/components/ui/primitives";
import { useOperatorRole } from "@/components/Providers";
import { POLL_INTERVAL_MS, queryKeys } from "@/lib/queries";
import { useOperations } from "@/lib/useOperations";

export default function CasesPage() {
  const { role } = useOperatorRole();
  const router = useRouter();
  const client = useQueryClient();
  const { areas, records } = useOperations();
  const workOrders = new Map(records.flatMap(detail => detail.work_orders.map(order => [order.wo_id, order] as const)));
  const cases = useQuery({ queryKey: queryKeys.cases, queryFn: fetchCases, refetchInterval: POLL_INTERVAL_MS });
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("active");
  const [dma, setDma] = useState("");
  const [priority, setPriority] = useState("");
  const [open, setOpen] = useState(false);
  const [createDma, setCreateDma] = useState("");
  const [note, setNote] = useState("");
  const create = useMutation({
    mutationFn: () => createCase(createDma, note, role),
    onSuccess: async record => { await client.invalidateQueries({ queryKey: queryKeys.cases }); router.push(`/cases/${record.case_id}`); },
  });
  const rows = (cases.data ?? []).filter(row => {
    const score = row.assessment.priority_score;
    return `${row.case_id} ${row.dma_name} ${row.dma_id} ${row.wo_id ?? ""} ${row.owner ?? ""}`.toLowerCase().includes(search.toLowerCase())
      && (!dma || row.dma_id === dma)
      && (status === "all" || (status === "active" ? row.status !== "closed" : row.status === status))
      && (!priority || (priority === "high" ? score != null && score >= 70 : score == null));
  }).sort((a, b) => (a.assessment.pending ? Infinity : a.assessment.rank) - (b.assessment.pending ? Infinity : b.assessment.rank));

  return <div className="ops-stack">
    <div className="ops-heading"><div><h1>Investigations</h1><p>Review open investigations, assign work and record field outcomes.</p></div><button type="button" className="ops-primary" onClick={() => { setOpen(true); create.reset(); }}><Plus size={15} /> Create investigation</button></div>
    {cases.isError && <div className="console-notice" role="status">{cases.data ? "Refresh failed. Showing last received cases." : cases.error.message}</div>}
    <section className="ops-panel">
      <div className="ops-section-head"><h2>Case register</h2><span>{cases.data ? `${rows.length} of ${cases.data.length} cases` : "Loading cases"}</span></div>
      <div className="filter-row">
        <label>Search <input className="field-control" placeholder="Case, DMA or owner" value={search} onChange={event => setSearch(event.target.value)} /></label>
        <label>DMA <select className="field-control" value={dma} onChange={event => setDma(event.target.value)}><option value="">All districts</option>{areas.map(area => <option key={area.dma_id} value={area.dma_id}>{area.name}</option>)}</select></label>
        <label>Status <select className="field-control" value={status} onChange={event => setStatus(event.target.value)}><option value="active">Active cases</option><option value="all">All cases</option>{Object.entries(CASE_STATUS_LABELS).map(([key,label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        <label>Priority <select className="field-control" value={priority} onChange={event => setPriority(event.target.value)}><option value="">Any priority</option><option value="high">High · 70+</option><option value="unknown">Unavailable</option></select></label>
      </div>
      {cases.isPending ? <SkeletonRows /> : !rows.length ? <p className="ops-empty">{cases.isError ? "Cases unavailable." : "No investigations match these filters."}</p> : <div tabIndex={0} role="region" aria-label="Case register" className="ops-table-scroll"><table className="ops-table"><thead><tr>{["Case", "District", "Rank / Priority", "Status", "Recommended action", "Owner / Crew", "Work-order SLA", "Last update"].map(title => <th scope="col" key={title}>{title}</th>)}</tr></thead><tbody>
        {rows.map(row => {
          const wo = row.wo_id ? workOrders.get(row.wo_id) : undefined;
          return <tr key={row.case_id}><td><Link href={`/cases/${row.case_id}`} className="ops-text-link">{row.case_id}</Link><small>{row.wo_id}</small></td><td><strong>{row.dma_name}</strong><small>{row.dma_id}</small></td><td>{row.assessment.pending ? "—" : row.assessment.rank} / {number(row.assessment.priority_score)}</td><td><span className="ops-tag" data-tone={row.status === "closed" ? "good" : row.status === "escalated" ? "bad" : undefined}>{CASE_STATUS_LABELS[row.status]}</span></td><td>{row.assessment.pending ? "Unavailable" : actionLabel(row.assessment.recommended_action)}</td><td>{row.owner ? humanize(row.owner) : "Unassigned"}{row.assigned_crew_id && <small>{row.assigned_crew_id}</small>}</td><td>{wo?.sla_hours_left == null || wo.status === "closed" ? "—" : `${number(wo.sla_hours_left)} h left`}</td><td>{formatDhakaDateTime(row.updated_at)}</td></tr>;
        })}
      </tbody></table></div>}
    </section>
    <Dialog open={open} onClose={() => !create.isPending && setOpen(false)} maxWidth="sm" fullWidth>
      <form onSubmit={event => { event.preventDefault(); if (createDma && note.trim()) create.mutate(); }}>
        <DialogTitle>Create investigation</DialogTitle>
        <DialogContent className="model-content">
          <label className="grid gap-1">District<select required className="field-control" value={createDma} onChange={event => setCreateDma(event.target.value)}><option value="">Select district</option>{areas.map(area => <option value={area.dma_id} key={area.dma_id}>{area.name} · {area.dma_id}</option>)}</select></label>
          <TextField label="Operator note" multiline minRows={3} required value={note} onChange={event => setNote(event.target.value)} />
          {create.isError && <p role="alert" className="text-error">{create.error.message}</p>}
        </DialogContent>
        <DialogActions><Button onClick={() => setOpen(false)} disabled={create.isPending}>Cancel</Button><Button type="submit" variant="contained" disabled={!createDma || !note.trim() || create.isPending}>Confirm investigation</Button></DialogActions>
      </form>
    </Dialog>
  </div>;
}
