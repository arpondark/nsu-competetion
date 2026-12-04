"use client";

import React from "react";
import MuiButton from "@mui/material/Button";
import Skeleton from "@mui/material/Skeleton";
import Tooltip from "@mui/material/Tooltip";

export function Button({
  variant = "primary",
  children,
  ...props
}: Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "color"> & {
  variant?: "primary" | "secondary" | "danger";
}) {
  return (
    <MuiButton
      {...props}
      type={props.type ?? "button"}
      variant={variant === "secondary" ? "outlined" : "contained"}
      color={variant === "danger" ? "error" : "primary"}
    >
      {children}
    </MuiButton>
  );
}

/** A flat bordered block. */
export function Panel({ className = "", children, ...rest }: React.HTMLAttributes<HTMLElement>) {
  return (
    <section {...rest} className={`rounded-box border border-base-300 bg-base-100 ${className}`}>
      {children}
    </section>
  );
}

/** A panel with a titled header row; the body is flush so tables can sit edge to edge. */
export function Section({
  title,
  note,
  actions,
  children,
  className = "",
}: {
  title: React.ReactNode;
  note?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <Panel className={`min-w-0 ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-base-300 px-4 py-2.5">
        <div className="min-w-0">
          <h2 className="text-[16px] font-semibold">{title}</h2>
          {note && <p className="text-[13px] text-secondary">{note}</p>}
        </div>
        {actions}
      </div>
      {children}
    </Panel>
  );
}

export function PageHead({ title, note, actions }: { title: React.ReactNode; note?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-[27px] font-semibold tracking-tight leading-tight">{title}</h1>
        {note && <p className="text-[14px] text-secondary">{note}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <div className="px-4 py-6 text-[14px] text-secondary">{children}</div>;
}

export function InfoTooltip({ content, children }: { content: React.ReactNode; children: React.ReactElement }) {
  return (
    <Tooltip title={content} arrow>
      {children}
    </Tooltip>
  );
}

export function SkeletonRows({ rows = 5 }: { rows?: number }) {
  return (
    <div className="space-y-2 p-4" aria-busy="true" aria-label="Loading data">
      {Array.from({ length: rows }).map((_, i) => (
        <Skeleton key={i} variant="rounded" height={36} />
      ))}
    </div>
  );
}
