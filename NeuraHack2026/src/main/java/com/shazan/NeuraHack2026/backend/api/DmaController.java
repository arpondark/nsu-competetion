package com.shazan.NeuraHack2026.backend.api;

import com.shazan.NeuraHack2026.backend.common.ApiException;
import com.shazan.NeuraHack2026.backend.explain.ExplanationService;
import com.shazan.NeuraHack2026.backend.intel.IntelligenceService;
import com.shazan.NeuraHack2026.backend.store.DataStore;
import com.shazan.NeuraHack2026.intelligence.clock.SimulatedClock;
import com.shazan.NeuraHack2026.intelligence.data.Records.Dma;
import com.shazan.NeuraHack2026.intelligence.data.Records.MetricRow;
import com.shazan.NeuraHack2026.intelligence.role.reports.AnalyzedReport;
import com.shazan.NeuraHack2026.intelligence.role.reports.ReportsAnalyzer;
import org.springframework.web.bind.annotation.*;

import java.util.*;

/** DMA list and per-DMA detail (metrics incl. synthetic history, events, reports with themes, work orders). */
@RestController
@RequestMapping("/api/v1/dmas")
public class DmaController {

    private final DataStore store;
    private final IntelligenceService intel;
    private final ExplanationService explanations;
    private final SimulatedClock clock;

    public DmaController(DataStore store, IntelligenceService intel, ExplanationService explanations, SimulatedClock clock) {
        this.store = store;
        this.intel = intel;
        this.explanations = explanations;
        this.clock = clock;
    }

    @GetMapping
    public List<Map<String, Object>> list() {
        Map<String, String> boundaries = store.boundaries();
        return store.dmas().stream().map(d -> {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("dma_id", d.dmaId());
            m.put("name", d.name());
            m.put("zone_code", d.zoneCode());
            m.put("centroid", Map.of("lat", d.centroidLat(), "lon", d.centroidLon()));
            m.put("population_est", d.populationEst());
            m.put("has_boundary", boundaries.containsKey(d.dmaId()));
            return m;
        }).toList();
    }

    @GetMapping("/{id}")
    public Map<String, Object> detail(@PathVariable String id) {
        Dma dma = store.dmas().stream().filter(d -> d.dmaId().equals(id)).findFirst()
                .orElseThrow(() -> ApiException.notFound("DMA", id));
        Map<String, Object> out = new LinkedHashMap<>();
        Map<String, Object> d = new LinkedHashMap<>();
        d.put("dma_id", dma.dmaId());
        d.put("name", dma.name());
        d.put("zone_code", dma.zoneCode());
        d.put("centroid", Map.of("lat", dma.centroidLat(), "lon", dma.centroidLon()));
        d.put("population_est", dma.populationEst());
        d.put("pipe_km_est", dma.pipeKmEst());
        d.put("boundary_geojson", store.boundaries().get(id));
        out.put("dma", d);
        out.put("sim_now", clock.now());
        var latest = intel.latest().orElse(null);
        var metadata = intel.assessmentMetadata(latest);
        out.put("assessment_status", metadata.get("assessment_status"));
        out.put("intelligence_error", metadata.get("intelligence_error"));
        var assessment = latest == null ? null : latest.run().forDma(id).orElse(null);
        boolean historical = "historical".equals(metadata.get("assessment_status"));
        out.put("latest_assessment", historical ? null : assessment);
        if (historical) {
            out.put("historical_assessment", assessment);
        }
        out.put("policy_versions", metadata.get("policy_versions"));
        List<Map<String, Object>> metrics = new ArrayList<>();
        for (MetricRow r : store.metricRows(true)) {
            if (!r.dmaId().equals(id) || r.ts().isAfter(clock.now())) {
                continue;
            }
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("ts", r.ts());
            m.put("nf", r.nightFlowKlH());
            m.put("inflow", r.inflowKl());
            m.put("consumption", r.meteredConsumptionKl());
            m.put("apparent_loss", r.apparentLoss());
            m.put("flags", r.dataQualityFlags());
            m.put("is_synthetic", r.synthetic());
            m.put("source", r.source());
            metrics.add(m);
        }
        out.put("metrics", metrics);
        out.put("flag_overlays", store.flagOverlays().stream().filter(o -> o.dmaId().equals(id)).toList());
        out.put("pressure_events", store.pressureEvents().stream().filter(e -> e.dmaId().equals(id)).toList());
        out.put("feed_status", store.sensorFeeds().stream().filter(f -> f.dmaId().equals(id)).toList());
        out.put("work_orders", store.workOrders().stream().filter(w -> w.dmaId().equals(id)).toList());
        out.put("reports_with_themes", reportsFor(id));
        return out;
    }

    /** Reports placed in (or possibly in) this DMA, with their theme, language fix and dedup link. */
    private List<Map<String, Object>> reportsFor(String id) {
        var assessment = intel.latestFor(id);
        if (assessment.isPresent() && assessment.get().pythonAssessment() != null) {
            return pythonReports(assessment.get().pythonAssessment());
        }
        Optional<ReportsAnalyzer.Analysis> analysis = intel.reportAnalysis();
        if (analysis.isEmpty()) {
            return List.of();
        }
        Map<String, String> themeLabel = new HashMap<>();
        analysis.get().themes().forEach(t -> themeLabel.put(t.rootId(), t.label()));
        Map<String, String> text = new HashMap<>();
        store.reports().forEach(r -> text.put(r.reportId(), r.text()));
        List<Map<String, Object>> out = new ArrayList<>();
        for (AnalyzedReport r : analysis.get().reports()) {
            if (!id.equals(r.dmaId()) && !(r.needsReview() && r.candidateDmas().contains(id))) {
                continue;
            }
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("report", r);
            m.put("text", text.get(r.reportId()));
            m.put("theme", themeLabel.get(r.rootId()));
            out.add(m);
        }
        return out;
    }


    private List<Map<String, Object>> pythonReports(tools.jackson.databind.JsonNode assessment) {
        Map<String, String> texts = new HashMap<>();
        store.reports().forEach(report -> texts.put(report.reportId(), report.text()));
        Map<String, Map<String, Object>> reports = new LinkedHashMap<>();
        for (var item : assessment.path("evidence")) {
            if (!"citizen".equals(item.path("source").asString())) {
                continue;
            }
            String reportId = item.path("source_id").asString();
            if (!texts.containsKey(reportId)) {
                continue;
            }
            Map<String, Object> compact = new LinkedHashMap<>();
            compact.put("report", Map.of("report_id", reportId, "dma_id", assessment.path("dma_id").asString(),
                    "channel", item.path("channel").asString()));
            compact.put("text", texts.get(reportId));
            List<String> symptoms = new ArrayList<>();
            item.path("value").forEach(value -> symptoms.add(value.asString().replace('_', ' ')));
            compact.put("theme", symptoms.isEmpty() ? null : String.join(", ", symptoms));
            compact.put("python_evidence", item);
            reports.putIfAbsent(reportId, compact);
        }
        return List.copyOf(reports.values());
    }

    @GetMapping("/{id}/explanation")
    public Map<String, Object> explanation(@PathVariable String id, @RequestParam(defaultValue = "en") String lang) {
        return explanations.explain(id, lang);
    }
}
