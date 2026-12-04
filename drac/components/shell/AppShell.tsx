"use client";

import React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import Alert from "@mui/material/Alert";
import MenuItem from "@mui/material/MenuItem";
import Select from "@mui/material/Select";
import Tab from "@mui/material/Tab";
import Tabs from "@mui/material/Tabs";
import WaterDrop from "@mui/icons-material/WaterDropOutlined";
import { fetchSystemStatus } from "@/lib/api";
import { POLL_INTERVAL_MS, queryKeys } from "@/lib/queries";
import { formatDhakaDateTime, formatUtcTooltip } from "@/lib/time";
import { ENGINE_ROLE_NAMES, ENGINE_ROLE_STATUS_LABELS, OPERATOR_ROLE_LABELS } from "@/lib/wording";
import type { EngineRoleName, OperatorRole, SystemStatusResponse } from "@/lib/types";
import { useOperatorRole } from "@/components/Providers";
import { InfoTooltip } from "@/components/ui/primitives";

const NAV = [
  { href: "/queue", label: "Dashboard" },
  { href: "/cases", label: "Cases" },
  { href: "/map", label: "Map" },
  { href: "/data", label: "Data & scenarios" },
  { href: "/system", label: "System health" },
];

const HOME: Record<OperatorRole, string> = { coordinator: "/queue", crew_lead: "/cases", nrw_analyst: "/data" };

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { role, setRole } = useOperatorRole();
  const { data: status, isError } = useQuery({
    queryKey: queryKeys.systemStatus,
    queryFn: fetchSystemStatus,
    refetchInterval: POLL_INTERVAL_MS,
  });

  const current = NAV.find((n) => pathname === n.href || pathname.startsWith(`${n.href}/`))?.href ?? false;

  return (
    <div className="flex min-h-screen flex-col">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-[2000] focus:bg-primary focus:px-3 focus:py-2 focus:text-primary-content">
        Skip to main content
      </a>

      <header className="bg-neutral text-neutral-content">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-1 px-4">
          <Link href="/" className="flex items-center gap-2 py-2.5">
            <WaterDrop fontSize="small" />
            <span className="font-bold">Water Loss Command</span>
          </Link>

          <nav aria-label="Console" className="min-w-0">
            <Tabs value={current} variant="scrollable" textColor="inherit" slotProps={{ indicator: { sx: { bgcolor: "#7fd0e6", height: 3 } } }}>
              {NAV.map((n) => (
                <Tab key={n.href} value={n.href} label={n.label} component={Link} href={n.href} sx={{ minWidth: 0, px: 1.5, py: 1.5 }} />
              ))}
            </Tabs>
          </nav>

          <div className="ml-auto flex items-center gap-4 py-1.5 text-[13px]">
            <InfoTooltip content={status ? `Simulated clock, ${formatUtcTooltip(status.sim_clock_utc)}` : "Waiting for the backend clock"}>
              <span tabIndex={0} className="font-bold">
                Sim time {status ? formatDhakaDateTime(status.sim_clock_utc) : "unknown"}
              </span>
            </InfoTooltip>
            <Select
              size="small"
              value={role}
              inputProps={{ "aria-label": "Operator role" }}
              onChange={(e) => {
                const next = e.target.value as OperatorRole;
                setRole(next);
                router.push(HOME[next]);
              }}
              sx={{ color: "inherit", fontSize: 13, ".MuiOutlinedInput-notchedOutline": { borderColor: "rgba(255,255,255,.35)" }, ".MuiSelect-icon": { color: "inherit" } }}
            >
              {(Object.keys(OPERATOR_ROLE_LABELS) as OperatorRole[]).map((k) => (
                <MenuItem key={k} value={k}>
                  {OPERATOR_ROLE_LABELS[k]}
                </MenuItem>
              ))}
            </Select>
          </div>
        </div>
      </header>

      <HealthStrip status={status} reachable={!isError} />

      {isError && (
        <Alert severity="error" square>
          Backend unreachable. {status ? "Showing the last data received, read-only." : "No data received yet."} Retrying every 10 s. Do not
          dispatch from this screen until it reconnects.
        </Alert>
      )}
      {!isError && status && (status.fallback_used || status.degraded_dmas.length > 0) && (
        <Alert severity="warning" square>
          <strong>Degraded mode.</strong>{" "}
          {status.degraded_dmas.length > 0 && `Pressure data is late or missing for ${status.degraded_dmas.join(", ")}; confidence is lowered there. `}
          {status.fallback_used && "The fallback ranker is active; every area needs manual review. "}
          <Link href="/system" className="font-bold underline">
            See system health
          </Link>
        </Alert>
      )}

      <main id="main" tabIndex={-1} className="mx-auto w-full max-w-[1680px] flex-1 p-4">
        {children}
      </main>

      <footer className="border-t border-base-300 px-4 py-2 text-[12.5px] text-secondary">
        Synthetic data. Findings are suspected loss that needs verification. The platform never dispatches crews, controls valves or changes billing.
      </footer>
    </div>
  );
}

function HealthItem({ ok, label, value }: { ok: boolean; label: string; value: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <span className={`status ${ok ? "status-success" : "status-warning"}`} aria-hidden="true" />
      <span className="text-secondary">{label}</span>
      <span className="font-bold">{value}</span>
    </span>
  );
}

function HealthStrip({ status, reachable }: { status?: SystemStatusResponse; reachable: boolean }) {
  const count = (s: string) => status?.feeds.filter((f) => f.pressure_feed === s).length ?? 0;
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-1 border-b border-base-300 bg-base-100 px-4 py-1.5 text-[13px]">
      <HealthItem ok={reachable && !!status} label="Backend" value={!reachable ? "unreachable" : status ? "connected" : "connecting"} />
      {status && (
        <>
          {(Object.keys(ENGINE_ROLE_NAMES) as EngineRoleName[]).map((k) => (
            <HealthItem key={k} ok={status.roles[k].status === "OK"} label={ENGINE_ROLE_NAMES[k]} value={ENGINE_ROLE_STATUS_LABELS[status.roles[k].status]} />
          ))}
          <HealthItem ok={!status.fallback_used} label="Fusion" value={status.fallback_used ? "fallback ranker" : "active"} />
          <HealthItem
            ok={count("stale") + count("offline") === 0}
            label="Pressure feeds"
            value={`${count("live")} live, ${count("stale")} stale, ${count("offline")} offline`}
          />
          <HealthItem ok={(status.ingest_status ?? "ok") === "ok"} label="Ingest" value={status.ingest_status ?? "ok"} />
          <span className="ml-auto text-secondary">Policy {status.policy_version}</span>
        </>
      )}
    </div>
  );
}
