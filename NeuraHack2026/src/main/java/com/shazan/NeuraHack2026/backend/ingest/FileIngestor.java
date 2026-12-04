package com.shazan.NeuraHack2026.backend.ingest;

import com.shazan.NeuraHack2026.backend.store.DataStore;
import com.shazan.NeuraHack2026.intelligence.data.Records.FlagOverlay;
import com.shazan.NeuraHack2026.intelligence.data.Records.SensorFeed;
import com.shazan.NeuraHack2026.intelligence.data.Records.WorkOrder;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.*;

/**
 * One ingest pipeline for every file and every source (startup samples, scenario replay, upload):
 * detect the entity, parse + validate (rejects with reason codes), then upsert valid rows into the
 * store on their natural key, so replaying the same file twice changes nothing.
 */
public class FileIngestor {

    public static final String DMA_MASTER = "dma_master";
    public static final String DMA_METRICS = "dma_metrics";
    public static final String HOLDOUT = "holdout_injection";
    public static final String CITIZEN_REPORTS = "citizen_reports";
    public static final String WORK_ORDERS = "work_orders";
    public static final String PRESSURE_EVENTS = "pressure_events";
    public static final String CRITICAL_SITES = "critical_sites";
    public static final String CREWS = "crews";
    public static final String LANDMARKS = "landmark_gazetteer";
    public static final String FEED_STATUS = "pressure_feed_status";
    public static final String WORK_ORDER_UPDATE = "work_order_update";
    public static final String BOUNDARIES = "dma_boundaries";
    public static final String UNKNOWN = "unknown";

    /** A work-order change made by an update file, for the audit history. */
    public record WorkOrderChange(String woId, String dmaId, String fromStatus, String toStatus, Instant closedAt,
                                  String resolutionCode, String notes) {
    }

    public record FileResult(String fileName, String entity, String source, int accepted, int rejected,
                             List<IngestReject> rejects, List<WorkOrderChange> workOrderChanges,
                             Map<String, Object> notes) {
    }

    private static final JsonMapper JSON = JsonMapper.builder().build();
    private final DataPackReader reader = new DataPackReader();

    /** Entity from the file name, else from the CSV header / JSON keys. */
    public static String detectEntity(String fileName, byte[] content) {
        String name = fileName == null ? "" : fileName.toLowerCase(Locale.ROOT).replace('\\', '/');
        name = name.substring(name.lastIndexOf('/') + 1);
        boolean csv = name.endsWith(".csv");
        boolean json = name.endsWith(".json") || name.endsWith(".geojson");
        if (!csv && !json) {
            return UNKNOWN;
        }
        String base = name.substring(0, name.lastIndexOf('.'));
        if (base.startsWith("dma_metrics") || base.equals("invalid_ingest")) return DMA_METRICS;
        if (base.startsWith("holdout")) return HOLDOUT;
        if (base.startsWith("citizen_reports")) return CITIZEN_REPORTS;
        for (String e : List.of(DMA_MASTER, WORK_ORDER_UPDATE, WORK_ORDERS, PRESSURE_EVENTS, CRITICAL_SITES, CREWS,
                LANDMARKS, FEED_STATUS, BOUNDARIES)) {
            if (base.equals(e)) {
                return e;
            }
        }
        String head = new String(content, 0, Math.min(content.length, 4096), StandardCharsets.UTF_8);
        if (csv) {
            String header = head.lines().findFirst().orElse("");
            Set<String> cols = new HashSet<>(Arrays.asList(header.replace("﻿", "").split(",")));
            if (cols.contains("metered_consumption_kl")) return DMA_METRICS;
            if (cols.contains("notes_for_team_validation")) return HOLDOUT;
            if (cols.contains("report_id")) return CITIZEN_REPORTS;
            if (cols.contains("wo_id")) return WORK_ORDERS;
            if (cols.contains("event_id")) return PRESSURE_EVENTS;
            if (cols.contains("site_id")) return CRITICAL_SITES;
            if (cols.contains("crew_id")) return CREWS;
            if (cols.contains("landmark_id")) return LANDMARKS;
            if (cols.contains("centroid_lat")) return DMA_MASTER;
            return UNKNOWN;
        }
        if (head.contains("\"sensors\"")) return FEED_STATUS;
        if (head.contains("\"FeatureCollection\"")) return BOUNDARIES;
        if (head.contains("\"wo_id\"")) return WORK_ORDER_UPDATE;
        return UNKNOWN;
    }

    public FileResult ingest(String fileName, String entity, byte[] content, String source, DataStore store) {
        return ingest(fileName, entity, content, source, store, null);
    }

