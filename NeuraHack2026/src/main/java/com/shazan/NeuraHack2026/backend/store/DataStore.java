package com.shazan.NeuraHack2026.backend.store;

import com.shazan.NeuraHack2026.backend.ingest.StoredMetric;
import com.shazan.NeuraHack2026.intelligence.data.RawData;
import com.shazan.NeuraHack2026.intelligence.data.Records.*;
import com.shazan.NeuraHack2026.intelligence.history.HistoryGenerator;

import java.util.*;

/**
 * In-memory working set of all clean source rows: samples, generated history and scenario / upload
 * rows on top. Every change is also written to PostgreSQL by the persistence layer; the engine reads
 * from here so a run never waits on the database. Thread-safe; readers get immutable copies.
 */
public class DataStore {

    public static final String SOURCE_SAMPLE = "sample";

    private final HistoryGenerator history;
    private final List<MetricRow> generatedBundle;

    private final Map<String, Dma> dmas = new TreeMap<>();
    private final Map<String, StoredMetric> metrics = new LinkedHashMap<>();
    private final List<MetricRow> synthetic = new ArrayList<>();
    private final Map<String, FlagOverlay> overlays = new LinkedHashMap<>();
    private final Map<String, SensorFeed> feeds = new LinkedHashMap<>();
    private final Map<String, PressureEvent> events = new LinkedHashMap<>();
    private final Map<String, CitizenReport> reports = new LinkedHashMap<>();
    private final Map<String, WorkOrder> workOrders = new LinkedHashMap<>();
    private final Map<String, CriticalSite> sites = new LinkedHashMap<>();
    private final Map<String, Crew> crews = new LinkedHashMap<>();
    private final Map<String, Landmark> landmarks = new LinkedHashMap<>();
    private final Map<String, String> boundaries = new HashMap<>();
    private final Map<String, String> systemFlags = new TreeMap<>();
    /** "table:key" -> source (sample | generated | scenario_x | upload). */
    private final Map<String, String> sources = new HashMap<>();

    public DataStore(HistoryGenerator history) {
        this.history = history;
        this.generatedBundle = List.of();
    }

    public DataStore(List<MetricRow> generatedBundle) {
        this.history = null;
        this.generatedBundle = List.copyOf(generatedBundle);
    }

    /** Empties everything (used by reset before the startup load runs again). */
    public synchronized void clear() {
        for (Map<?, ?> m : List.of(dmas, metrics, overlays, feeds, events, reports, workOrders, sites, crews, landmarks,
                boundaries, systemFlags, sources)) {
            m.clear();
        }
        synthetic.clear();
    }

    /** Regenerates the synthetic history from each DMA's first real row (seeded, so identical every time). */
    public synchronized int generateHistory() {
        synthetic.clear();
        if (history == null) {
            synthetic.addAll(generatedBundle.stream().filter(row -> dmas.containsKey(row.dmaId())).toList());
        } else {
            synthetic.addAll(history.generate(List.copyOf(dmas.values()),
                    metrics.values().stream().map(StoredMetric::row).toList()));
        }
        return synthetic.size();
    }

    // ------------------------------------------------------------------ writes (upsert on natural key)

    public synchronized void upsertDmas(Collection<Dma> rows, String source) {
        rows.forEach(d -> {
            dmas.put(d.dmaId(), d);
            sources.put("dma:" + d.dmaId(), source);
        });
    }

    public synchronized void upsertMetrics(Collection<StoredMetric> rows) {
        rows.forEach(m -> {
            String key = metricKey(m.row());
            if (!"holdout".equals(m.row().source())) {
                metrics.put(key, m);
            } else {
                metrics.putIfAbsent(key, m);
            }
        });
    }

    public synchronized void upsertFlagOverlays(Collection<FlagOverlay> rows, String source) {
        rows.forEach(o -> {
            String k = o.dmaId() + "|" + o.ts();
            overlays.put(k, o);
            sources.put("overlay:" + k, source);
        });
    }

    public synchronized void upsertSensorFeeds(Collection<SensorFeed> rows, String source) {
        rows.forEach(f -> {
            feeds.put(f.sensorId(), f);
            sources.put("feed:" + f.sensorId(), source);
        });
    }

    public synchronized void upsertPressureEvents(Collection<PressureEvent> rows, String source) {
        rows.forEach(e -> {
            events.put(e.eventId(), e);
            sources.put("event:" + e.eventId(), source);
        });
    }

    public synchronized void upsertReports(Collection<CitizenReport> rows, String source) {
        rows.forEach(r -> {
            reports.put(r.reportId(), r);
            sources.put("report:" + r.reportId(), source);
        });
    }

