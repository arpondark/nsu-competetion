package com.shazan.NeuraHack2026.backend.api;

import com.shazan.NeuraHack2026.backend.common.ApiException;
import com.shazan.NeuraHack2026.backend.intel.IntelligenceService;
import com.shazan.NeuraHack2026.intelligence.clock.SimulatedClock;
import com.shazan.NeuraHack2026.intelligence.orchestrator.RoleToggles;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

import java.time.Instant;
import java.util.Map;

/** Demo / resilience controls: simulated clock, role toggles, manual run, forced fusion failure. */
@RestController
@RequestMapping("/api/v1/admin")
public class AdminController {

    public record ClockRequest(String now) {
    }

    private final SimulatedClock clock;
    private final RoleToggles toggles;
    private final IntelligenceService intel;

    public AdminController(SimulatedClock clock, RoleToggles toggles, IntelligenceService intel) {
        this.clock = clock;
        this.toggles = toggles;
        this.intel = intel;
    }

    @GetMapping("/clock")
    public Map<String, Object> getClock() {
        return Map.of("now", clock.now());
    }

    @PostMapping("/clock")
    public Map<String, Object> setClock(@RequestBody ClockRequest req) {
        if (req == null || req.now() == null) {
            throw ApiException.badRequest("body must be {\"now\": \"2025-12-01T18:00:00Z\"}");
        }
        synchronized (intel.runLock()) {
            clock.set(Instant.parse(req.now()));
            return Map.of("now", clock.now(), "run_id", runCurrent("clock"));
        }
    }

    @PostMapping("/roles/{role}/{state}")
    public Map<String, Object> toggleRole(@PathVariable String role, @PathVariable String state) {
        boolean on = switch (state) {
            case "enable" -> true;
            case "disable" -> false;
            default -> throw ApiException.badRequest("use /enable or /disable");
        };
        synchronized (intel.runLock()) {
            toggles.set(role, on);
            return Map.of("roles", toggles.snapshot(), "run_id", runCurrent("role_toggle"));
        }
    }

    @PostMapping("/intelligence/run")
    public Map<String, Object> run() {
        return Map.of("run_id", runCurrent("manual"));
    }

    private String runCurrent(String trigger) {
        synchronized (intel.runLock()) {
            intel.run(trigger);
            String runId = intel.currentRunId();
            if (runId == null) {
                throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE,
                        "ASSESSMENT_UNAVAILABLE", "a current intelligence run could not be completed");
            }
            return runId;
        }
    }

    @PostMapping("/fusion/fail-next")
    public Map<String, Object> failNext() {
        intel.armFusionFailure();
        return Map.of("armed", true, "note", "the next run uses the fallback ranker for every DMA");
    }
}
