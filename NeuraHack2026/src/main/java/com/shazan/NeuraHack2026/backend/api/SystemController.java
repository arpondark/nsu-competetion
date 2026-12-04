package com.shazan.NeuraHack2026.backend.api;

import com.shazan.NeuraHack2026.backend.explain.ExplanationService;
import com.shazan.NeuraHack2026.backend.intel.IntelligenceService;
import com.shazan.NeuraHack2026.backend.observability.ActivityLog;
import com.shazan.NeuraHack2026.backend.persistence.RankingRepository;
import com.shazan.NeuraHack2026.backend.store.DataStore;
import com.shazan.NeuraHack2026.intelligence.IntelligenceProperties;
import com.shazan.NeuraHack2026.intelligence.clock.SimulatedClock;
import com.shazan.NeuraHack2026.intelligence.history.HistoryGenerator;
import com.shazan.NeuraHack2026.intelligence.orchestrator.RoleToggles;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.*;

/** One status page for the UI: clock, feeds, roles, last run, LLM state, data counts. */
@RestController
@RequestMapping("/api/v1/system")
public class SystemController {

    private final SimulatedClock clock;
    private final DataStore store;
    private final IntelligenceService intel;
    private final RoleToggles toggles;
    private final ExplanationService explanations;
    private final RankingRepository rankings;
    private final IntelligenceProperties props;
    private final ActivityLog activity;

    public SystemController(SimulatedClock clock, DataStore store, IntelligenceService intel, RoleToggles toggles,
                            ExplanationService explanations, RankingRepository rankings, IntelligenceProperties props,
                            ActivityLog activity) {
        this.activity = activity;
        this.clock = clock;
        this.store = store;
        this.intel = intel;
        this.toggles = toggles;
        this.explanations = explanations;
        this.rankings = rankings;
        this.props = props;
    }

    @GetMapping("/status")
    public Map<String, Object> status() {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("sim_now", clock.now());
        out.put("global_ingest_status", store.systemFlags().getOrDefault("global_ingest_status", "ok"));
        out.put("feeds", store.sensorFeeds());
        Map<String, Object> roles = new TreeMap<>();
        Map<String, Map<String, Integer>> counts = new HashMap<>();
        intel.latest().ifPresent(l -> l.run().ranking().forEach(a -> a.roles().forEach((role, v) ->
                counts.computeIfAbsent(role, k -> new TreeMap<>()).merge(String.valueOf(v.get("status")), 1, Integer::sum))));
        toggles.snapshot().forEach((role, on) -> roles.put(role, Map.of("enabled", on,
                "last_status_counts", counts.getOrDefault(role, Map.of()))));
        out.put("roles", roles);
        out.put("fallback_used", intel.latest().map(IntelligenceService.LatestRanking::fallbackUsed).orElse(false));
        out.put("policy_version", props.getPolicyVersion());
        out.put("last_run", intel.health());
        out.put("llm", explanations.status());
        out.put("data_counts", store.counts());
        out.put("data_note", HistoryGenerator.DATA_NOTE);
        return out;
    }

    /**
     * Live event feed (ingest batches, rejected rows, replays, engine runs, fusion decisions, case and crew
     * changes, warnings). Poll with after = the last seq you have; after=-1 returns the newest page.
     */
    @GetMapping("/events")
    public Map<String, Object> events(@RequestParam(defaultValue = "-1") long after,
                                      @RequestParam(defaultValue = "300") int limit) {
        int max = Math.max(1, Math.min(limit, 1000));
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("latest_seq", activity.latestSeq());
        out.put("events", activity.after(after < 0 ? 0 : after, max));
        return out;
    }

    @GetMapping("/runs")
    public List<Map<String, Object>> runs() {
        return rankings.recentRuns(50);
    }
}
