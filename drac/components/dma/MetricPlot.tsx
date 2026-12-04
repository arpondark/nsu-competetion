"use client";

import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { DmaDetailResponse } from "@/lib/types";
import { formatDhakaDateTime, formatPlotDate, formatUtcTooltip } from "@/lib/time";
import { number } from "@/lib/operations";

const configs = {
  night: { title: "Minimum night flow", unit: "kL/h", series: [{ key: "reading", color: "#08796f", name: "Night flow" }, { key: "baseline", color: "#64748b", name: "Prior 28-reading median", dash: "5 4" }] },
  balance: { title: "Apparent water-balance discrepancy", unit: "kL", series: [{ key: "reading", color: "#08796f", name: "Inflow minus metered use" }, { key: "baseline", color: "#64748b", name: "Prior 28-reading median", dash: "5 4" }] },
  volume: { title: "Inflow and metered consumption", unit: "kL", series: [{ key: "inflow", color: "#08796f", name: "Inflow" }, { key: "consumption", color: "#2563eb", name: "Metered consumption" }] },
} as const;

export function MetricPlot({ detail, kind = "night", compact = false }: { detail: DmaDetailResponse; kind?: keyof typeof configs; compact?: boolean }) {
  const chart = configs[kind];
  const baseline = new Map((kind === "night" ? detail.night_flow_series.map(p => [p.date, p.baseline_median_kl_h] as const) : detail.apparent_loss_series.map(p => [p.date, p.baseline_kl] as const)));
  const points = (detail.metrics ?? []).map(row => ({
    time: row.ts, synthetic: row.is_synthetic,
    reading: kind === "night" ? row.nf : row.apparent_loss,
    baseline: baseline.get(row.ts.slice(0, 10)) ?? null,
    inflow: row.inflow, consumption: row.consumption,
  }));
  return <section className="ops-panel" aria-label={chart.title}>
    <div className="ops-section-head"><h2>{chart.title}</h2><span>{chart.unit}</span></div>
    {points.length ? <>
      <div className={compact ? "metric-plot compact-plot" : "metric-plot"}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={points} margin={{ top: 14, left: 1, right: 20, bottom: 4 }}>
            <CartesianGrid stroke="#e2e8f0" vertical={false} />
            <XAxis dataKey="time" tickFormatter={formatPlotDate} tick={{ fontSize: 11, fill: "#536579" }} tickLine={false} minTickGap={28} />
            <YAxis width={50} tick={{ fontSize: 11, fill: "#536579" }} tickFormatter={number} tickLine={false} />
            <Tooltip filterNull labelFormatter={(label, payload) => {
              const timestamp = String(label);
              return `${formatDhakaDateTime(timestamp)} · ${formatUtcTooltip(timestamp)} · ${payload[0]?.payload.synthetic ? "Synthetic baseline" : "Organizer / ingested observation"}`;
            }} formatter={(value, name) => [`${typeof value === "number" ? number(value) : value} ${chart.unit}`, String(name)]} />
            <Legend wrapperStyle={{ fontSize: 11 }} />
            {chart.series.map((trace) => <Line key={trace.key} name={trace.name} dataKey={trace.key} stroke={trace.color} strokeWidth={2} strokeDasharray={"dash" in trace ? trace.dash : undefined} isAnimationActive={false} connectNulls={false}
              dot={trace.key === "baseline" ? false : ({ cx, cy, payload, index }) => cx == null || cy == null ? <g key={index} /> : <circle key={index} cx={cx} cy={cy} r={payload.synthetic ? 2 : 3.4} fill={payload.synthetic ? "white" : trace.color} stroke={trace.color} strokeWidth={1.25} />} />)}
          </LineChart>
        </ResponsiveContainer>
      </div>
      <p className="plot-caption">Hollow points are generated history. Solid points are original or ingested observations.</p>
    </> : <div className="ops-empty">No readings are available for this metric.</div>}
  </section>;
}
