package com.shazan.NeuraHack2026.intelligence.data;

import com.shazan.NeuraHack2026.intelligence.data.Records.*;

import java.time.Instant;
import java.util.*;
import java.util.stream.Collectors;

/**
 * Read-only view of the data as it was known at {@link #now()}. One snapshot per run; every
 * module reads from it and nothing writes to it.
 */
public final class DataSnapshot {

    private final Instant now;
    private final List<Dma> dmas;
    private final Map<String, Dma> dmaById;
    private final Map<String, List<MetricRow>> metricsByDma;
    private final Map<String, List<FlagOverlay>> overlaysByDma;
    private final Map<String, SensorFeed> feedByDma;
    private final Map<String, List<PressureEvent>> eventsByDma;
    private final List<CitizenReport> reports;
    private final Map<String, List<WorkOrder>> workOrdersByDma;
    private final Map<String, List<CriticalSite>> sitesByDma;
    private final List<Crew> crews;
    private final List<Landmark> landmarks;

    public DataSnapshot(Instant now, List<Dma> dmas, List<MetricRow> metrics, List<FlagOverlay> overlays,
                        List<SensorFeed> feeds, List<PressureEvent> events, List<CitizenReport> reports,
                        List<WorkOrder> workOrders, List<CriticalSite> sites, List<Crew> crews,
                        List<Landmark> landmarks) {
        this.now = now;
        this.dmas = List.copyOf(dmas);
        this.dmaById = this.dmas.stream().collect(Collectors.toMap(Dma::dmaId, d -> d, (a, b) -> a, LinkedHashMap::new));
        this.metricsByDma = group(metrics.stream()
                .sorted(Comparator.comparing(MetricRow::ts)).toList(), MetricRow::dmaId);
        this.overlaysByDma = group(overlays.stream()
                .sorted(Comparator.comparing(FlagOverlay::ts)).toList(), FlagOverlay::dmaId);
        Map<String, SensorFeed> f = new HashMap<>();
        feeds.forEach(s -> f.put(s.dmaId(), s)); // later entries win
        this.feedByDma = Map.copyOf(f);
        this.eventsByDma = group(events, PressureEvent::dmaId);
        this.reports = reports.stream().sorted(Comparator.comparing(CitizenReport::ts)
                .thenComparing(CitizenReport::reportId)).toList();
        this.workOrdersByDma = group(workOrders, WorkOrder::dmaId);
        this.sitesByDma = group(sites, CriticalSite::dmaId);
        this.crews = List.copyOf(crews);
        this.landmarks = List.copyOf(landmarks);
    }

    private static <T> Map<String, List<T>> group(List<T> items, java.util.function.Function<T, String> key) {
        Map<String, List<T>> m = new HashMap<>();
        for (T t : items) {
            m.computeIfAbsent(key.apply(t), k -> new ArrayList<>()).add(t);
        }
        m.replaceAll((k, v) -> List.copyOf(v));
        return Map.copyOf(m);
    }

    public Instant now() {
        return now;
    }

    public List<Dma> dmas() {
        return dmas;
    }

    public Optional<Dma> dma(String dmaId) {
        return Optional.ofNullable(dmaById.get(dmaId));
    }

    public boolean knowsDma(String dmaId) {
        return dmaId != null && dmaById.containsKey(dmaId);
    }

    /** Metric rows with ts at or before now, sorted by time. */
    public List<MetricRow> metrics(String dmaId) {
        return metricsByDma.getOrDefault(dmaId, List.of());
    }

    public List<FlagOverlay> flagOverlays(String dmaId) {
        return overlaysByDma.getOrDefault(dmaId, List.of());
    }

    /** Explicit feed status (Scenario C file), if any. */
    public Optional<SensorFeed> sensorFeed(String dmaId) {
        return Optional.ofNullable(feedByDma.get(dmaId));
    }

    public List<PressureEvent> pressureEvents(String dmaId) {
        return eventsByDma.getOrDefault(dmaId, List.of());
    }

    public List<CitizenReport> reports() {
        return reports;
    }

    public List<WorkOrder> workOrders(String dmaId) {
        return workOrdersByDma.getOrDefault(dmaId, List.of());
    }

    public List<CriticalSite> sites(String dmaId) {
        return sitesByDma.getOrDefault(dmaId, List.of());
    }

    public List<Crew> crews() {
        return crews;
    }

    public List<Landmark> landmarks() {
        return landmarks;
    }

    public int maxPopulation() {
        return dmas.stream().map(Dma::populationEst).filter(Objects::nonNull).mapToInt(Integer::intValue).max().orElse(0);
    }
}