    public FileResult ingest(String fileName, String entity, byte[] content, String source, DataStore store,
                             Instant appliedAt) {
        Set<String> ids = store.dmaIds();
        List<WorkOrderChange> changes = new ArrayList<>();
        Map<String, Object> notes = new LinkedHashMap<>();
        IngestResult<?> result;
        try {
            switch (entity) {
                case DMA_MASTER -> {
                    var r = reader.dmaMaster(fileName, in(content));
                    store.upsertDmas(r.rows(), source);
                    result = r;
                }
                case DMA_METRICS -> {
                    var r = reader.metrics(fileName, in(content), ids, source);
                    store.upsertMetrics(r.rows());
                    result = r;
                }
                case HOLDOUT -> {
                    var r = reader.holdout(fileName, in(content), ids);
                    store.upsertMetrics(r.rows());
                    result = r;
                }
                case CITIZEN_REPORTS -> {
                    var r = reader.reports(fileName, in(content));
                    store.upsertReports(r.rows(), source);
                    result = r;
                }
                case WORK_ORDERS -> {
                    var r = reader.workOrders(fileName, in(content), ids);
                    store.upsertWorkOrders(r.rows(), source);
                    result = r;
                }
                case PRESSURE_EVENTS -> {
                    var r = reader.pressureEvents(fileName, in(content), ids);
                    store.upsertPressureEvents(r.rows(), source);
                    result = r;
                }
                case CRITICAL_SITES -> {
                    var r = reader.sites(fileName, in(content), ids);
                    store.upsertSites(r.rows());
                    result = r;
                }
                case CREWS -> {
                    var r = reader.crews(fileName, in(content));
                    store.upsertCrews(r.rows());
                    result = r;
                }
                case LANDMARKS -> {
                    var r = reader.landmarks(fileName, in(content), ids);
                    store.upsertLandmarks(r.rows());
                    result = r;
                }
                case FEED_STATUS -> {
                    var f = reader.feedStatus(fileName, in(content), ids);
                    Instant batchTime = f.overlays().stream().map(FlagOverlay::ts).max(Instant::compareTo)
                            .orElse(appliedAt);
                    store.upsertSensorFeeds(f.sensors().stream().map(sensor -> {
                        Instant effective = f.overlays().stream().filter(o -> o.dmaId().equals(sensor.dmaId()))
                                .map(FlagOverlay::ts).max(Instant::compareTo).orElse(batchTime);
                        if (effective == null || sensor.lastLiveAt() != null && sensor.lastLiveAt().isAfter(effective)) {
                            effective = sensor.lastLiveAt();
                        }
                        return new SensorFeed(sensor.sensorId(), sensor.dmaId(), sensor.feedStatus(),
                                sensor.lastLiveAt(), effective);
                    }).toList(), source);
                    store.upsertFlagOverlays(f.overlays(), source); // flags only: no new metric rows
                    if (f.globalIngestStatus() != null) {
                        store.putSystemFlag("global_ingest_status", f.globalIngestStatus());
                        if (batchTime != null) {
                            store.putSystemFlag("global_ingest_effective_at", batchTime.toString());
                        }
                        notes.put("global_ingest_status", f.globalIngestStatus());
                    }
                    notes.put("sensor_feeds", f.sensors().size());
                    notes.put("flag_overlays", f.overlays().size());
                    return new FileResult(fileName, entity, source, f.sensors().size() + f.overlays().size(),
                            f.rejects().size(), f.rejects(), changes, notes);
                }
                case WORK_ORDER_UPDATE -> {
                    var u = reader.workOrderUpdate(in(content));
                    WorkOrder w = store.workOrder(u.woId()).orElseThrow(() ->
                            new DataPackReader.RowError(RejectReason.SCHEMA_REQUIRED, "work order " + u.woId() + " not found"));
                    // Merge: keep unchanged fields such as assignee_role.
                    WorkOrder merged = new WorkOrder(w.woId(), w.dmaId(), w.openedAt(), w.type(), u.status(),
                            w.priorityHint(), w.slaHoursRemaining(), w.assigneeRole(),
                            u.closedAt() != null ? u.closedAt() : w.closedAt(),
                            u.resolutionCode() != null ? u.resolutionCode() : w.resolutionCode(),
                            u.notes() != null ? u.notes() : w.notes());
                    if (!w.equals(merged)) {
                        store.upsertWorkOrders(List.of(merged), source);
                        changes.add(new WorkOrderChange(w.woId(), w.dmaId(), w.status(), u.status(), u.closedAt(),
                                u.resolutionCode(), u.notes()));
                    }
                    return new FileResult(fileName, entity, source, 1, 0, List.of(), changes, notes);
                }
                case BOUNDARIES -> {
                    JsonNode root = JSON.readTree(content);
                    int n = 0;
                    for (JsonNode f : root.path("features")) {
                        String dma = f.path("properties").path("dma_id").asString("");
                        if (ids.contains(dma)) {
                            store.putBoundary(dma, f.path("geometry").toString());
                            n++;
                        }
                    }
                    return new FileResult(fileName, entity, source, n, 0, List.of(), changes, notes);
                }
                default -> {
                    IngestReject r = new IngestReject(fileName, 0, RejectReason.UNKNOWN_ENTITY,
                            "file type or columns not recognised", "");
                    return new FileResult(fileName, UNKNOWN, source, 0, 1, List.of(r), changes, notes);
                }
            }
        } catch (DataPackReader.RowError e) {
            IngestReject r = new IngestReject(fileName, 0, e.code, e.getMessage(), "");
            return new FileResult(fileName, entity, source, 0, 1, List.of(r), changes, notes);
        } catch (RuntimeException e) {
            IngestReject r = new IngestReject(fileName, 0, RejectReason.PARSE_ERROR, e.getClass().getSimpleName(), "");
            return new FileResult(fileName, entity, source, 0, 1, List.of(r), changes, notes);
        }
        return new FileResult(fileName, entity, source, result.rows().size(), result.rejects().size(),
                result.rejects(), changes, notes);
    }

    private static ByteArrayInputStream in(byte[] b) {
        return new ByteArrayInputStream(b);
    }
}
