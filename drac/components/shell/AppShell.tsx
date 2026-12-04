"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { Activity, ArrowDownToLine, CircleAlert, ClipboardList, Droplets, Gauge, Map, PanelLeftClose, PanelLeftOpen, Play, UsersRound, X } from "lucide-react";
import { useOperatorRole } from "@/components/Providers";
import { fetchSystemStatus } from "@/lib/api";
import { POLL_INTERVAL_MS, queryKeys } from "@/lib/queries";
import { formatConsoleTime, formatUtcTooltip } from "@/lib/time";
import { OPERATOR_ROLE_LABELS } from "@/lib/wording";
import type { OperatorRole } from "@/lib/types";

const nav = [
  { href: "/queue", label: "Overview", icon: Gauge },
  { href: "/map", label: "DMA Intelligence", icon: Map },
  { href: "/cases", label: "Investigations", icon: ClipboardList },
  { href: "/crews", label: "Crew & Work Orders", icon: UsersRound },
  { href: "/data", label: "Data & Sensors", icon: ArrowDownToLine },
  { href: "/replay", label: "Scenario Replay", icon: Play },
];

export function AppShell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const { role, setRole } = useOperatorRole();
  const [compact, setCompact] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const mobileToggle = useRef<HTMLButtonElement>(null);
  const drawerClose = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (drawer) drawerClose.current?.focus(); }, [drawer]);
  const closeNavigation = () => {
    setDrawer(false);
    requestAnimationFrame(() => mobileToggle.current?.focus());
  };
  const { data: status, isError } = useQuery({ queryKey: queryKeys.systemStatus, queryFn: fetchSystemStatus, refetchInterval: POLL_INTERVAL_MS });
  const active = nav.find(({ href }) => path === href || path.startsWith(href + "/")) ?? (path.startsWith("/dma/") ? nav[1] : undefined);
  const aiState = status?.intelligence_status;
  const aiLabel = isError ? "Unknown" : !aiState ? "Checking" : aiState === "stale" ? "Stale" : aiState === "unavailable" ? "Unavailable" : aiState === "manual_review" ? "Manual review" : aiState === "degraded" ? "Degraded" : "Connected";
  const notice = isError
    ? "Backend unavailable. Any data still visible is from the last successful request."
    : aiState === "stale"
      ? "Predictions are stale. Showing the last verified ranking."
      : aiState === "unavailable"
        ? "Intelligence is unavailable. No verified ranking is available."
        : aiState === "manual_review"
          ? "Intelligence requires manual verification. Review the available evidence before acting."
          : status?.degraded_dmas.length
            ? `Pressure data is late or missing for ${status.degraded_dmas.join(", ")}.`
            : null;

  return (
    <div className={`console ${compact ? "console-compact" : ""} ${drawer ? "console-drawer-open" : ""}`}>
      <a href="#main" className="skip-link">Skip to main content</a>
      {drawer && <button className="drawer-scrim" type="button" aria-label="Close navigation" onClick={closeNavigation} />}
      <aside className="console-rail" id="console-navigation" onKeyDown={(event) => { if (event.key === "Escape" && drawer) closeNavigation(); }}>
        <Link href="/queue" className="console-brand" onClick={() => setDrawer(false)}>
          <span className="brand-icon"><Droplets size={21} aria-hidden="true" /></span>
          <span className="rail-copy"><strong>Water Loss Command</strong><small>Dhaka utility operations</small></span>
        </Link>
        <button type="button" className="drawer-close" ref={drawerClose} onClick={closeNavigation} aria-label="Close navigation"><X size={19} /></button>
        <nav aria-label="Operations">
          {nav.map(({ href, label, icon: Icon }) => (
            <Link href={href} key={href} aria-current={active?.href === href ? "page" : undefined} aria-label={label} title={compact ? label : undefined} onClick={() => setDrawer(false)}>
              <Icon size={18} strokeWidth={1.8} aria-hidden="true" /><span className="rail-copy">{label}</span>
            </Link>
          ))}
        </nav>
        <div className="rail-status">
          <Link href="/system" aria-label={`AI service: ${aiLabel}. System health`} onClick={() => setDrawer(false)}><span className={`state-dot ${aiLabel === "Connected" ? "good" : "warn"}`} /><span className="rail-copy">AI service</span><b className="rail-copy">{aiLabel}</b></Link>
          <div><span className={`state-dot ${isError ? "bad" : status ? "good" : ""}`} /><span className="rail-copy">Backend</span><b className="rail-copy">{isError ? "Unavailable" : status ? "Connected" : "Checking"}</b></div>
          <div><Play size={12} aria-hidden="true" /><span className="rail-copy">Mode</span><b className="rail-copy">Organizer replay</b></div>
        </div>
      </aside>
      <div className="console-body" inert={drawer}>
        <header className="console-top">
          <div className="toolbar-title">
            <button className="icon-control nav-desktop" type="button" aria-label={compact ? "Expand sidebar" : "Collapse sidebar"} aria-expanded={!compact} onClick={() => setCompact(!compact)}>{compact ? <PanelLeftOpen size={19} /> : <PanelLeftClose size={19} />}</button>
            <button className="icon-control nav-mobile" ref={mobileToggle} type="button" aria-label="Open navigation" aria-expanded={drawer} aria-controls="console-navigation" onClick={() => setDrawer(true)}><PanelLeftOpen size={19} /></button>
            <strong>{active?.label ?? "System health"}</strong>
          </div>
          <div className="toolbar-context">
            <span className="mode-label"><Play size={13} aria-hidden="true" /> Replay</span>
            <span className="toolbar-datum" title={formatUtcTooltip(status?.sim_clock_utc)}><small>Replay clock</small><time dateTime={status?.sim_clock_utc}>{status ? formatConsoleTime(status.sim_clock_utc) : "Waiting for clock"}</time></span>
            <span className="toolbar-datum prediction-time" title={formatUtcTooltip(status?.last_prediction_at)}><small>Last prediction</small><time dateTime={status?.last_prediction_at ?? undefined}>{status?.last_prediction_at ? formatConsoleTime(status.last_prediction_at) : "Unavailable"}</time></span>
            <Link href="/system" className="toolbar-health" aria-label={`System health: ${isError ? "offline" : aiLabel}`} title={`System health: ${aiLabel}`}><Activity size={17} aria-hidden="true" /></Link>
            <select aria-label="Operator role" className="operator-select" value={role} onChange={(e) => setRole(e.target.value as OperatorRole)}>
              {Object.entries(OPERATOR_ROLE_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          </div>
        </header>
        <main id="main" className="console-main" tabIndex={-1}>
          {notice && <div className={`console-notice ${isError || aiState === "unavailable" ? "notice-error" : ""}`} role="status"><CircleAlert size={17} aria-hidden="true" /><span>{notice}</span><Link href="/system">System health</Link></div>}
          {children}
        </main>
      </div>
    </div>
  );
}
