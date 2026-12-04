package com.shazan.NeuraHack2026.backend.intel;

import com.shazan.NeuraHack2026.backend.persistence.CaseRepository;
import com.shazan.NeuraHack2026.backend.store.DataStore;
import com.shazan.NeuraHack2026.intelligence.data.RawData;
import com.shazan.NeuraHack2026.intelligence.data.Records.*;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

import java.time.Instant;
import java.util.*;

@Component
public class PythonSnapshotMapper {
    private final ObjectMapper json;
    private final CaseRepository cases;

    public PythonSnapshotMapper(ObjectMapper json, CaseRepository cases) {
        this.json = json;
        this.cases = cases;
    }

    public Inputs capture(DataStore store) {
        synchronized (store) {
            return new Inputs(store.raw(), store.boundaries(), store.systemFlags(),
                    cases.list(null, null), cases.allAudit());
        }
    }

    public record Inputs(RawData data, Map<String, String> geometry, Map<String, String> flags,
                         List<CaseRepository.CaseRecord> cases, List<CaseRepository.AuditEntry> audit) {
        Instant scenarioCBoundary() {
            return data.flagOverlays().stream().map(FlagOverlay::ts).min(Instant::compareTo).orElse(null);
        }

        Instant scenarioEClosure(Instant now) {
            return data.workOrders().stream().map(WorkOrder::closedAt).filter(Objects::nonNull)
                    .filter(close -> close.isBefore(now)).max(Instant::compareTo).orElse(null);
        }
    }

    ObjectNode snapshot(Inputs inputs, Instant now) {
        RawData data = inputs.data();
        ObjectNode snapshot = json.createObjectNode();
        snapshot.set("dma_master", json.valueToTree(data.dmas().stream().map(d -> row(
                "dma_id", d.dmaId(), "name", d.name(), "zone_code", d.zoneCode(), "population_est", d.populationEst())).toList()));
        snapshot.set("metrics", json.valueToTree(data.metrics().stream()
                .filter(m -> !m.synthetic() && !"holdout".equals(m.source()))
                .map(m -> row("dma_id", m.dmaId(), "ts", m.ts(),
                        "metered_consumption_kl", m.meteredConsumptionKl(), "night_flow_kl_h", m.nightFlowKlH(),
                        "inflow_kl", m.inflowKl(), "data_quality_flags", m.dataQualityFlags(),
                        "source", DataStore.SOURCE_SAMPLE.equals(m.source()) ? "starter" : "scenario")).toList()));
        snapshot.set("metric_quality_updates", json.valueToTree(data.flagOverlays().stream().map(o -> row(
                "dma_id", o.dmaId(), "effective_at", o.ts(), "data_quality_flags", o.dataQualityFlags())).toList()));
        snapshot.set("pressure_events", json.valueToTree(data.pressureEvents().stream().map(e -> row(
                "event_id", e.eventId(), "dma_id", e.dmaId(), "ts_start", e.tsStart(), "ts_end", e.tsEnd(),
                "severity", e.severity(), "pressure_kpa", e.pressureKpa(), "sensor_id", e.sensorId(),
                "feed_status", Objects.requireNonNullElse(e.feedStatus(), "unknown"))).toList()));
        snapshot.set("sensor_updates", json.valueToTree(data.sensorFeeds().stream().map(f -> row(
                "sensor_id", f.sensorId(), "dma_id", f.dmaId(), "feed_status", f.feedStatus(),
                "effective_at", effectiveAt(f, inputs, now), "last_live_at", f.lastLiveAt())).toList()));
        Instant globalEffectiveAt = Optional.ofNullable(inputs.flags().get("global_ingest_effective_at"))
                .map(Instant::parse).orElse(inputs.scenarioCBoundary());
        snapshot.put("pressure_ingest_status", globalEffectiveAt == null || !globalEffectiveAt.isAfter(now)
                ? inputs.flags().getOrDefault("global_ingest_status", "ok") : "ok");
        snapshot.set("citizen_reports", json.valueToTree(data.reports().stream().map(r -> row(
                "report_id", r.reportId(), "ts", r.ts(), "channel", r.channel(), "text", r.text(),
                "language", r.language(), "landmark", r.landmark(), "dma_id_hint", r.dmaIdHint(),
                "lat", r.lat(), "lon", r.lon(), "duplicate_of", r.duplicateOf())).toList()));
        snapshot.set("landmarks", json.valueToTree(data.landmarks().stream().map(l -> row(
                "landmark_id", l.landmarkId(), "landmark", l.landmark(), "aliases", l.aliases(), "dma_id", l.dmaId())).toList()));
        snapshot.set("boundaries", json.valueToTree(boundaries(inputs.geometry())));
        snapshot.set("work_orders", json.valueToTree(data.workOrders().stream()
                .map(w -> workOrder(w, inputs, now)).toList()));
        snapshot.set("critical_sites", json.valueToTree(data.sites().stream().map(s -> row(
                "site_id", s.siteId(), "dma_id", s.dmaId(), "name", s.name(), "site_type", s.siteType())).toList()));
        snapshot.set("crews", json.valueToTree(data.crews().stream().map(c -> row(
                "crew_id", c.crewId(), "crew_name", c.crewName(), "crew_type", c.crewType(), "shift", c.shift(),
                "shift_start", c.shiftStart(), "shift_end", c.shiftEnd(), "status", c.status(),
                "assignee_role", c.assigneeRole(), "base_zone_code", c.baseZoneCode(),
                "max_jobs_per_shift", c.maxJobsPerShift())).toList()));
        snapshot.set("commitments", json.valueToTree(commitments(inputs, now)));
        return snapshot;
    }

