package com.shazan.NeuraHack2026.backend.api;

import com.shazan.NeuraHack2026.backend.intel.IntelligenceService;
import com.shazan.NeuraHack2026.backend.store.DataStore;
import com.shazan.NeuraHack2026.intelligence.api.DmaAssessment;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** The ranked queue, served from the in-memory cache (load-test path; never touches the database). */
@RestController
@RequestMapping("/api/v1")
public class PrioritiesController {

    private final IntelligenceService intel;
    private final DataStore store;

    public PrioritiesController(IntelligenceService intel, DataStore store) {
        this.intel = intel;
        this.store = store;
    }

    @GetMapping("/priorities")
    public Map<String, Object> priorities(@RequestParam(name = "review_only", required = false) Boolean reviewOnly,
                                          @RequestParam(name = "risk_type", required = false) String riskType) {
        IntelligenceService.LatestRanking l = intel.requireLatest();
        List<DmaAssessment> items = l.run().ranking().stream()
                .filter(a -> reviewOnly == null || !reviewOnly || a.reviewRequired())
                .filter(a -> riskType == null || riskType.equals(a.riskType()))
                .toList();
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("run_id", l.run().runId());
        out.put("sim_now", l.run().asOf());
        out.put("computed_at", l.computedAt());
        out.put("policy_version", l.run().policyVersion());
        out.put("fallback_used", l.fallbackUsed());
        out.put("global_ingest_status", store.systemFlags().getOrDefault("global_ingest_status", "ok"));
        out.put("items", items);
        return out;
    }
}