    public synchronized void upsertWorkOrders(Collection<WorkOrder> rows, String source) {
        rows.forEach(w -> {
            workOrders.put(w.woId(), w);
            sources.putIfAbsent("wo:" + w.woId(), source);
        });
    }

    public synchronized void upsertSites(Collection<CriticalSite> rows) {
        rows.forEach(s -> sites.put(s.siteId(), s));
    }

    public synchronized void upsertCrews(Collection<Crew> rows) {
        rows.forEach(c -> crews.put(c.crewId(), c));
    }

    public synchronized void upsertLandmarks(Collection<Landmark> rows) {
        rows.forEach(l -> landmarks.put(l.landmarkId(), l));
    }

    public synchronized void putBoundary(String dmaId, String geometryJson) {
        boundaries.put(dmaId, geometryJson);
    }

    public synchronized void putSystemFlag(String key, String value) {
        systemFlags.put(key, value);
    }

    private static String metricKey(MetricRow r) {
        return r.dmaId() + "|" + r.ts();
    }

    // ------------------------------------------------------------------ reads

    public synchronized boolean isLoaded() {
        return !dmas.isEmpty();
    }

    public synchronized Set<String> dmaIds() {
        return new LinkedHashSet<>(dmas.keySet());
    }

    public synchronized List<Dma> dmas() {
        return List.copyOf(dmas.values());
    }

    public synchronized Optional<WorkOrder> workOrder(String woId) {
        return Optional.ofNullable(workOrders.get(woId));
    }

    public synchronized List<WorkOrder> workOrders() {
        return List.copyOf(workOrders.values());
    }

    public synchronized List<SensorFeed> sensorFeeds() {
        return List.copyOf(feeds.values());
    }

    public synchronized List<FlagOverlay> flagOverlays() {
        return List.copyOf(overlays.values());
    }

    public synchronized List<PressureEvent> pressureEvents() {
        return List.copyOf(events.values());
    }

    public synchronized List<CitizenReport> reports() {
        return List.copyOf(reports.values());
    }

    public synchronized List<CriticalSite> sites() {
        return List.copyOf(sites.values());
    }

    public synchronized List<Crew> crews() {
        return List.copyOf(crews.values());
    }

    public synchronized Optional<Crew> crew(String crewId) {
        return Optional.ofNullable(crews.get(crewId));
    }

    public synchronized List<Landmark> landmarks() {
        return List.copyOf(landmarks.values());
    }

    public synchronized Map<String, String> boundaries() {
        return Map.copyOf(boundaries);
    }

    public synchronized Map<String, String> systemFlags() {
        return Map.copyOf(systemFlags);
    }

    public synchronized String source(String table, String key) {
        return sources.getOrDefault(table + ":" + key, SOURCE_SAMPLE);
    }

    /** Stored metric rows (real + scenario), with ground truth, plus the synthetic rows. */
    public synchronized List<StoredMetric> storedMetrics(boolean includeSynthetic) {
        List<StoredMetric> out = new ArrayList<>(metrics.values());
        if (includeSynthetic) {
            synthetic.stream().filter(row -> !metrics.containsKey(metricKey(row)))
                    .forEach(r -> out.add(new StoredMetric(r, null)));
        }
        out.sort(Comparator.comparing((StoredMetric m) -> m.row().dmaId()).thenComparing(m -> m.row().ts()));
        return out;
    }

    public synchronized List<MetricRow> metricRows(boolean includeSynthetic) {
        return storedMetrics(includeSynthetic).stream().map(StoredMetric::row).toList();
    }

    /** Immutable copy for the engine; ground-truth tags are not included. */
    public synchronized RawData raw() {
        List<MetricRow> all = new ArrayList<>(synthetic);
        metrics.values().forEach(m -> all.add(m.row()));
        return new RawData(List.copyOf(dmas.values()), all, List.copyOf(overlays.values()), List.copyOf(feeds.values()),
                List.copyOf(events.values()), List.copyOf(reports.values()), List.copyOf(workOrders.values()),
                List.copyOf(sites.values()), List.copyOf(crews.values()), List.copyOf(landmarks.values()));
    }

    public synchronized Map<String, Integer> counts() {
        Map<String, Integer> c = new LinkedHashMap<>();
        c.put("dmas", dmas.size());
        c.put("metric_rows", metrics.size());
        c.put("synthetic_rows", synthetic.size());
        c.put("flag_overlays", overlays.size());
        c.put("sensor_feeds", feeds.size());
        c.put("pressure_events", events.size());
        c.put("reports", reports.size());
        c.put("work_orders", workOrders.size());
        c.put("sites", sites.size());
        c.put("crews", crews.size());
        c.put("landmarks", landmarks.size());
        return c;
    }
}
