"use client";

import React from "react";

interface HeroPoint {
  day: string;
  flow: number;
  bandLow: number;
  bandHigh: number;
  synthetic: boolean;
}

export function NightFlowHeroLine({
  points,
  changePct,
  latestFlow,
}: {
  points: HeroPoint[];
  changePct: number | null;
  latestFlow: number;
}) {
  const width = 1040;
  const height = 160;
  const padX = 24;
  const padY = 22;

  const minY = 15;
  const maxY = 23;

  const toX = (idx: number) =>
    padX + (idx / Math.max(1, points.length - 1)) * (width - padX * 2);
  const toY = (val: number) =>
    height - padY - ((val - minY) / (maxY - minY)) * (height - padY * 2);

  const bandTop = points
    .map((p, i) => `${i === 0 ? "M" : "L"} ${toX(i).toFixed(1)} ${toY(p.bandHigh).toFixed(1)}`)
    .join(" ");
  const bandBottom = [...points]
    .reverse()
    .map((p, i) => {
      const origIdx = points.length - 1 - i;
      return `L ${toX(origIdx).toFixed(1)} ${toY(p.bandLow).toFixed(1)}`;
    })
    .join(" ");
  const bandPath = `${bandTop} ${bandBottom} Z`;

  // Split normal segment vs rising segment (above bandHigh 19.5)
  const splitIdx = points.findIndex((p) => p.flow > p.bandHigh);
  const normalEnd = splitIdx > 0 ? splitIdx : points.length - 1;

  const normalPath = points
    .slice(0, normalEnd + 1)
    .map((p, i) => `${i === 0 ? "M" : "L"} ${toX(i).toFixed(1)} ${toY(p.flow).toFixed(1)}`)
    .join(" ");

  const risingPath =
    splitIdx > 0
      ? points
          .slice(splitIdx - 1)
          .map(
            (p, i) =>
              `${i === 0 ? "M" : "L"} ${toX(splitIdx - 1 + i).toFixed(1)} ${toY(p.flow).toFixed(1)}`
          )
          .join(" ")
      : "";

  const lastX = toX(points.length - 1);
  const lastY = toY(points[points.length - 1]?.flow ?? latestFlow);

  return (
    <div className="w-full pt-4">
      <style>{`
        @keyframes drawNightFlow {
          from { stroke-dashoffset: 1200; }
          to { stroke-dashoffset: 0; }
        }
        .night-flow-animate {
          stroke-dasharray: 1200;
          stroke-dashoffset: 0;
          animation: drawNightFlow 1.2s cubic-bezier(0.16, 1, 0.3, 1) forwards;
        }
        @media (prefers-reduced-motion: reduce) {
          .night-flow-animate {
            animation: none !important;
            stroke-dasharray: none !important;
          }
        }
      `}</style>

      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-2 text-[14px]">
        <span className="font-bold text-[#26343B]">
          DMA-GUL-014 night flow vs 28-day normal band
        </span>
        <span className="font-bold text-[#B8691A] tabular-nums">
          {latestFlow} kL/h{changePct != null ? ` · ${changePct > 0 ? "+" : ""}${Math.round(changePct)}% from baseline` : ""}
        </span>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`DMA-GUL-014 night flow ${latestFlow} kL/h${changePct != null ? `, ${Math.round(changePct)}% from baseline` : ""}`}
        className="w-full h-auto border-y border-[#D4DCD6] bg-[#F7F9F6]"
      >
        <path d={bandPath} fill="#DCE6E9" opacity={0.8} />
        <line
          x1={padX}
          y1={toY(18.4)}
          x2={width - padX}
          y2={toY(18.4)}
          stroke="#5C6F78"
          strokeWidth={1.5}
          strokeDasharray="5 5"
        />
        <path
          d={normalPath}
          fill="none"
          stroke="#1E6F86"
          strokeWidth={3}
          strokeLinecap="round"
          strokeLinejoin="round"
          className="night-flow-animate"
        />
        {risingPath && (
          <path
            d={risingPath}
            fill="none"
            stroke="#B8691A"
            strokeWidth={3.5}
            strokeLinecap="round"
            strokeLinejoin="round"
            className="night-flow-animate"
          />
        )}
        <circle cx={lastX} cy={lastY} r={5.5} fill="#B8691A" stroke="#FFFFFF" strokeWidth={2} />
      </svg>

      <div className="flex flex-wrap items-center justify-between gap-2 mt-2 text-[13px] text-[#4B5C65]">
        <span>28-day normal band (17.3–19.5 kL/h)</span>
        <span>Night flow rising out of its band</span>
      </div>
    </div>
  );
}