    private static Map<String, Object> workOrder(WorkOrder work, Inputs inputs, Instant now) {
        // A closure replaces the mutable source record. Preserve the prior open version when the
        // as-of clock is earlier and an existing work-order audit identifies its original status.
        String previousStatus = work.closedAt() != null && work.closedAt().isAfter(now) ? inputs.audit().stream()
                .filter(event -> work.woId().equals(event.woId()) && work.closedAt().equals(event.simTime())
                        && ("work_order_update".equals(event.action()) || "work_order_status".equals(event.action()))
                        && event.fromStatus() != null && !"closed".equals(event.fromStatus()))
                .min(Comparator.comparingLong(CaseRepository.AuditEntry::id))
                .map(CaseRepository.AuditEntry::fromStatus).orElse(null) : null;
        return row("wo_id", work.woId(), "dma_id", work.dmaId(), "opened_at", work.openedAt(), "type", work.type(),
                "status", previousStatus != null ? previousStatus : work.status(),
                "sla_hours_remaining", work.slaHoursRemaining(), "assignee_role", work.assigneeRole(),
                "closed_at", previousStatus != null ? null : work.closedAt(),
                "resolution_code", previousStatus != null ? null : work.resolutionCode(),
                "notes", previousStatus != null ? null : work.notes(),
                "available_at", previousStatus != null ? null : work.closedAt());
    }

    private static Instant effectiveAt(SensorFeed feed, Inputs inputs, Instant now) {
        if (feed.effectiveAt() != null) {
            return feed.effectiveAt();
        }
        // Old DB rows predate the effective_at column. The canonical replay carries overlay clocks.
        Instant effective = inputs.data().flagOverlays().stream().filter(o -> o.dmaId().equals(feed.dmaId()))
                .map(FlagOverlay::ts).max(Instant::compareTo).orElse(inputs.scenarioCBoundary());
        if (effective == null) {
            effective = now;
        }
        return feed.lastLiveAt() != null && feed.lastLiveAt().isAfter(effective) ? feed.lastLiveAt() : effective;
    }

    private List<Map<String, Object>> boundaries(Map<String, String> geometry) {
        List<Map<String, Object>> result = new ArrayList<>();
        new TreeMap<>(geometry).forEach((dma, source) -> {
            JsonNode shape = json.readTree(source);
            switch (shape.path("type").asString()) {
                case "Polygon" -> result.add(row("dma_id", dma, "rings", shape.path("coordinates")));
                case "MultiPolygon" -> shape.path("coordinates").forEach(polygon ->
                        result.add(row("dma_id", dma, "rings", polygon)));
                default -> { /* Geometry outside the engine's polygon contract is not spatial evidence. */ }
            }
        });
        return result;
    }

    private static List<Map<String, Object>> commitments(Inputs inputs, Instant now) {
        List<Map<String, Object>> result = new ArrayList<>();
        for (Crew crew : inputs.data().crews()) {
            if (now.isBefore(crew.shiftStart()) || !now.isBefore(crew.shiftEnd())) {
                continue;
            }
            int jobs = 0;
            boolean occupied = false;
            boolean currentStatusKnown = true;
            for (var item : inputs.cases()) {
                if (!crew.crewId().equals(item.assignedCrewId())) {
                    continue;
                }
                boolean assignedInShift = inputs.audit().stream().anyMatch(event ->
                        item.caseId().equals(event.caseId()) && "assign".equals(event.action())
                                && recordedCrew(event.note(), crew.crewId())
                                && !event.simTime().isBefore(crew.shiftStart()) && !event.simTime().isAfter(now));
                if (assignedInShift) {
                    jobs++;
                    currentStatusKnown &= !item.updatedAt().isAfter(now);
                    occupied |= !"CLOSED".equals(item.status());
                }
            }
            if (jobs > 0) {
                result.add(row("crew_id", crew.crewId(), "shift_start", crew.shiftStart(), "as_of", now,
                        "committed_jobs", jobs, "occupied_now", currentStatusKnown ? occupied : null));
            }
        }
        return result;
    }

    private static boolean recordedCrew(String note, String crewId) {
        if (note == null) {
            return false;
        }
        String assignment = "crew " + crewId;
        String acknowledged = assignment + "; evidence reviewed";
        return note.equals(assignment) || note.equals(acknowledged)
                || note.endsWith("; " + assignment) || note.endsWith("; " + acknowledged);
    }

    private static Map<String, Object> row(Object... fields) {
        Map<String, Object> result = new LinkedHashMap<>();
        for (int i = 0; i < fields.length; i += 2) {
            Object value = fields[i + 1];
            result.put((String) fields[i], value instanceof Instant instant ? instant.toString() : value);
        }
        return result;
    }
}
