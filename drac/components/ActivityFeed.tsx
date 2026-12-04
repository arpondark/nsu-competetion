"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Activity, Pause, Play } from "lucide-react";
import { describeEvent, eventKind, fetchEvents, type EventKind, type PlatformEvent } from "@/lib/events";

const KIND_LABEL: Record<EventKind, string> = {
  ingest: "Ingest",
  reject: "Rejected",
  engine: "Engine",
  fusion: "Fusion",
  case: "Case",
  warn: "Warning",
};

const FILTERS: { id: "all" | EventKind; label: string }[] = [
  { id: "all", label: "All" },
  { id: "ingest", label: "Ingest" },
  { id: "reject", label: "Rejected rows" },
  { id: "fusion", label: "Fusion" },
  { id: "engine", label: "Engine" },
  { id: "case", label: "Cases & crews" },
  { id: "warn", label: "Warnings" },
];

function clock(iso: string) {
  const d = new Date(iso);
  return d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false })
    + "." + String(d.getMilliseconds()).padStart(3, "0");
}

/**
 * Live log of what the backend is doing. Shows events after `since` (a seq from fetchLatestEventSeq,
 * taken just before an action) or, without it, the latest events. Polls fast while `active`.
 */
export function ActivityFeed({
  since,
  active = false,
  title = "Live activity log",
  note = "Every ingest batch, rejected row, ranking run, fusion decision and case change, as it happens.",
  height = 380,
}: {
  since?: number;
  active?: boolean;
  title?: string;
  note?: string;
  height?: number;
}) {
  const [paused, setPaused] = useState(false);
  const [filter, setFilter] = useState<"all" | EventKind>("all");
  const listRef = useRef<HTMLOListElement>(null);
  const stickToBottom = useRef(true);
  // Accumulated log for this feed instance. Parents pass key={since}, so a new action gets a fresh feed.
  const acc = useRef<{ cursor: number; events: PlatformEvent[] }>({ cursor: since ?? -1, events: [] });

  const q = useQuery({
    queryKey: ["system", "events", since ?? "latest"],
    queryFn: async () => {
      const { cursor } = acc.current;
      const data = await fetchEvents(cursor < 0 ? 0 : cursor, cursor < 0 ? 150 : 500);
      if (data.events.length) {
        const seen = new Set(acc.current.events.map((e) => e.seq));
        acc.current = {
          cursor: data.events[data.events.length - 1].seq,
          events: [...acc.current.events, ...data.events.filter((e) => !seen.has(e.seq))].slice(-1500),
        };
      } else if (cursor < 0) {
        acc.current = { ...acc.current, cursor: data.latest_seq };
      }
      return acc.current.events;
    },
    refetchInterval: paused ? false : active ? 700 : 3000,
    enabled: !paused,
    gcTime: 0,
  });
  const events = useMemo(() => q.data ?? [], [q.data]);

  useEffect(() => {
    const el = listRef.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [events, filter]);

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const e of events) c[eventKind(e)] = (c[eventKind(e)] ?? 0) + 1;
    return c;
  }, [events]);
  const shown = filter === "all" ? events : events.filter((e) => eventKind(e) === filter);

  return (
    <section className="ops-panel activity-feed">
      <div className="ops-section-head">
        <div>
          <h2><Activity size={15} aria-hidden="true" /> {title}</h2>
          <p>{note}</p>
        </div>
        <div className="activity-tools">
          <span className={`activity-live ${active && !paused ? "is-live" : ""}`}>{paused ? "Paused" : active ? "Live" : "Watching"}</span>
          <button type="button" className="ops-outline" onClick={() => setPaused((p) => !p)} aria-pressed={paused}>
            {paused ? <Play size={13} /> : <Pause size={13} />}{paused ? "Resume" : "Pause"}
          </button>
        </div>
      </div>
      <div className="activity-filters" role="group" aria-label="Filter log">
        {FILTERS.map((x) => (
          <button key={x.id} type="button" aria-pressed={filter === x.id} onClick={() => setFilter(x.id)}>
            {x.label}{x.id !== "all" && counts[x.id] ? ` ${counts[x.id]}` : x.id === "all" ? ` ${events.length}` : ""}
          </button>
        ))}
      </div>
      {q.isError && <p className="console-notice notice-error" role="alert">Log feed unavailable: {q.error.message}. Retrying.</p>}
      <ol
        ref={listRef}
        className="activity-list"
        style={{ maxHeight: height }}
        aria-live="polite"
        onScroll={(e) => {
          const el = e.currentTarget;
          stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
      >
        {shown.length === 0 ? (
          <li className="activity-empty">{q.isPending ? "Connecting to the log…" : since != null ? "Waiting for events from this action…" : "No events yet."}</li>
        ) : (
          shown.map((e) => {
            const kind = eventKind(e);
            return (
              <li key={e.seq} data-kind={kind} title={`${e.event} · ${e.logger}\n${JSON.stringify(e.fields)}`}>
                <time dateTime={e.time}>{clock(e.time)}</time>
                <span className="activity-kind">{KIND_LABEL[kind]}</span>
                <span className="activity-text">{describeEvent(e)}</span>
              </li>
            );
          })
        )}
      </ol>
    </section>
  );
}
