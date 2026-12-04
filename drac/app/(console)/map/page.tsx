"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useQueries, useQuery } from "@tanstack/react-query";
import { fetchDmaDetail, fetchDmas, fetchPriorities } from "@/lib/api";
import { POLL_INTERVAL_MS, queryKeys } from "@/lib/queries";
import { DMA_COORDS } from "@/lib/mocks";
import { formatDhakaDateTime } from "@/lib/time";
import { Panel } from "@/components/ui/primitives";
import {
  ConfidenceMeter,
  FreshnessBadge,
  ReviewRequiredTag,
  RiskTypeBadge,
} from "@/components/queue/QueueBadges";
import { CrewSuggestion } from "@/components/queue/FactorBreakdown";
import { DmaMap, MapLegend, useReducedMotion } from "@/components/map/DmaMap";
import { toneFor, type MapArea } from "@/components/map/mapModel";

export default function MapPage() {
  const reduceMotion = useReducedMotion();

  const prioritiesQ = useQuery({
    queryKey: queryKeys.priorities,
    queryFn: fetchPriorities,
    refetchInterval: POLL_INTERVAL_MS,
  });
  const dmasQ = useQuery({
    queryKey: ["dmas"],
    queryFn: fetchDmas,
    staleTime: Infinity,
    retry: 1,
  });

  // Boundaries live on the DMA detail payload; fetch them only for areas that have one.
  const withBoundary = useMemo(
    () => [...(dmasQ.data?.values() ?? [])].filter((d) => d.has_boundary).map((d) => d.dma_id),
    [dmasQ.data]
  );
  const detailQs = useQueries({
    queries: withBoundary.map((id) => ({
      queryKey: queryKeys.dma(id),
      queryFn: () => fetchDmaDetail(id),
      staleTime: 60_000,
    })),
  });

  const unreachable = prioritiesQ.isError || dmasQ.isError;
  const priorities = prioritiesQ.data;

  const boundaryKey = detailQs.map((q) => (q.data?.boundary ? 1 : 0)).join("");
  const areas: MapArea[] = useMemo(() => {
    const byDma = new Map(priorities?.items.map((a) => [a.dma_id, a]) ?? []);
    const boundaries = new Map(
      detailQs.filter((q) => q.data).map((q) => [q.data!.dma_id, q.data!.boundary ?? null])
    );
    if (dmasQ.data?.size) {
      return [...dmasQ.data.values()].map((d) => ({
        dma_id: d.dma_id,
        name: d.name,
        zone: d.zone_code,
        lat: d.lat,
        lng: d.lng,
        boundary: boundaries.get(d.dma_id) ?? null,
        assessment: byDma.get(d.dma_id),
      }));
    }
    // Area list not loaded yet: place ranked areas at their known centroids.
    return (priorities?.items ?? [])
      .filter((a) => DMA_COORDS[a.dma_id])
      .map((a) => ({
        dma_id: a.dma_id,
        name: a.dma_name ?? a.dma_id,
        zone: a.zone ?? "",
        ...DMA_COORDS[a.dma_id],
        boundary: null,
        assessment: a,
      }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [priorities, dmasQ.data, boundaryKey]);

  const ranked = useMemo(
    () =>
      [...areas].sort(
        (a, b) => (a.assessment?.rank || Infinity) - (b.assessment?.rank || Infinity)
      ),
    [areas]
  );

  const [pickedId, setSelectedId] = useState<string | null>(null);
  // Until the operator picks one, the top-ranked area is selected.
  const selectedId = pickedId ?? ranked[0]?.dma_id ?? null;
  const selected = areas.find((a) => a.dma_id === selectedId);

  const loading = areas.length === 0 && (prioritiesQ.isLoading || dmasQ.isLoading);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[22px] font-bold leading-tight">Area map</h1>
          <p className="mt-1 max-w-[65ch] text-[16px] text-[#4B5C65]">
            Where tonight&apos;s ranked areas are. Select an area on the map or in the list to see
            why it ranks where it does.
          </p>
        </div>
      </div>

      {unreachable && (
        <div
          role="status"
          className="rounded-md border border-[#B8691A] bg-[#F6EBDF] px-4 py-2.5 text-[14px] text-[#26343B]"
        >
          Couldn&apos;t reach the backend. Anything shown is the last data received. Retrying every 10 s.
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
        <Panel className="relative h-[min(72vh,680px)] min-h-[440px] overflow-hidden p-0">
          {loading ? (
            <div className="h-full w-full animate-pulse bg-[#E4EAE2] motion-reduce:animate-none" />
          ) : (
            <DmaMap
              areas={areas}
              selectedId={selectedId}
              onSelect={setSelectedId}
              reduceMotion={reduceMotion}
            />
          )}
          <div className="pointer-events-none absolute bottom-3 left-3 right-3 z-[500] flex">
            <div className="pointer-events-auto">
              <MapLegend />
            </div>
          </div>
        </Panel>

        <div className="space-y-5">
          {selected && <SelectedArea area={selected} />}
          <AreaList areas={ranked} selectedId={selectedId} onSelect={setSelectedId} />
        </div>
      </div>

      {priorities && (
        <p className="text-[13px] text-[#4B5C65] tabular-nums">
          Ranking as of {formatDhakaDateTime(priorities.as_of)} Dhaka · policy {priorities.policy_version}
        </p>
      )}
    </div>
  );
}

function SelectedArea({ area }: { area: MapArea }) {
  const a = area.assessment;
  return (
    <Panel className="space-y-4 p-5" aria-live="polite">
      <div className="space-y-0.5">
        <div className="text-[14px] font-bold text-[#1E6F86] tabular-nums">
          {a && !a.pending ? `Rank ${a.rank} · priority ${a.priority_score}` : "Not ranked yet"}
        </div>
        <h2 className="text-[20px] font-bold text-[#26343B]">{area.name}</h2>
        <p className="text-[14px] text-[#4B5C65]">
          {area.dma_id}
          {area.zone ? ` · zone ${area.zone}` : ""}
        </p>
      </div>

      {a ? (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <RiskTypeBadge riskType={a.risk_type} />
            <ReviewRequiredTag required={a.review_required} reasons={a.caveats} />
            <FreshnessBadge
              feedState={a.data_freshness.pressure_feed}
              lastLiveAt={a.data_freshness.pressure_last_live_at}
            />
          </div>
          <ConfidenceMeter
            confidence={a.confidence}
            level={a.confidence_level}
            feedState={a.data_freshness.pressure_feed}
            reasons={a.confidence_reasons}
          />
          <div className="space-y-1 text-[14px]">
            <div className="font-bold text-[#26343B]">Recommended next step</div>
            <p className="text-[#26343B]">{a.recommended_action}</p>
            <CrewSuggestion suggestion={a.crew_suggestion} />
          </div>
          {a.evidence.length > 0 && (
            <ul className="space-y-1.5 border-t border-[#E4EAE2] pt-3 text-[14px] text-[#26343B]">
              {a.evidence.slice(0, 3).map((e) => (
                <li key={e.code} className="leading-snug">
                  {e.text}
                </li>
              ))}
            </ul>
          )}
        </>
      ) : (
        <p className="text-[14px] text-[#4B5C65]">This area is not in the current ranking.</p>
      )}

      <div className="flex flex-wrap gap-3 pt-1">
        {a?.case_id && (
          <Link
            href={`/cases/${encodeURIComponent(a.case_id)}`}
            className="inline-flex items-center rounded-md bg-[#1E6F86] px-4 py-2 text-[14px] font-bold text-white hover:bg-[#17586B] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E6F86]"
          >
            Open case {a.case_id}
          </Link>
        )}
        <Link
          href={`/dma/${encodeURIComponent(area.dma_id)}`}
          className="inline-flex items-center rounded-md border border-[#BAC5BE] bg-white px-4 py-2 text-[14px] font-bold text-[#26343B] hover:bg-[#F7F9F6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E6F86]"
        >
          Area detail
        </Link>
      </div>
    </Panel>
  );
}

function AreaList({
  areas,
  selectedId,
  onSelect,
}: {
  areas: MapArea[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  if (areas.length === 0) {
    return (
      <Panel className="p-5 text-[14px] text-[#4B5C65]">
        No areas yet. Replay a scenario from Data to load the network.
      </Panel>
    );
  }
  return (
    <Panel className="p-2">
      <h2 className="px-3 pb-1 pt-2 text-[16px] font-bold text-[#26343B]">All areas by rank</h2>
      <ol className="max-h-[320px] overflow-y-auto">
        {areas.map((area) => {
          const tone = toneFor(area.assessment);
          const active = area.dma_id === selectedId;
          return (
            <li key={area.dma_id}>
              <button
                type="button"
                aria-current={active ? "true" : undefined}
                onClick={() => onSelect(area.dma_id)}
                className={`flex w-full items-center gap-3 rounded-md px-3 py-2 text-left text-[14px] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#1E6F86] ${
                  active ? "bg-[#E6F1F5]" : "hover:bg-[#F7F9F6]"
                }`}
              >
                <span
                  aria-hidden="true"
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[12px] font-bold text-white tabular-nums"
                  style={{ background: tone.fill }}
                >
                  {area.assessment && !area.assessment.pending ? area.assessment.rank : "–"}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-bold text-[#26343B]">{area.name}</span>
                  <span className="block text-[13px] text-[#4B5C65]">
                    {area.dma_id} · {tone.label}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </Panel>
  );
}
