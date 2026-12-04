package com.shazan.NeuraHack2026.intelligence.data;

import com.shazan.NeuraHack2026.intelligence.data.Records.*;

import java.time.Instant;
import java.util.List;
import java.util.function.Supplier;

/**
 * Builds a {@link DataSnapshot} for a given simulated "now": only rows that existed at that time
 * are visible, and work-order closures later than now are not yet applied.
 */
public class SnapshotLoader {

    private final Supplier<RawData> source;

    public SnapshotLoader(Supplier<RawData> source) {
        this.source = source;
    }

    public DataSnapshot load(Instant now) {
        return build(source.get(), now);
    }

    public static DataSnapshot build(RawData raw, Instant now) {
        List<MetricRow> metrics = raw.metrics().stream().filter(m -> !m.ts().isAfter(now)).toList();
        List<FlagOverlay> overlays = raw.flagOverlays().stream().filter(o -> !o.ts().isAfter(now)).toList();
        List<PressureEvent> events = raw.pressureEvents().stream().filter(e -> !e.tsStart().isAfter(now)).toList();
        List<CitizenReport> reports = raw.reports().stream().filter(r -> !r.ts().isAfter(now)).toList();
        List<WorkOrder> workOrders = raw.workOrders().stream()
                .filter(w -> w.openedAt() == null || !w.openedAt().isAfter(now))
                .map(w -> asOf(w, now))
                .toList();
        return new DataSnapshot(now, raw.dmas(), metrics, overlays, raw.sensorFeeds(), events, reports,
                workOrders, raw.sites(), raw.crews(), raw.landmarks());
    }

    /** A closure recorded for a time after {@code now} has not happened yet. */
    private static WorkOrder asOf(WorkOrder w, Instant now) {
        if ("closed".equals(w.status()) && w.closedAt() != null && w.closedAt().isAfter(now)) {
            return new WorkOrder(w.woId(), w.dmaId(), w.openedAt(), w.type(), "open", w.priorityHint(),
                    w.slaHoursRemaining(), w.assigneeRole(), null, null, null);
        }
        return w;
    }
}
