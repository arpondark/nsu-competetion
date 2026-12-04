"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Droplets } from "lucide-react";
import {
  fetchDmaDetail,
  fetchPriorities,
  fetchSystemStatus,
  replayScenario,
} from "@/lib/api";
import { queryKeys } from "@/lib/queries";
import { PriorityRow } from "@/components/queue/PriorityRow";
import { Button } from "@/components/ui/primitives";
import { NightFlowHeroLine } from "@/components/landing/NightFlowHeroLine";

interface SnapshotJson {
  dma_id: string;
  latest_night_flow_kl_h: number;
  change_pct: number;
  points: {
    day: string;
    flow: number;
    bandLow: number;
    bandHigh: number;
    synthetic: boolean;
  }[];
}

export default function LandingPage() {
  const router = useRouter();
  const [snapshot, setSnapshot] = useState<SnapshotJson | null>(null);
  const [replayNote, setReplayNote] = useState<string | null>(null);

  const { data: priorities, isError: prioritiesOffline } = useQuery({
    queryKey: queryKeys.priorities,
    queryFn: fetchPriorities,
    retry: 0,
  });

  const { data: gulDetail } = useQuery({
    queryKey: queryKeys.dma("DMA-GUL-014"),
    queryFn: () => fetchDmaDetail("DMA-GUL-014"),
    retry: 0,
  });

  const { data: systemStatus } = useQuery({
    queryKey: queryKeys.systemStatus,
    queryFn: fetchSystemStatus,
    retry: 0,
  });

  useEffect(() => {
    fetch("/gul-014-snapshot.json")
      .then((r) => r.json())
      .then((d: SnapshotJson) => setSnapshot(d))
      .catch(() => {});
  }, []);

  const replayMutation = useMutation({
    mutationFn: () => replayScenario("B"),
    onSuccess: () => {
      router.push("/queue");
    },
    onError: () => {
      setReplayNote("Backend offline — open the control room to view the bundled snapshot.");
    },
  });

  const heroPoints = gulDetail?.night_flow_series?.length
    ? gulDetail.night_flow_series.slice(-14).map((p) => ({
        day: p.date.slice(5),
        flow: p.night_flow_kl_h,
        bandLow: p.baseline_low_kl_h,
        bandHigh: p.baseline_high_kl_h,
        synthetic: p.synthetic,
      }))
    : snapshot?.points ?? [];

  const liveFlow = gulDetail?.night_flow_series.at(-1);
  const latestFlow = liveFlow?.night_flow_kl_h ?? snapshot?.latest_night_flow_kl_h;
  const changePct = liveFlow
    ? gulDetail?.assessment.evidence.find((item) => item.metric === "night_flow_vs_median_pct")?.value
    : snapshot?.change_pct;
  const staleCount = systemStatus?.feeds.filter((f) => f.pressure_feed === "stale").length;
  const offlineCount = systemStatus?.feeds.filter((f) => f.pressure_feed === "offline").length;
  const liveQueue = priorities && !prioritiesOffline && priorities.assessment_status !== "unavailable";

  return (
    <div className="min-h-screen bg-[#EEF1EC] text-[#26343B]">
      <header className="max-w-[1160px] mx-auto px-6 py-5 flex items-center justify-between gap-4 border-b border-[#D4DCD6]">
        <div className="flex items-center gap-2.5">
          <Droplets className="h-5 w-5 text-[#1E6F86]" aria-hidden="true" />
          <span className="text-[18px] font-bold">Dhaka Water Loss Command</span>
        </div>
        <Link
          href="/queue"
          className="text-[15px] font-bold text-[#1E6F86] hover:underline underline-offset-4"
        >
          Open control room
        </Link>
      </header>

      <main className="max-w-[1160px] mx-auto px-6 py-10 space-y-12">
        <section className="space-y-8">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            <div className="lg:col-span-7 space-y-5">
              <h1 className="text-[40px] sm:text-[48px] font-bold leading-[1.12] tracking-[-0.025em] text-[#26343B]">
                One night crew. Eight areas. Send it where the evidence is.
              </h1>
              <p className="text-[18px] leading-[1.55] text-[#4B5C65] max-w-[60ch]">
                The platform reads night flow, pressure, work orders and citizen
                reports, and ranks areas with the evidence and doubt shown.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <Link
                  href="/queue"
                  className="inline-flex items-center justify-center rounded-md bg-[#1E6F86] px-5 py-2.5 text-[15px] font-bold text-white hover:bg-[#17586B]"
                >
                  Open control room
                </Link>
                <Button
                  variant="secondary"
                  disabled={replayMutation.isPending}
                  onClick={() => replayMutation.mutate()}
                >
                  Replay scenario B
                </Button>
              </div>

              {replayNote && (
                <p className="text-[14px] text-[#B8691A]">{replayNote}</p>
              )}
            </div>

            <div className="lg:col-span-5 bg-white border border-[#D4DCD6] rounded-lg p-4 space-y-2">
              <div className="flex items-center justify-between border-b border-[#E4EAE2] pb-2">
                <h2 className="text-[16px] font-bold text-[#26343B]">
                  Tonight&apos;s queue
                </h2>
                <span className="text-[13px] font-bold text-[#3F7D4E]">
                  {liveQueue ? priorities.engine_status === "degraded" ? "Degraded" : "Live" : "Unavailable"}
                </span>
              </div>

              {liveQueue ? (
                <div>
                  {priorities.items.slice(0, 3).map((item) => (
                    <PriorityRow
                      key={item.dma_id}
                      item={item}
                    />
                  ))}
                </div>
              ) : (
                <p className="py-4 text-[14px] text-[#4B5C65]">
                  Console offline. Start the stack with docker compose up.
                </p>
              )}
            </div>
          </div>

          {heroPoints.length > 0 && latestFlow != null && (
            <NightFlowHeroLine
              points={heroPoints}
              changePct={changePct ?? null}
              latestFlow={latestFlow}
            />
          )}
        </section>

        <section className="border-t border-[#D4DCD6] pt-8 space-y-4">
          <h2 className="text-[22px] font-bold text-[#26343B]">
            How a ranking is made
          </h2>
          <ol className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 text-[15px]">
            <li>
              <span className="font-bold text-[#1E6F86] tabular-nums">1 </span>
              <span className="font-bold text-[#26343B]">Ingest</span>
              <p className="text-[#4B5C65] mt-1">
                Validates night-flow, pressure, work order, and citizen report
                batches, logging any rejected rows.
              </p>
            </li>
            <li>
              <span className="font-bold text-[#1E6F86] tabular-nums">2 </span>
              <span className="font-bold text-[#26343B]">Four checks</span>
              <p className="text-[#4B5C65] mt-1">
                Scores temporal anomaly, hydraulic stress, area impact, and
                deduplicated citizen themes.
              </p>
            </li>
            <li>
              <span className="font-bold text-[#1E6F86] tabular-nums">3 </span>
              <span className="font-bold text-[#26343B]">Fusion weighs them</span>
              <p className="text-[#4B5C65] mt-1">
                Combines check scores with sensor freshness and lowers
                confidence when feeds go stale.
              </p>
            </li>
            <li>
              <span className="font-bold text-[#1E6F86] tabular-nums">4 </span>
              <span className="font-bold text-[#26343B]">People decide</span>
              <p className="text-[#4B5C65] mt-1">
                Operators review caveats and evidence before assigning a field
                crew.
              </p>
            </li>
          </ol>
        </section>

        <section className="border-t border-[#D4DCD6] pt-8 space-y-2 max-w-[70ch]">
          <h2 className="text-[22px] font-bold text-[#26343B]">
            What it will not do
          </h2>
          <p className="text-[16px] text-[#4B5C65]">
            It never sends a crew on its own. It never calls anything theft. It
            lowers its confidence when a sensor goes quiet.
          </p>
        </section>
      </main>

      <footer className="max-w-[1160px] mx-auto px-6 py-5 border-t border-[#D4DCD6] text-[14px] text-[#4B5C65] tabular-nums">
        {systemStatus ? `${systemStatus.feeds.length} pressure feeds reported (${staleCount} stale, ${offlineCount} offline) · ${systemStatus.policy_version ?? "Policy unavailable"}`
          : "System status unavailable"}
      </footer>
    </div>
  );
}
