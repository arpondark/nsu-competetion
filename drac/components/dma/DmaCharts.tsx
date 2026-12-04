"use client";

import React from "react";
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { ApparentLossPoint, NightFlowPoint } from "@/lib/types";
import { Panel } from "@/components/ui/primitives";

interface CustomDotProps {
  cx?: number;
  cy?: number;
  payload?: NightFlowPoint;
}

function NightFlowDot({ cx, cy, payload }: CustomDotProps) {
  if (cx === undefined || cy === undefined || !payload) return null;
  const aboveBand = payload.night_flow_kl_h > payload.baseline_high_kl_h;
  const stroke = aboveBand ? "#8f4f0f" : "#1E6F86";
  const fill = payload.synthetic ? "#FFFFFF" : stroke;

  return (
    <circle
      cx={cx}
      cy={cy}
      r={payload.synthetic ? 3.5 : 4.5}
      fill={fill}
      stroke={stroke}
      strokeWidth={2}
    />
  );
}

export function NightFlowChart({ data }: { data: NightFlowPoint[] }) {
  return (
    <Panel className="min-w-0 space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[15px] font-bold text-[#26343B]">
            Night flow vs 28-day normal band
          </h2>
          <p className="text-[14px] text-[#4B5C65]">
            Hollow circles mark generated baseline history; solid points are
            observed telemetry.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-[13px] text-[#26343B]">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded-full border-2 border-[#1E6F86] bg-white inline-block" />
            generated baseline
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded-full bg-[#1E6F86] inline-block" />
            observed
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded-full bg-[#8f4f0f] inline-block" />
            above band
          </span>
        </div>
      </div>

      <div className="h-72 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart
            data={data}
            margin={{ top: 10, right: 16, left: 0, bottom: 0 }}
          >
            <CartesianGrid stroke="#E4EAE2" strokeDasharray="3 3" />
            <XAxis
              dataKey="date"
              tick={{ fontSize: 12, fill: "#4B5C65" }}
              tickFormatter={(v: string) => v.slice(5)}
              minTickGap={20}
            />
            <YAxis
              tick={{ fontSize: 12, fill: "#4B5C65" }}
              unit=" kL/h"
              width={64}
            />
            <Tooltip
              formatter={(value, name) => [
                `${value} kL/h`,
                name === "night_flow_kl_h" ? "Night flow" : String(name),
              ]}
              labelFormatter={(label) => `Date: ${label}`}
            />
            <Area
              type="monotone"
              dataKey="baseline_high_kl_h"
              stroke="none"
              fill="#D8E4E8"
              fillOpacity={0.55}
              name="Band upper"
            />
            <Area
              type="monotone"
              dataKey="baseline_low_kl_h"
              stroke="none"
              fill="#FFFFFF"
              fillOpacity={1}
              name="Band lower"
            />
            <Line
              type="monotone"
              dataKey="baseline_median_kl_h"
              stroke="#5C6F78"
              strokeDasharray="4 4"
              dot={false}
              name="28-day median"
            />
            <Line
              type="monotone"
              dataKey="night_flow_kl_h"
              stroke="#1E6F86"
              strokeWidth={2.5}
              dot={<NightFlowDot />}
              activeDot={{ r: 6 }}
              name="night_flow_kl_h"
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </Panel>
  );
}

export function LossChart({ data }: { data: ApparentLossPoint[] }) {
  const billingDates = data.filter((d) => d.billing_batch).map((d) => d.date);

  return (
    <Panel className="min-w-0 space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[15px] font-bold text-[#26343B]">
            Apparent loss per day
          </h2>
          <p className="text-[14px] text-[#4B5C65]">
            Amber bars mark days with a billing_batch reconciliation flag.
          </p>
        </div>
        <div className="flex items-center gap-4 text-[13px] text-[#26343B]">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded-sm bg-[#1E6F86] inline-block" />
            normal day
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded-sm bg-[#8f4f0f] inline-block" />
            billing_batch day
          </span>
        </div>
      </div>

      <div className="h-64 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={data}
            margin={{ top: 10, right: 16, left: 0, bottom: 0 }}
          >
            <CartesianGrid stroke="#E4EAE2" strokeDasharray="3 3" />
            <XAxis
              dataKey="date"
              tick={{ fontSize: 12, fill: "#4B5C65" }}
              tickFormatter={(v: string) => v.slice(5)}
              minTickGap={20}
            />
            <YAxis
              tick={{ fontSize: 12, fill: "#4B5C65" }}
              unit=" kL"
              width={56}
            />
            <Tooltip
              formatter={(value) => [`${value} kL/day`, "Apparent loss"]}
            />
            {billingDates.map((d) => (
              <ReferenceLine
                key={d}
                x={d}
                stroke="#8f4f0f"
                strokeDasharray="3 3"
              />
            ))}
            <Bar dataKey="apparent_loss_kl" radius={[3, 3, 0, 0]}>
              {data.map((entry) => (
                <Cell
                  key={entry.date}
                  fill={entry.billing_batch ? "#8f4f0f" : "#1E6F86"}
                />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </Panel>
  );
}
