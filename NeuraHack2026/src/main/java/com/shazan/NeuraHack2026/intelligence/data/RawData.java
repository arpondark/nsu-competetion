package com.shazan.NeuraHack2026.intelligence.data;

import com.shazan.NeuraHack2026.intelligence.data.Records.*;

import java.util.List;

/**
 * Everything currently loaded (baseline + replays + generated history), not yet filtered by time.
 * Immutable copy handed from the backend store to {@link SnapshotLoader}.
 */
public record RawData(List<Dma> dmas,
                      List<MetricRow> metrics,
                      List<FlagOverlay> flagOverlays,
                      List<SensorFeed> sensorFeeds,
                      List<PressureEvent> pressureEvents,
                      List<CitizenReport> reports,
                      List<WorkOrder> workOrders,
                      List<CriticalSite> sites,
                      List<Crew> crews,
                      List<Landmark> landmarks) {

    public RawData {
        dmas = List.copyOf(dmas);
        metrics = List.copyOf(metrics);
        flagOverlays = List.copyOf(flagOverlays);
        sensorFeeds = List.copyOf(sensorFeeds);
        pressureEvents = List.copyOf(pressureEvents);
        reports = List.copyOf(reports);
        workOrders = List.copyOf(workOrders);
        sites = List.copyOf(sites);
        crews = List.copyOf(crews);
        landmarks = List.copyOf(landmarks);
    }
}
