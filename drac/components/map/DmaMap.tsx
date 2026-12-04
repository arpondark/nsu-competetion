"use client";

import React, { useSyncExternalStore } from "react";
import dynamic from "next/dynamic";
import { LEGEND, type MapViewProps } from "./mapModel";

const Loading = () => (
  <div className="h-full w-full animate-pulse bg-[#E4EAE2] motion-reduce:animate-none" aria-hidden="true" />
);

// Leaflet touches `window`, so the map renders on the client only.
const OsmDmaMap = dynamic(() => import("./OsmDmaMap"), { ssr: false, loading: Loading });

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

export function useReducedMotion(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const mq = window.matchMedia(REDUCED_MOTION);
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    },
    () => window.matchMedia(REDUCED_MOTION).matches,
    () => false
  );
}

export function MapLegend() {
  return (
    <ul
      aria-label="Map legend"
      className="flex flex-wrap gap-x-4 gap-y-1.5 rounded-md bg-white/95 px-3 py-2 text-[13px] text-[#26343B] shadow-sm"
    >
      {LEGEND.map((t) => (
        <li key={t.label} className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="inline-block h-3 w-3 rounded-full border-2 border-white"
            style={{ background: t.fill, boxShadow: `0 0 0 1px ${t.color}` }}
          />
          {t.label}
        </li>
      ))}
      <li className="inline-flex items-center gap-1.5 text-[#4B5C65]">Number = queue rank</li>
    </ul>
  );
}

/** OpenStreetMap (via Leaflet): no API key or account needed. */
export function DmaMap(props: MapViewProps) {
  return <OsmDmaMap {...props} />;
}
