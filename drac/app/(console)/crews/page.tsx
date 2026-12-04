"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight } from "lucide-react";
import { fetchCases, fetchSystemStatus } from "@/lib/api";
import { POLL_INTERVAL_MS, queryKeys } from "@/lib/queries";
import { humanize, number } from "@/lib/operations";
import { formatDhakaDateTime, formatDhakaTimeOnly } from "@/lib/time";
import { formatWorkOrderCategory } from "@/lib/wording";
import { useOperations } from "@/lib/useOperations";
import type { CrewAvailability } from "@/lib/types";

function crewState(crew: CrewAvailability) {
  if (!crew.on_shift) return "Off shift";
  if (crew.status === "busy") return "Busy";
  if (crew.remaining_capacity === 0) return "Capacity exhausted";
  if (crew.remaining_capacity == null || crew.status !== "available") return "Capacity unknown";
  return "Available";
}

export default function CrewsPage() {
  const { records, details } = useOperations();
  const status = useQuery({ queryKey: queryKeys.systemStatus, queryFn: fetchSystemStatus, refetchInterval: POLL_INTERVAL_MS });
  const cases = useQuery({ queryKey: queryKeys.cases, queryFn: fetchCases, refetchInterval: POLL_INTERVAL_MS });
  const orders = records.flatMap(detail => detail.work_orders.map(order => ({ order, area: detail }))).sort((a,b) => Number(a.order.status === "closed") - Number(b.order.status === "closed") || (a.order.sla_hours_left ?? Infinity) - (b.order.sla_hours_left ?? Infinity));
  const roster = status.data?.crews ?? [];
  return <div className="ops-stack">
    <div className="ops-heading"><div><h1>Crew & work orders</h1><p>Check shift capacity and active assignments before authorizing work.</p></div><Link href="/cases" className="ops-outline">Open investigations <ArrowRight size={14} /></Link></div>
    <section className="ops-panel"><div className="ops-section-head"><h2>Crew roster</h2><span>{formatDhakaDateTime(status.data?.sim_clock_utc)}</span></div>
      {roster.length ? <div className="ops-table-scroll" tabIndex={0} role="region" aria-label="Crew roster"><table className="ops-table"><thead><tr>{["Crew", "Capability", "Shift", "Availability", "Remaining capacity", "Current assignments"].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
        <tbody>{roster.map(crew => {
          const state = crewState(crew);
          const assigned = cases.data?.filter(row => row.assigned_crew_id === crew.crew_id && row.status !== "closed");
          return <tr key={crew.crew_id}><td><strong>{crew.crew_name}</strong><small>{crew.crew_id}</small></td><td>{humanize(crew.crew_type)}</td><td>{humanize(crew.shift)}{crew.shift_start && crew.shift_end && <small>{formatDhakaTimeOnly(crew.shift_start)}–{formatDhakaTimeOnly(crew.shift_end)} Dhaka</small>}</td><td><span className="ops-tag" data-tone={state === "Available" ? "good" : state === "Off shift" ? undefined : "warn"}>{state}</span></td><td>{crew.remaining_capacity == null ? "Unknown" : `${crew.remaining_capacity} jobs`}</td><td>{assigned?.length ? assigned.map(row => <Link key={row.case_id} className="ops-text-link mr-2" href={`/cases/${row.case_id}`}>{row.case_id}</Link>) : assigned ? "None in case register" : "Unavailable"}</td></tr>;
        })}</tbody></table></div> : <p className="ops-empty">{status.isPending ? "Loading crew roster…" : "No crew roster is available."}</p>}
    </section>
    <section className="ops-panel"><div className="ops-section-head"><h2>Work-order register</h2><span>{orders.filter(({order}) => order.status !== "closed").length} open or in progress</span></div>
      {orders.length ? <div className="ops-table-scroll" tabIndex={0} role="region" aria-label="Work orders"><table className="ops-table"><thead><tr>{["Work order", "District", "Type", "Status", "Owner", "SLA", "Investigation"].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead><tbody>
        {orders.map(({order,area}) => {
          const record = cases.data?.find(row => row.wo_id === order.wo_id);
          return <tr key={order.wo_id}><td><strong>{order.wo_id}</strong><small>{formatDhakaDateTime(order.opened_at)}</small></td><td>{area.dma_name}<small>{area.dma_id}</small></td><td>{formatWorkOrderCategory(order.category)}</td><td><span className="ops-tag" data-tone={order.status === "closed" ? "good" : "warn"}>{humanize(order.status)}</span></td><td>{order.owner ? humanize(order.owner) : "Unassigned"}</td><td>{order.status === "closed" ? "Closed" : order.sla_hours_left == null ? "Unknown" : `${number(order.sla_hours_left)} h left`}</td><td>{record ? <Link className="ops-text-link" href={`/cases/${record.case_id}`}>{record.case_id}</Link> : "—"}</td></tr>;
        })}
      </tbody></table></div> : <p className="ops-empty">{details.some(result => result.isPending) ? "Loading work orders…" : details.some(result => result.isError) ? "Work orders unavailable." : "No work orders returned."}</p>}
    </section>
  </div>;
}
